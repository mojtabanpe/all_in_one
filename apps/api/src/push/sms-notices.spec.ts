import type { SmsService } from '@all-in-one/api/auth';
import type { PrismaService } from '@all-in-one/api/db';
import type { TasksService } from '@all-in-one/applets/planner/api';
import type { BillingService } from '../billing/billing.service';
import { SmsNotices } from './sms-notices';

// Toggle FIRST_STEP readiness to verify the guard still skips unready templates.
const templates = vi.hoisted(() => ({ firstStep: false }));
vi.mock('@all-in-one/api/auth', async (original) => ({
  ...(await original<object>()),
  smsTemplateReady: (template: string) =>
    template !== 'FIRST_STEP' || templates.firstStep,
}));

describe('informational account SMS', () => {
  // 11:00 Tehran on 2026-11-17.
  const now = new Date('2026-11-17T07:30:00Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  function setup({
    createdAt = daysAgo(1),
    notices = [] as { kind: string; createdAt: Date }[],
    localDevices = [] as { lastAt: Date }[],
    established = false,
    returnedAfterSignup = false,
    returnedAfterDay1 = false,
    tasks = [] as { kind: string }[],
    cards = 0,
    access = { tier: 'trial', trialUntil: daysAgo(-5).toISOString() } as Record<
      string,
      unknown
    >,
    enabled = true,
  } = {}) {
    const rows = [...notices];
    const db = {
      user: {
        findMany: vi.fn(async () => [
          {
            id: 'u1',
            phone: '+989121234567',
            createdAt,
            smsNotices: rows,
            localReminderDevices: localDevices,
          },
        ]),
      },
      smsNotice: {
        createMany: vi.fn(async ({ data: [row] }) => {
          if (rows.some((notice) => notice.kind === row.kind))
            return { count: 0 };
          rows.push({ kind: row.kind, createdAt: now });
          return { count: 1 };
        }),
        deleteMany: vi.fn(async ({ where }) => {
          const index = rows.findIndex((notice) => notice.kind === where.kind);
          if (index >= 0) rows.splice(index, 1);
          return { count: Number(index >= 0) };
        }),
      },
      plannerTask: {
        findFirst: vi.fn(
          async ({ where }: { where: Record<string, unknown> }) => {
            if (!where.createdAt) return established ? { userId: 'u1' } : null;
            // returnedAfter(signup) queries from the start of signup+1; returnedAfter(signup+1) from signup+2.
            const gte = where.createdAt as { gte?: Date };
            const afterDay1 =
              gte.gte &&
              gte.gte.getTime() > createdAt.getTime() + 1.5 * 86_400_000;
            const returned = afterDay1
              ? returnedAfterDay1
              : returnedAfterSignup;
            return returned ? { userId: 'u1' } : null;
          },
        ),
      },
      englishCard: {
        findFirst: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(cards),
      },
      englishReviewDay: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      mealLog: { findFirst: vi.fn().mockResolvedValue(null) },
      workoutLog: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const send = vi.fn().mockResolvedValue(undefined);
    const sweep = new SmsNotices(
      db as unknown as PrismaService,
      { enabled, send } as unknown as SmsService,
      {
        access: vi.fn().mockResolvedValue(access),
      } as unknown as BillingService,
      { filter: vi.fn().mockResolvedValue(tasks) } as unknown as TasksService,
    );
    return { db, send, sweep, rows };
  }
  const sent = (send: ReturnType<typeof setup>['send']) =>
    send.mock.calls.map(([kind, , params]) => [kind, params]);

  it('only looks at confirmed phones without a push subscription that did not turn it off', async () => {
    const { db, sweep } = setup();
    await sweep.tick(now);
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({
      role: 'CUSTOMER',
      phone: { not: null },
      phoneVerifiedAt: { not: null },
      pushSubscriptions: { none: {} },
      OR: [
        { progressNotification: null },
        { progressNotification: { sms: true } },
      ],
    });
    expect(
      db.user.findMany.mock.calls[0][0].select.localReminderDevices,
    ).toMatchObject({
      where: { lastAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } },
      select: { lastAt: true },
    });
  });

  it('reaches unreturned Android local-reminder users on days 2 and 3, but skips those who returned (PG-042)', async () => {
    templates.firstStep = true;
    const unreturnedDay2 = setup({
      createdAt: daysAgo(2),
      localDevices: [{ lastAt: daysAgo(2) }],
    });
    await unreturnedDay2.sweep.tick(now);
    expect(sent(unreturnedDay2.send)).toEqual([['FIRST_STEP', {}]]);

    const returnedByDeviceDay2 = setup({
      createdAt: daysAgo(2),
      localDevices: [{ lastAt: daysAgo(1) }],
    });
    await returnedByDeviceDay2.sweep.tick(now);
    expect(returnedByDeviceDay2.send).not.toHaveBeenCalled();

    const unreturnedDay3 = setup({
      createdAt: daysAgo(3),
      localDevices: [{ lastAt: daysAgo(3) }],
      tasks: [{ kind: 'TASK' }],
    });
    await unreturnedDay3.sweep.tick(now);
    expect(sent(unreturnedDay3.send)).toEqual([
      ['DAILY_SUMMARY', { count: '1' }],
    ]);

    const returnedByActionDay3 = setup({
      createdAt: daysAgo(3),
      localDevices: [{ lastAt: daysAgo(3) }],
      returnedAfterDay1: true,
      tasks: [{ kind: 'TASK' }],
    });
    await returnedByActionDay3.sweep.tick(now);
    expect(returnedByActionDay3.send).not.toHaveBeenCalled();

    // PG-070: work done on day one alone does not suppress the day-three summary.
    const activeDay1Only = setup({
      createdAt: daysAgo(3),
      localDevices: [{ lastAt: daysAgo(3) }],
      returnedAfterSignup: true,
      returnedAfterDay1: false,
      tasks: [{ kind: 'TASK' }],
    });
    await activeDay1Only.sweep.tick(now);
    expect(sent(activeDay1Only.send)).toEqual([
      ['DAILY_SUMMARY', { count: '1' }],
    ]);

    // Day 1 ACCOUNT_READY and TRIAL_ENDING stay off for Android local-reminder users.
    const day1Android = setup({
      createdAt: daysAgo(1),
      localDevices: [{ lastAt: daysAgo(1) }],
    });
    await day1Android.sweep.tick(now);
    expect(day1Android.send).not.toHaveBeenCalled();
    templates.firstStep = false;
  });

  it('tells an account that did nothing that it is ready, once, the day after signup', async () => {
    const { send, sweep } = setup();
    await sweep.tick(now);
    await sweep.tick(new Date(now.getTime() + 600_000));
    expect(sent(send)).toEqual([['ACCOUNT_READY', {}]]);

    const active = setup({ established: true });
    await active.sweep.tick(now);
    expect(active.send).not.toHaveBeenCalled();

    const signupDay = setup({ createdAt: daysAgo(0.1) });
    await signupDay.sweep.tick(now);
    expect(signupDay.send).not.toHaveBeenCalled();
  });

  it('reminds an account that still did nothing on day two, only once its pattern ID exists', async () => {
    templates.firstStep = false;
    const waiting = setup({
      createdAt: daysAgo(2),
      notices: [{ kind: 'ACCOUNT_READY', createdAt: daysAgo(1) }],
    });
    await waiting.sweep.tick(now);
    expect(waiting.send).not.toHaveBeenCalled();

    templates.firstStep = true;
    const { send, sweep } = setup({
      createdAt: daysAgo(2),
      notices: [{ kind: 'ACCOUNT_READY', createdAt: daysAgo(1) }],
    });
    await sweep.tick(now);
    await sweep.tick(new Date(now.getTime() + 86_400_000));
    expect(sent(send)).toEqual([['FIRST_STEP', {}]]);

    const returned = setup({
      createdAt: daysAgo(2),
      returnedAfterSignup: true,
      notices: [{ kind: 'ACCOUNT_READY', createdAt: daysAgo(1) }],
    });
    await returned.sweep.tick(now);
    expect(returned.send).not.toHaveBeenCalled();

    // PG-070: an account that took its first step on day zero but never returned still gets the day-two SMS.
    const firstStepDay0 = setup({
      createdAt: daysAgo(2),
      established: true,
      notices: [{ kind: 'ACCOUNT_READY', createdAt: daysAgo(1) }],
    });
    await firstStepDay0.sweep.tick(now);
    expect(sent(firstStepDay0.send)).toEqual([['FIRST_STEP', {}]]);
    templates.firstStep = false;
  });

  it('has all four informational Faraz pattern IDs ready in the real registry', async () => {
    const actual = await vi.importActual<typeof import('@all-in-one/api/auth')>(
      '@all-in-one/api/auth',
    );
    for (const template of [
      'ACCOUNT_READY',
      'FIRST_STEP',
      'DAILY_SUMMARY',
      'TRIAL_ENDING',
    ] as const) {
      expect(actual.smsTemplateReady(template)).toBe(true);
    }
  });

  it('sends the day-three summary only with something really planned', async () => {
    const nothing = setup({ createdAt: daysAgo(3) });
    await nothing.sweep.tick(now);
    expect(nothing.send).not.toHaveBeenCalled();

    const { send, sweep } = setup({
      createdAt: daysAgo(3),
      tasks: [{ kind: 'TASK' }, { kind: 'NOTE' }],
      cards: 4,
    });
    await sweep.tick(now);
    expect(sent(send)).toEqual([['DAILY_SUMMARY', { count: '5' }]]);
  });

  it('announces the last day of a trial that nothing follows', async () => {
    const ending = {
      tier: 'trial',
      trialUntil: new Date(now.getTime() + 20 * 3_600_000).toISOString(),
    };
    const { send, sweep } = setup({ createdAt: daysAgo(6), access: ending });
    await sweep.tick(now);
    expect(sent(send)).toEqual([['TRIAL_ENDING', { days: '1' }]]);

    const queued = setup({
      createdAt: daysAgo(6),
      access: {
        ...ending,
        aiUntil: new Date(now.getTime() + 8 * 86_400_000).toISOString(),
      },
    });
    await queued.sweep.tick(now);
    expect(queued.send).not.toHaveBeenCalled();
  });

  it('never sends two in one day, and forgets a failed send so it can retry', async () => {
    const sameDay = setup({
      createdAt: daysAgo(6),
      notices: [{ kind: 'DAILY_SUMMARY', createdAt: now }],
      access: {
        tier: 'trial',
        trialUntil: new Date(now.getTime() + 3_600_000).toISOString(),
      },
    });
    await sameDay.sweep.tick(now);
    expect(sameDay.send).not.toHaveBeenCalled();

    const { send, sweep, rows } = setup();
    send.mockRejectedValueOnce(new Error('provider down'));
    await sweep.tick(now);
    expect(rows).toEqual([]);
    await sweep.tick(now);
    expect(send).toHaveBeenCalledTimes(2);
    expect(rows.map((notice) => notice.kind)).toEqual(['ACCOUNT_READY']);
  });

  it('stays silent at night and when SMS is off', async () => {
    const night = setup();
    // 22:30 Tehran.
    await night.sweep.tick(new Date('2026-11-17T19:00:00Z'));
    expect(night.db.user.findMany).not.toHaveBeenCalled();

    const off = setup({ enabled: false });
    await off.sweep.tick(now);
    expect(off.db.user.findMany).not.toHaveBeenCalled();
  });

  it('stores Faraz send id on send and polls pending deliveries until final or expired', async () => {
    const deliveredAt = new Date('2026-11-17T07:32:00Z');
    const updated: unknown[] = [];
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const update = vi.fn(async (args: unknown) => {
      updated.push(args);
      return {};
    });
    const findMany = vi.fn().mockResolvedValue([
      { userId: 'u1', kind: 'ACCOUNT_READY', providerMessageId: '38083615' },
      { userId: 'u2', kind: 'FIRST_STEP', providerMessageId: '38083616' },
      { userId: 'u3', kind: 'DAILY_SUMMARY', providerMessageId: '38083617' },
    ]);
    const checkDelivery = vi
      .fn()
      .mockResolvedValueOnce({ status: 'DELIVERED', deliveredAt })
      .mockResolvedValueOnce({ status: 'FAILED', deliveredAt: null })
      .mockResolvedValueOnce(null);
    const send = vi.fn().mockResolvedValue('38090001');
    const db = {
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'u9',
            phone: '+989121234567',
            createdAt: daysAgo(1),
            smsNotices: [],
          },
        ]),
      },
      smsNotice: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany,
        update,
        updateMany,
      },
      plannerTask: { findFirst: vi.fn().mockResolvedValue(null) },
      englishCard: {
        findFirst: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(0),
      },
      mealLog: { findFirst: vi.fn().mockResolvedValue(null) },
      workoutLog: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const sweep = new SmsNotices(
      db as unknown as PrismaService,
      { enabled: true, send, checkDelivery } as unknown as SmsService,
      { access: vi.fn() } as unknown as BillingService,
      { filter: vi.fn().mockResolvedValue([]) } as unknown as TasksService,
    );

    await sweep.tick(now);

    // Expired pending rows (>72h) are closed as UNKNOWN.
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          deliveryStatus: 'PENDING',
          providerMessageId: { not: null },
        }),
        data: { deliveryStatus: 'UNKNOWN', deliveryCheckedAt: now },
      }),
    );
    // Delivered, failed, transient null, and newly sent providerMessageId are recorded.
    expect(updated).toEqual([
      {
        where: { userId_kind: { userId: 'u1', kind: 'ACCOUNT_READY' } },
        data: {
          deliveryStatus: 'DELIVERED',
          deliveryCheckedAt: now,
          deliveredAt,
        },
      },
      {
        where: { userId_kind: { userId: 'u2', kind: 'FIRST_STEP' } },
        data: { deliveryStatus: 'FAILED', deliveryCheckedAt: now },
      },
      {
        where: { userId_kind: { userId: 'u3', kind: 'DAILY_SUMMARY' } },
        data: { deliveryCheckedAt: now },
      },
      {
        where: { userId_kind: { userId: 'u9', kind: 'ACCOUNT_READY' } },
        data: { providerMessageId: '38090001', deliveryStatus: 'PENDING' },
      },
    ]);
    expect(db.smsNotice.deleteMany).not.toHaveBeenCalled();
  });
});
