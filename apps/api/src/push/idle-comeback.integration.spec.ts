import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@all-in-one/api/db';
import { IdleComeback } from './idle-comeback';
import type { PushService } from './push.service';
import type { TelegramService } from '../telegram/telegram.service';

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

  it('applies account opt-out across visits and includes admins while excluding reserved test accounts', async () => {
    const admin = await account({ established: true, role: 'ADMIN' });
    const off = await account({ established: true });
    await account({
      established: true,
      role: 'ADMIN',
      email: 'pg091@Example.org',
    });
    for (const source of ['qa', 'test', 'roadmap_check'])
      await account({ established: true, source });
    expect(await comeback.settings(off)).toEqual({ enabled: true });
    await comeback.updateSettings(off, false);
    await comeback.recordActivity(off, 'en', on(2));
    await comeback.tick(on(5));
    expect(await comeback.settings(off)).toEqual({ enabled: false });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: admin }),
      expect.any(String),
      '/app/',
      'idle-comeback',
    );
    expect(sendComeback).toHaveBeenCalledTimes(1);
    await comeback.updateSettings(off, true);
    await comeback.tick(on(5));
    expect(send).toHaveBeenCalledTimes(2);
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

  it('allows one Android alarm, and rejects stale tickets after a return, device disable or account opt-out', async () => {
    async function schedule() {
      const id = await account({
        established: true,
        push: false,
        link: false,
        local: true,
      });
      const reminder = await comeback.localReminder(id, 'en', on(1));
      expect(reminder?.at).toBe(on(4).getTime());
      expect(reminder?.title).toBe(
        'You haven’t opened Poshtetgarm in a few days.',
      );
      return { id, ticket: reminder!.comebackTicket! };
    }
    const active = await schedule();
    const optedOut = await schedule();
    const remindersOff = await schedule();
    const allowed = await schedule();
    const passwordChanged = await schedule();
    await comeback.recordActivity(active.id, 'en', on(3));
    await comeback.updateSettings(optedOut.id, false);
    await db.localReminderDevice.deleteMany({
      where: { userId: remindersOff.id },
    });
    await db.user.update({
      where: { id: passwordChanged.id },
      data: { sessionVersion: 1 },
    });
    for (const { ticket } of [
      active,
      optedOut,
      remindersOff,
      passwordChanged,
    ]) {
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
