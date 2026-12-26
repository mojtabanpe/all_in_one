import { ok } from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@all-in-one/api/db';
import { IdleComeback } from './idle-comeback';
import type { PushService } from './push.service';
import { TelegramApi } from '../telegram/telegram-api';
import { TelegramService } from '../telegram/telegram.service';

const dbUrl = process.env['PLANNER_TEST_DATABASE_URL'];
const on = (day: number, time = '10:00:00') =>
  new Date(`2032-05-${String(day).padStart(2, '0')}T${time}+03:30`);

describe.skipIf(!dbUrl)('idle comeback sweep with PostgreSQL', () => {
  let db: PrismaService;
  let comeback: IdleComeback;
  const users: string[] = [];
  const send = vi.fn();
  const sendComeback = vi.fn();
  const membership = vi.fn();
  const services = () =>
    [
      {
        status: () => ({ enabled: true, nativeEnabled: false }),
        send,
      } as unknown as PushService,
      { enabled: true, membership, sendComeback } as unknown as TelegramService,
    ] as const;

  beforeAll(async () => {
    if (!dbUrl || !['localhost', '127.0.0.1'].includes(new URL(dbUrl).hostname))
      throw new Error('Comeback tests require a local PostgreSQL database');
    db = new PrismaService(new ConfigService({ DATABASE_URL: dbUrl }));
    await db.$connect();
  });

  beforeEach(() => {
    send.mockReset().mockResolvedValue(true);
    sendComeback.mockReset().mockResolvedValue(undefined);
    membership.mockReset().mockResolvedValue('member');
    comeback = new IdleComeback(db, ...services());
  });

  afterEach(async () => {
    await db.user.deleteMany({ where: { id: { in: users.splice(0) } } });
  });

  afterAll(() => db?.$disconnect());

  async function account(
    options: {
      role?: 'ADMIN' | 'CUSTOMER';
      email?: string;
      source?: string;
      established?: boolean;
      link?: boolean;
      push?: boolean;
      local?: boolean;
    } = {},
  ) {
    const { id } = await db.user.create({
      data: {
        role: options.role,
        email: options.email,
        signupSource: options.source,
      },
      select: { id: true },
    });
    users.push(id);
    if (options.link !== false)
      await db.telegramLink.create({
        data: { userId: id, chatId: BigInt(`0x${id.slice(-12)}`) },
      });
    if (options.push !== false)
      await db.pushSubscription.create({
        data: {
          userId: id,
          endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
          auth: 'synthetic',
          p256dh: 'synthetic',
          sessionVersion: 0,
        },
      });
    if (options.local)
      await db.localReminderDevice.create({
        data: { userId: id, client: 'direct_apk' },
      });
    if (options.established)
      await db.mealLog.create({
        data: {
          userId: id,
          date: on(1),
          createdAt: on(1),
          mealType: 'BREAKFAST',
          description: 'test meal',
          portions: {},
          score: 0,
          feedback: [],
        },
      });
    await comeback.recordActivity(id, 'en', on(1, '23:59:59'));
    return id;
  }

  async function setLegacyComebackOff(userId: string) {
    await db.$executeRaw`
      INSERT INTO "progress_notification_settings" ("userId", "comeback")
      VALUES (${userId}::uuid, false)
    `;
  }

  it('seeds private inbox completions in Tehran without attributing shared-list completions', async () => {
    const migration = readFileSync(
      new URL(
        '../../../../libs/api/db/prisma/migrations/20261226070000_idle_comeback_rollout/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const backfill = migration.slice(migration.indexOf('WITH actions AS ('));
    const rollback = new Error('Undo the test backfill');
    await expect(
      db.$transaction(async (tx) => {
        const createdAt = new Date('2026-06-01T10:00:00Z');
        const completedAt = new Date('2026-06-10T20:45:00Z');
        const editor = await tx.user.create({ data: { createdAt } });
        async function createExistingAccount(
          name: string,
          isInbox: boolean,
          completion?: Date,
        ) {
          const user = await tx.user.create({ data: { createdAt } });
          const list = await tx.plannerList.create({
            data: {
              ownerId: user.id,
              name,
              isInbox,
              createdAt,
              members: {
                create: [
                  { userId: user.id, role: 'OWNER', createdAt },
                  ...(!isInbox ? [{ userId: editor.id, createdAt }] : []),
                ],
              },
              tasks: {
                create: {
                  userId: user.id,
                  title: 'Existing task',
                  createdAt,
                  ...(completion
                    ? { status: 'DONE', completedAt: completion }
                    : {}),
                },
              },
            },
          });
          if (name === 'Formerly shared')
            await tx.plannerListMember.delete({
              where: { listId_userId: { listId: list.id, userId: editor.id } },
            });
          return user.id;
        }
        const idleId = await createExistingAccount('Inbox', true);
        const activeId = await createExistingAccount(
          'Inbox',
          true,
          completedAt,
        );
        const sharedId = await createExistingAccount(
          'Shared',
          false,
          completedAt,
        );
        const formerlySharedId = await createExistingAccount(
          'Formerly shared',
          false,
          completedAt,
        );

        // These databases already have the migration's DDL. Replay its data statement with
        // synthetic pre-rollout accounts, then roll back to leave concurrent suites untouched.
        await tx.$executeRawUnsafe(backfill);
        const seeded = await tx.comebackActivity.findMany({
          where: {
            userId: {
              in: [idleId, activeId, editor.id, sharedId, formerlySharedId],
            },
          },
          select: { userId: true, established: true, lastDay: true },
        });
        expect(seeded).toHaveLength(4);
        expect(seeded).toEqual(
          expect.arrayContaining([
            { userId: idleId, established: true, lastDay: '2026-06-01' },
            { userId: activeId, established: true, lastDay: '2026-06-11' },
            { userId: sharedId, established: true, lastDay: '2026-06-01' },
            {
              userId: formerlySharedId,
              established: true,
              lastDay: '2026-06-01',
            },
          ]),
        );
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });

  it('starts on Tehran day four, respects quiet hours, and claims one per channel across API instances', async () => {
    const id = await account({ established: true });
    await comeback.tick(on(3, '19:59:59'));
    await comeback.tick(on(4, '09:59:59'));
    expect(send).not.toHaveBeenCalled();
    expect(sendComeback).not.toHaveBeenCalled();
    const anotherInstance = new IdleComeback(db, ...services());
    await Promise.all([comeback.tick(on(4)), anotherInstance.tick(on(4))]);
    expect(sendComeback).toHaveBeenCalledExactlyOnceWith(
      expect.any(BigInt),
      'You haven’t opened Poshtetgarm in a few days.',
    );
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: id, language: 'en' }),
      expect.any(String),
      '/app/',
      'idle-comeback',
    );
    for (const day of [4, 5, 6, 7, 9]) await comeback.tick(on(day));
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendComeback).toHaveBeenCalledTimes(1);
  });

  it('leaves a one-day empty account to onboarding, and establishes an empty account after two active days', async () => {
    await account();
    const returning = await account();
    await comeback.recordActivity(returning, 'fa', on(2));
    await comeback.tick(on(4));
    expect(send).not.toHaveBeenCalled();
    await comeback.tick(on(5));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: returning, language: 'fa' }),
      expect.any(String),
      '/app/',
      'idle-comeback',
    );
    expect(sendComeback).toHaveBeenCalledExactlyOnceWith(
      expect.any(BigInt),
      'چند روز است پشتت‌گرم را باز نکرده‌ای.',
    );
  });

  it('cancels the old spell at return and restarts the full waiting period', async () => {
    const id = await account({ established: true });
    await comeback.tick(on(4));
    await comeback.recordActivity(id, 'en', on(4, '14:00:00'));
    await comeback.tick(on(4, '15:00:00'));
    await comeback.tick(on(6));
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendComeback).toHaveBeenCalledTimes(1);
    await comeback.tick(on(7));
    expect(send).toHaveBeenCalledTimes(2);
    expect(sendComeback).toHaveBeenCalledTimes(2);
  });

  it('rechecks foreground activity after a slow Telegram membership check', async () => {
    const id = await account({ established: true });
    membership.mockImplementationOnce(async () => {
      await comeback.recordActivity(id, 'en', on(4));
      return 'member';
    });
    await comeback.tick(on(4));
    expect(sendComeback).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('includes admins and accounts with a legacy opt-out while excluding reserved test accounts', async () => {
    const admin = await account({ established: true, role: 'ADMIN' });
    const formerOptOut = await account({ established: true });
    await setLegacyComebackOff(formerOptOut);
    await account({
      established: true,
      role: 'ADMIN',
      email: 'pg091@Example.org',
    });
    for (const source of ['qa', 'test', 'roadmap_check'])
      await account({ established: true, source });
    await comeback.recordActivity(formerOptOut, 'en', on(2));
    await comeback.tick(on(4));
    expect(send.mock.calls.map(([delivery]) => delivery.userId)).toEqual([
      admin,
    ]);
    expect(sendComeback).toHaveBeenCalledTimes(1);

    await comeback.tick(on(5));
    expect(send.mock.calls.map(([delivery]) => delivery.userId)).toEqual([
      admin,
      formerOptOut,
    ]);
    const link = await db.telegramLink.findUniqueOrThrow({
      where: { userId: formerOptOut },
      select: { chatId: true },
    });
    expect(sendComeback).toHaveBeenCalledTimes(2);
    expect(sendComeback).toHaveBeenLastCalledWith(
      link.chatId,
      expect.any(String),
    );
  });

  it('requires confirmed channel membership, a current link, and an enabled push subscription', async () => {
    const id = await account({ established: true, push: false });
    membership
      .mockResolvedValueOnce('unknown')
      .mockResolvedValueOnce('not_member');
    await comeback.tick(on(4));
    await comeback.tick(on(4, '10:10:00'));
    await db.telegramLink.delete({ where: { userId: id } });
    await comeback.tick(on(4, '10:20:00'));
    expect(membership).toHaveBeenCalledTimes(2);
    expect(sendComeback).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('skips days with another recorded account notice', async () => {
    const id = await account({ established: true });
    await db.smsNotice.create({
      data: { userId: id, kind: 'DAILY_SUMMARY', createdAt: on(4) },
    });
    await comeback.tick(on(4, '11:00:00'));
    expect(send).not.toHaveBeenCalled();
    expect(sendComeback).not.toHaveBeenCalled();
    await comeback.tick(on(5));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('skips a prepared Telegram summary, but an empty summary check does not block delivery', async () => {
    const empty = await account({ established: true });
    const summary = await account({ established: true, local: true });
    const local = await comeback.localReminder(summary, 'en', on(1));
    await db.telegramLink.updateMany({
      where: { userId: { in: [empty, summary] } },
      data: { lastSummaryDay: '2032-05-04' },
    });
    await db.telegramLink.update({
      where: { userId: summary },
      data: { lastSummaryNoticeDay: '2032-05-04' },
    });
    ok(local?.comebackTicket);
    expect(await comeback.claimLocal(local.comebackTicket, on(4))).toBe(false);
    await comeback.tick(on(4));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: empty }),
      expect.any(String),
      '/app/',
      'idle-comeback',
    );
    expect(sendComeback).toHaveBeenCalledTimes(1);
    expect(
      await db.comebackActivity.findUnique({ where: { userId: empty } }),
    ).toMatchObject({ lastNoticeDay: '2032-05-04' });
  });

  it('sends only one Telegram message when the morning summary races the same-day comeback', async () => {
    const id = await account({ established: true, push: false });
    const telegram = new TelegramService(
      db,
      new ConfigService({
        TELEGRAM_BOT_TOKEN: 'synthetic-token',
        TELEGRAM_BOT_USERNAME: '@poshtetgarm_bot',
        TELEGRAM_WEBHOOK_SECRET: 'x'.repeat(32),
        APP_PUBLIC_URL: 'https://poshtetgarm.ir/app',
      }),
      {} as never,
      {
        filter: async () => [
          { id: 't1', title: 'Synthetic task', kind: 'TASK' },
        ],
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    vi.spyOn(telegram, 'membership').mockResolvedValue('member');
    const messages = vi
      .spyOn(TelegramApi.prototype, 'sendMessage')
      .mockResolvedValue(undefined);
    try {
      const both = new IdleComeback(db, services()[0], telegram);
      const now = on(4, '10:10:00');
      await Promise.all([telegram.tick(now), both.tick(now)]);
      await telegram.tick(now);
      await both.tick(now);
      expect(messages).toHaveBeenCalledTimes(1);

      const [link, activity] = await Promise.all([
        db.telegramLink.findUniqueOrThrow({ where: { userId: id } }),
        db.comebackActivity.findUniqueOrThrow({ where: { userId: id } }),
      ]);
      expect(
        Number(link.lastSummaryNoticeDay === '2032-05-04') +
          Number(activity.lastNoticeDay === '2032-05-04'),
      ).toBe(1);
    } finally {
      messages.mockRestore();
    }
  });

  it('moves a guarded local reminder to the new idle spell on activity after Tehran midnight', async () => {
    const id = await account({ established: true, local: true, push: false });
    const before = await comeback.localReminder(id, 'en', on(1, '23:59:59'));
    expect(await comeback.localReminder(id, 'en', on(2))).toBeNull();
    await comeback.recordActivity(id, 'en', on(2, '00:00:01'));
    const [after, concurrent] = await Promise.all([
      comeback.localReminder(id, 'en', on(2, '00:00:01')),
      comeback.localReminder(id, 'en', on(2, '00:00:01')),
    ]);
    expect(concurrent).toEqual(after);
    expect(before?.at).toBe(on(4).getTime());
    expect(after?.at).toBe(on(5).getTime());
    expect(after?.comebackTicket).not.toBe(before?.comebackTicket);
    ok(before?.comebackTicket);
    ok(after?.comebackTicket);
    expect(await comeback.claimLocal(before.comebackTicket, on(4))).toBe(false);
    expect(await comeback.claimLocal(after.comebackTicket, on(5))).toBe(true);
  });

  it('allows one Android alarm despite the legacy opt-out, and rejects stale tickets after a return, device disable or session revocation', async () => {
    async function schedule(legacyOptOut = false) {
      const id = await account({
        established: true,
        push: false,
        link: false,
        local: true,
      });
      if (legacyOptOut) await setLegacyComebackOff(id);
      const reminder = await comeback.localReminder(id, 'en', on(1));
      expect(reminder?.at).toBe(on(4).getTime());
      expect(reminder?.title).toBe(
        'You haven’t opened Poshtetgarm in a few days.',
      );
      return { id, ticket: reminder!.comebackTicket! };
    }
    const active = await schedule();
    const remindersOff = await schedule();
    const allowed = await schedule(true);
    const passwordChanged = await schedule();
    await comeback.recordActivity(active.id, 'en', on(3));
    await db.localReminderDevice.deleteMany({
      where: { userId: remindersOff.id },
    });
    await db.user.update({
      where: { id: passwordChanged.id },
      data: { sessionVersion: 1 },
    });
    for (const { ticket } of [active, remindersOff, passwordChanged]) {
      expect(await comeback.claimLocal(ticket, on(4))).toBe(false);
    }
    expect(await comeback.claimLocal(allowed.ticket, on(4, '09:59:59'))).toBe(
      false,
    );
    const claims = await Promise.all([
      comeback.claimLocal(allowed.ticket, on(4)),
      comeback.claimLocal(allowed.ticket, on(4)),
    ]);
    expect(claims.sort()).toEqual([false, true]);
  });
});
