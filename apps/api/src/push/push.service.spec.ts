import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '@all-in-one/api/db';
import type { TasksService } from '@all-in-one/applets/planner/api';
import {
  pushSubscriptionSchema,
  reviewReminderSchema,
  nativePushSchema,
  progressNotificationSchema,
  removePushSchema,
} from '@all-in-one/shared/schemas';
import { PushService, reminderOffset } from './push.service';
import { NativePush } from './native-push';

describe('Native push', () => {
  const token = 'device-token:'.repeat(5);
  function setup(owner = 'u1') {
    const db = {
      user: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ sessionVersion: 7 }),
      },
      pushSubscription: {
        findUnique: vi.fn().mockResolvedValue(owner ? { userId: owner } : null),
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      reviewReminderSetting: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      progressNotificationSetting: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService({ FCM_SERVICE_ACCOUNT_JSON: '{}' }),
      {} as TasksService,
    );
    return { db, service };
  }
  it('validates native tokens and never accepts native endpoints as Web Push URLs', () => {
    expect(
      nativePushSchema.safeParse({ token, platform: 'MACOS' }).success,
    ).toBe(true);
    expect(
      nativePushSchema.safeParse({ token: 'x', platform: 'ANDROID' }).success,
    ).toBe(false);
    expect(nativePushSchema.safeParse({ token, platform: 'WEB' }).success).toBe(
      false,
    );
    const endpoint = `native:${'a'.repeat(64)}`;
    expect(removePushSchema.safeParse({ endpoint }).success).toBe(true);
    expect(
      pushSubscriptionSchema.safeParse({
        endpoint,
        keys: { p256dh: 'a'.repeat(87), auth: 'a'.repeat(22) },
      }).success,
    ).toBe(false);
  });
  it('registers per-user native devices with a stable hashed endpoint and session version', async () => {
    const { db, service } = setup('');
    const result = await service.subscribeNative('u1', {
      token,
      platform: 'ANDROID',
      language: 'en',
    });
    expect(result.endpoint).toMatch(/^native:[a-f0-9]{64}$/);
    expect(result.endpoint).not.toContain(token);
    expect(db.pushSubscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'u1',
          platform: 'ANDROID',
          fcmToken: token,
          sessionVersion: 7,
          language: 'en',
        }),
      }),
    );
    const again = await service.subscribeNative('u1', {
      token,
      platform: 'ANDROID',
    });
    expect(again.endpoint).toBe(result.endpoint);
  });
  it('rejects stealing another account’s token', async () => {
    const { db, service } = setup('other-user');
    await expect(
      service.subscribeNative('u1', { token, platform: 'MACOS' }),
    ).rejects.toThrow('حساب قبلی');
    expect(db.pushSubscription.upsert).not.toHaveBeenCalled();
  });
  it('uses FCM for native devices and removes unregistered tokens', async () => {
    const { db, service } = setup();
    const send = vi
      .spyOn(NativePush.prototype, 'send')
      .mockResolvedValue(undefined);
    const subscription = {
      id: 's1',
      endpoint: 'native:hash',
      p256dh: '',
      auth: '',
      platform: 'MACOS',
      fcmToken: token,
    };
    try {
      expect(
        await service.send(
          subscription,
          'یادآوری',
          '/app/english',
          'review:today',
        ),
      ).toBe(true);
      expect(send).toHaveBeenCalledWith(
        token,
        'یادآوری',
        '/app/english',
        'review:today',
      );
      await service.send(
        { ...subscription, language: 'en' },
        'یادآوری',
        '/app/english',
        'review:english',
      );
      expect(send).toHaveBeenLastCalledWith(
        token,
        'Reminder',
        '/app/english',
        'review:english',
      );
      send.mockRejectedValue({
        code: 'messaging/registration-token-not-registered',
      });
      expect(
        await service.send(
          subscription,
          'یادآوری',
          '/app/english',
          'review:today',
        ),
      ).toBe(false);
      expect(db.pushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { id: 's1' },
      });
      db.pushSubscription.deleteMany.mockClear();
      send.mockRejectedValue({ code: 'messaging/server-unavailable' });
      expect(
        await service.send(
          subscription,
          'یادآوری',
          '/app/english',
          'review:today',
        ),
      ).toBe(false);
      expect(db.pushSubscription.deleteMany).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
    }
  });
});

describe('Web Push reminders', () => {
  it('rejects private addresses and malformed keys', () => {
    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: 'https://127.0.0.1/push',
        keys: { p256dh: 'a'.repeat(87), auth: 'a'.repeat(22) },
      }).success,
    ).toBe(false);
    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/push',
        keys: { p256dh: 'bad', auth: 'bad' },
      }).success,
    ).toBe(false);
  });
  it('parses reminder metadata and bounds advance reminders', () => {
    expect(reminderOffset('TRIGGER:-PT15M')).toBe(-900000);
    expect(reminderOffset('TRIGGER:PT0M')).toBe(-0);
    expect(reminderOffset('-PT1H30M')).toBe(-5400000);
    expect(reminderOffset('TRIGGER:-PT999999H')).toBeNull();
    expect(reminderOffset('unrecognized')).toBeNull();
    // The assistant saved `PT0S` (2026-11-18); it must still fire at the task's time.
    expect(reminderOffset('TRIGGER:PT0S')).toBe(-0);
    expect(reminderOffset('TRIGGER:-P1D')).toBe(-86400000);
  });
  it('deduplicates sends, ignores stale sessions, and rechecks current task state', async () => {
    const keys = new Set<string>();
    const db = {
      reviewReminderSetting: { findMany: vi.fn().mockResolvedValue([]) },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 0 },
          },
          {
            id: 'old',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 1 },
          },
        ]),
      },
      pushDelivery: {
        createMany: vi.fn(async ({ data }) => {
          const key = data[0].subscriptionId + data[0].key;
          if (keys.has(key)) return { count: 0 };
          keys.add(key);
          return { count: 1 };
        }),
        deleteMany: vi.fn(),
      },
    };
    const task = {
      id: 't1',
      title: 'test',
      date: '2026-10-31',
      time: '12:30',
      kind: 'TASK',
      reminders: ['TRIGGER:PT0M'],
    };
    const tasks = { filter: vi.fn().mockResolvedValue([task]) };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      tasks as unknown as TasksService,
    );
    const send = vi.spyOn(service, 'send').mockResolvedValue(true);
    const now = new Date('2026-10-31T09:00:05Z');
    await service.tick(now);
    await service.tick(now);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]).toBe('/app/planner?remind=task%3At1');
    tasks.filter.mockResolvedValue([]); // Completed/deleted tasks are absent on the next scan.
    await service.tick(new Date('2026-10-31T09:01:00Z'));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('skips overdue and unrequested reminders', async () => {
    const db = {
      reviewReminderSetting: { findMany: vi.fn().mockResolvedValue([]) },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 0 },
          },
        ]),
      },
      pushDelivery: { createMany: vi.fn(), deleteMany: vi.fn() },
    };
    const tasks = {
      filter: vi.fn().mockResolvedValue([
        {
          id: 'old',
          date: '2026-10-31',
          time: '12:20',
          kind: 'TASK',
          reminders: ['TRIGGER:PT0M'],
        },
        {
          id: 'off',
          date: '2026-10-31',
          time: '12:30',
          kind: 'TASK',
          reminders: [],
        },
      ]),
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      tasks as unknown as TasksService,
    );
    await service.tick(new Date('2026-10-31T09:00:05Z'));
    expect(db.pushDelivery.createMany).not.toHaveBeenCalled();
  });
});

describe('habit reminders', () => {
  function fixture() {
    const claimed = new Set<string>();
    const habit = {
      id: 'h1',
      userId: 'u1',
      name: 'آب خوردن',
      goal: 2,
      weekdays: [6],
      reminders: ['09:00', '18:00', '18:00'],
      checkins: [] as { date: Date; value: number }[],
    };
    const db = {
      reviewReminderSetting: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 0 },
          },
        ]),
      },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([habit]) },
      pushDelivery: {
        createMany: vi.fn(async ({ data }) => {
          const key = data[0].subscriptionId + data[0].key;
          if (claimed.has(key)) return { count: 0 };
          claimed.add(key);
          return { count: 1 };
        }),
        deleteMany: vi.fn(async (args) => {
          if (args.where.key)
            claimed.delete(args.where.subscriptionId + args.where.key);
          return { count: 1 };
        }),
      },
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      { filter: vi.fn().mockResolvedValue([]) } as unknown as TasksService,
    );
    const send = vi.spyOn(service, 'send').mockResolvedValue(true);
    return { service, send, habit, db };
  }
  it('sends each configured time once in Tehran and opens habits', async () => {
    const { service, send } = fixture();
    await service.tick(new Date('2026-10-31T05:30:05Z'));
    await service.tick(new Date('2026-10-31T05:30:35Z'));
    expect(send).toHaveBeenCalledTimes(1);
    await service.tick(new Date('2026-10-31T14:30:05Z'));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][2]).toMatch(
      /^\/app\/planner\/habits\?remind=habit%3A.+%3A2026-10-31$/,
    );
  });
  it('skips unscheduled days and completed daily goals', async () => {
    const { service, send, habit } = fixture();
    await service.tick(new Date('2026-11-01T05:30:05Z'));
    habit.checkins = [{ date: new Date('2026-10-31T00:00:00Z'), value: 2 }];
    await service.tick(new Date('2026-10-31T05:30:05Z'));
    expect(send).not.toHaveBeenCalled();
  });
  it('still reminds partially completed habits and retries failed sends', async () => {
    const { service, send, habit } = fixture();
    habit.checkins = [{ date: new Date('2026-10-31T00:00:00Z'), value: 1 }];
    send.mockResolvedValueOnce(false).mockResolvedValue(true);
    await service.tick(new Date('2026-10-31T05:30:05Z'));
    await service.tick(new Date('2026-10-31T05:30:35Z'));
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('ignores invalid metadata and catches reminders across Tehran midnight', async () => {
    const { service, send, habit } = fixture();
    habit.reminders = ['23:59', '24:00', 'legacy metadata'];
    await service.tick(new Date('2026-10-31T20:31:00Z')); // Sunday 00:01 Tehran, previous Saturday reminder.
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('language review reminders', () => {
  function fixture(count = 3) {
    const sentKeys = new Set<string>();
    const db = {
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'active',
            userId: 'u1',
            sessionVersion: 1,
            user: { sessionVersion: 1 },
          },
          {
            id: 'expired',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 1 },
          },
        ]),
      },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([]) },
      reviewReminderSetting: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ userId: 'u1', enabled: true, time: '20:00' }]),
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn(async ({ create }) => create),
      },
      englishCard: { count: vi.fn().mockResolvedValue(count) },
      pushDelivery: {
        createMany: vi.fn(async ({ data }) => {
          const key = data[0].subscriptionId + data[0].key;
          if (sentKeys.has(key)) return { count: 0 };
          sentKeys.add(key);
          return { count: 1 };
        }),
        deleteMany: vi.fn(async ({ where }) => {
          if (where.key) sentKeys.delete(where.subscriptionId + where.key);
          return { count: 1 };
        }),
      },
    };
    const tasks = { filter: vi.fn().mockResolvedValue([]) };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      tasks as unknown as TasksService,
    );
    const send = vi.spyOn(service, 'send').mockResolvedValue(true);
    return { service, send, db, tasks };
  }
  it('validates 24-hour times and defaults to on without writing settings', async () => {
    const { service, db } = fixture();
    expect(
      reviewReminderSchema.safeParse({ enabled: true, time: '24:00' }).success,
    ).toBe(false);
    expect(
      reviewReminderSchema.safeParse({ enabled: true, time: '09:30' }).success,
    ).toBe(true);
    expect(await service.reviewSettings('u1')).toEqual({
      enabled: true,
      time: '20:00',
    });
    expect(db.reviewReminderSetting.upsert).not.toHaveBeenCalled();
    await service.updateReviewSettings('u1', { enabled: true, time: '09:30' });
    expect(db.reviewReminderSetting.upsert).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      create: { userId: 'u1', enabled: true, time: '09:30' },
      update: { enabled: true, time: '09:30' },
    });
  });
  it('sends only at the selected Tehran time, once per day, and excludes expired sessions', async () => {
    const { service, send, db } = fixture();
    await service.tick(new Date('2026-10-31T16:29:00Z'));
    expect(send).not.toHaveBeenCalled();
    await service.tick(new Date('2026-10-31T16:30:05Z'));
    await service.tick(new Date('2026-10-31T16:30:35Z'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]).toBe('/app/english');
    expect(db.englishCard.count).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        suspended: false,
        dueAt: { lte: new Date('2026-10-31T16:30:35Z') },
        deck: { userId: 'u1' },
      },
    });
    db.reviewReminderSetting.findMany.mockResolvedValue([
      { userId: 'u1', enabled: true, time: '21:00' },
    ]);
    await service.tick(new Date('2026-10-31T17:30:05Z'));
    expect(send).toHaveBeenCalledTimes(1);
    await service.tick(new Date('2026-11-01T17:30:05Z'));
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('delivers language reminders even when planner queries fail', async () => {
    const { service, send, tasks } = fixture();
    tasks.filter.mockRejectedValue(new Error('Planner unavailable'));
    await service.tick(new Date('2026-10-31T16:30:05Z'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]).toBe('/app/english');
    await service.tick(new Date('2026-10-31T16:30:35Z'));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('does not notify when there are no due cards or the reminder is disabled', async () => {
    const { service, send, db } = fixture(0);
    await service.tick(new Date('2026-10-31T16:30:05Z'));
    expect(send).not.toHaveBeenCalled();
    expect(db.pushDelivery.createMany).not.toHaveBeenCalled();
    db.reviewReminderSetting.findMany.mockResolvedValue([]);
    db.englishCard.count.mockClear();
    await service.tick(new Date('2026-10-31T16:30:35Z'));
    expect(db.englishCard.count).not.toHaveBeenCalled();
    expect(db.reviewReminderSetting.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['u1'] }, enabled: true },
    });
  });
  it('retries failed sends later the same day and keeps the daily limit', async () => {
    const { service, send } = fixture();
    send.mockResolvedValueOnce(false).mockResolvedValue(true);
    await service.tick(new Date('2026-10-31T16:30:05Z'));
    await service.tick(new Date('2026-10-31T16:30:35Z'));
    expect(send).toHaveBeenCalledTimes(2);
    await service.tick(new Date('2026-11-01T16:36:00Z'));
    await service.tick(new Date('2026-11-01T18:00:00Z'));
    expect(send).toHaveBeenCalledTimes(3);
  });
  it('catches up a missed 09:30 reminder after a restart without replaying it twice', async () => {
    const { service, send, db } = fixture();
    db.reviewReminderSetting.findMany.mockResolvedValue([
      { userId: 'u1', enabled: true, time: '09:30' },
    ]);
    await service.tick(new Date('2026-11-02T05:59:59Z'));
    expect(send).not.toHaveBeenCalled();
    await service.tick(new Date('2026-11-02T10:30:00Z'));
    await service.tick(new Date('2026-11-02T10:30:30Z'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][3]).toBe('review:2026-11-02');
  });
  it('does not replay yesterday’s missed reminder after the midnight grace period', async () => {
    const { service, send, db } = fixture();
    db.reviewReminderSetting.findMany.mockResolvedValue([
      { userId: 'u1', enabled: true, time: '23:59' },
    ]);
    await service.tick(new Date('2026-11-01T20:35:01Z'));
    expect(send).not.toHaveBeenCalled();
  });
  it('sends later the same day if cards become due after the scheduled time', async () => {
    const { service, send, db } = fixture(0);
    await service.tick(new Date('2026-11-02T16:30:00Z'));
    expect(send).not.toHaveBeenCalled();
    db.englishCard.count.mockResolvedValue(56);
    await service.tick(new Date('2026-11-02T17:30:00Z'));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('checks the previous Tehran day when the retry window crosses midnight', async () => {
    const { service, send, db } = fixture();
    db.reviewReminderSetting.findMany.mockResolvedValue([
      { userId: 'u1', enabled: true, time: '23:59' },
    ]);
    await service.tick(new Date('2026-10-31T20:31:00Z'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][3]).toBe('review:2026-10-31');
  });
});

describe('progress notifications', () => {
  it('only sends in the Tehran evening window, skips stale devices and deduplicates a successful retry', async () => {
    const keys = new Set<string>();
    const claim = vi.fn(async ({ data: [row] }) => {
      if (keys.has(row.key)) return { count: 0 };
      keys.add(row.key);
      return { count: 1 };
    });
    const db = {
      progressNotificationSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            userId: 'u1',
            firstWeek: true,
            weekly: false,
            user: { createdAt: new Date('2026-11-06T12:00:00Z') },
          },
        ]),
      },
      reviewReminderSetting: { findMany: vi.fn().mockResolvedValue([]) },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'current',
            userId: 'u1',
            sessionVersion: 1,
            user: { sessionVersion: 1 },
          },
          {
            id: 'stale',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 1 },
          },
        ]),
      },
      pushDelivery: {
        createMany: claim,
        deleteMany: vi.fn(async ({ where }) => ({
          count: Number(keys.delete(where.key)),
        })),
      },
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      { filter: vi.fn().mockResolvedValue([]) } as unknown as TasksService,
    );
    const send = vi
      .spyOn(service, 'send')
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    await service.tick(new Date('2026-11-07T14:29:00Z'));
    // Before the evening slot only the daily-tasks digest may read the settings.
    expect(
      db.progressNotificationSetting.findMany.mock.calls.filter(
        ([query]) => !query.where.dailyTasks,
      ),
    ).toEqual([]);
    const slot = new Date('2026-11-07T14:30:00Z');
    await service.tick(slot);
    await service.tick(slot);
    await service.tick(slot);
    await service.tick(new Date('2026-11-07T15:30:00Z'));
    await service.tick(new Date('2026-11-08T14:30:00Z'));
    expect(
      send.mock.calls.map(([device, , url, key]) => [device.id, url, key]),
    ).toEqual([
      ['current', '/app/', 'progress:2026-11-07'],
      ['current', '/app/', 'progress:2026-11-07'],
    ]);
  });

  it('sends a Saturday digest only when the completed week has activity', async () => {
    const db = {
      progressNotificationSetting: {
        findMany: vi.fn().mockResolvedValue([
          {
            userId: 'u1',
            firstWeek: false,
            weekly: true,
            user: { createdAt: new Date('2026-10-01T12:00:00Z') },
          },
        ]),
      },
      reviewReminderSetting: { findMany: vi.fn().mockResolvedValue([]) },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'current',
            userId: 'u1',
            sessionVersion: 1,
            user: { sessionVersion: 1 },
          },
        ]),
      },
      pushDelivery: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      { filter: vi.fn().mockResolvedValue([]) } as unknown as TasksService,
    );
    const digest = {
      from: '2026-10-31',
      to: '2026-11-06',
      tasks: 0,
      reviews: 0,
      workouts: 0,
      meals: 0,
    };
    vi.spyOn(service, 'weeklyProgress')
      .mockResolvedValueOnce(digest)
      .mockResolvedValueOnce({ ...digest, reviews: 1 });
    const send = vi.spyOn(service, 'send').mockResolvedValue(true);
    const slot = new Date('2026-11-07T14:30:00Z');
    await service.tick(slot);
    expect(send).not.toHaveBeenCalled();
    await service.tick(slot);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'current' }),
      'گزارش هفتگی‌ات آماده است',
      '/app/account#weekly-progress',
      'progress:2026-11-07',
    );
  });

  it('builds the digest for the last complete Tehran week', async () => {
    const db = {
      plannerTask: { count: vi.fn().mockResolvedValue(3) },
      englishReviewDay: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { reviews: 5 } }),
      },
      workoutLog: { count: vi.fn().mockResolvedValue(2) },
      mealLog: { count: vi.fn().mockResolvedValue(4) },
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      {} as TasksService,
    );
    expect(
      await service.weeklyProgress('u1', new Date('2026-11-07T14:30:00Z')),
    ).toEqual({
      from: '2026-10-31',
      to: '2026-11-06',
      tasks: 3,
      reviews: 5,
      workouts: 2,
      meals: 4,
    });
    expect(db.plannerTask.count).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        status: 'DONE',
        deletedAt: null,
        completedAt: {
          gte: new Date('2026-10-30T20:30:00Z'),
          lt: new Date('2026-11-06T20:30:00Z'),
        },
      },
    });
  });
});

describe('daily tasks digest', () => {
  function setup(tasks: { kind: string }[]) {
    const keys = new Set<string>();
    const db = {
      progressNotificationSetting: {
        findMany: vi.fn(async ({ where }) =>
          where.dailyTasks ? [{ userId: 'u1', dailyTasksTime: '08:30' }] : [],
        ),
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn(async ({ update }) => ({
          firstWeek: true,
          weekly: true,
          dailyTasks: false,
          dailyTasksTime: '08:30',
          ...update,
        })),
      },
      reviewReminderSetting: { findMany: vi.fn().mockResolvedValue([]) },
      plannerHabit: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'current',
            userId: 'u1',
            sessionVersion: 1,
            user: { sessionVersion: 1 },
          },
          {
            id: 'stale',
            userId: 'u1',
            sessionVersion: 0,
            user: { sessionVersion: 1 },
          },
        ]),
      },
      pushDelivery: {
        createMany: vi.fn(async ({ data: [row] }) => {
          if (keys.has(row.key)) return { count: 0 };
          keys.add(row.key);
          return { count: 1 };
        }),
        deleteMany: vi.fn(async ({ where }) => ({
          count: Number(keys.delete(where.key)),
        })),
      },
    };
    const filter = vi.fn().mockResolvedValue(tasks);
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService(),
      { filter } as unknown as TasksService,
    );
    const send = vi.spyOn(service, 'send').mockResolvedValue(true);
    return { db, service, send, filter };
  }
  const digests = (send: ReturnType<typeof setup>['send']) =>
    send.mock.calls
      .filter(([, , , key]) => String(key).startsWith('daily-tasks:'))
      .map(([device, title, url, key, values]) => [
        device.id,
        title,
        url,
        key,
        values,
      ]);

  it('sends once in the morning window with the number of open tasks', async () => {
    const { service, send } = setup([
      { kind: 'TASK' },
      { kind: 'TASK' },
      { kind: 'NOTE' },
    ]);
    // 08:30 Tehran is 05:00 UTC.
    await service.tick(new Date('2026-11-17T04:59:00Z'));
    expect(digests(send)).toEqual([]);
    await service.tick(new Date('2026-11-17T05:00:00Z'));
    await service.tick(new Date('2026-11-17T06:00:00Z'));
    // Three hours later the morning is over.
    await service.tick(new Date('2026-11-18T08:00:00Z'));
    expect(digests(send)).toEqual([
      [
        'current',
        'امروز {0} کار در برنامه‌ات داری',
        '/app/planner',
        'daily-tasks:2026-11-17',
        [2],
      ],
    ]);
  });

  it('stays silent on a day without open tasks and retries a failed send', async () => {
    const empty = setup([]);
    await empty.service.tick(new Date('2026-11-17T05:00:00Z'));
    expect(digests(empty.send)).toEqual([]);

    const { service, send } = setup([{ kind: 'TASK' }]);
    send.mockResolvedValueOnce(false);
    await service.tick(new Date('2026-11-17T05:00:00Z'));
    await service.tick(new Date('2026-11-17T05:01:00Z'));
    expect(digests(send)).toHaveLength(2);
  });

  it('defaults to on and keeps fields an older client does not send', async () => {
    const { db, service } = setup([]);
    expect(await service.progressSettings('u1')).toEqual({
      firstWeek: true,
      weekly: true,
      dailyTasks: true,
      dailyTasksTime: '10:00',
      sms: true,
    });
    expect(
      progressNotificationSchema.safeParse({ firstWeek: true, weekly: false })
        .success,
    ).toBe(true);
    expect(
      progressNotificationSchema.safeParse({
        firstWeek: true,
        weekly: false,
        dailyTasks: true,
        dailyTasksTime: '25:00',
      }).success,
    ).toBe(false);
    await service.updateProgressSettings('u1', {
      firstWeek: true,
      weekly: false,
    });
    expect(
      db.progressNotificationSetting.upsert.mock.calls[0][0].update,
    ).toEqual({ firstWeek: true, weekly: false });
  });
});

describe('Local schedule for the Android app', () => {
  // 2026-11-19 09:00 Tehran (a Thursday).
  const now = new Date('2026-11-19T05:30:00Z');
  function setup() {
    const db = {
      plannerHabit: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'h1',
            name: 'Walk',
            goal: 1,
            reminders: ['08:00', '20:00'],
            weekdays: [0, 1, 2, 3, 4, 5, 6],
            checkins: [],
            startDate: null,
            createdAt: new Date('2026-11-01T00:00:00Z'),
          },
        ]),
      },
      reviewReminderSetting: {
        findUnique: vi.fn().mockResolvedValue({ enabled: true, time: '20:30' }),
      },
      progressNotificationSetting: {
        findUnique: vi.fn().mockResolvedValue({
          dailyTasks: true,
          dailyTasksTime: '10:00',
          weekly: true,
          firstWeek: false,
        }),
      },
      englishCard: { count: vi.fn().mockResolvedValue(3) },
      focusPushTimer: {
        // A running Pomodoro ending at 11:00 Tehran.
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'f1', dueAt: new Date('2026-11-19T07:30:00Z') },
          ]),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          createdAt: new Date('2026-11-01T08:00:00Z'),
          role: 'CUSTOMER',
          emailVerifiedAt: null,
          phoneVerifiedAt: new Date('2026-11-01T08:00:00Z'),
        }),
      },
    };
    const tasks = {
      filter: vi.fn().mockResolvedValue([
        {
          id: 't1',
          kind: 'TASK',
          title: 'Dentist',
          date: '2026-11-19',
          time: '17:00',
          reminders: ['PT0S', '-PT30M'],
        },
        {
          id: 't2',
          kind: 'TASK',
          title: 'Past',
          date: '2026-11-19',
          time: '08:00',
          reminders: ['PT0S'],
        },
      ]),
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService({}),
      tasks as unknown as TasksService,
    );
    return { service, tasks };
  }

  it('lists only future reminders of the next week, soonest first, in the chosen language', async () => {
    const { service } = setup();
    const items = await service.localSchedule('u1', 'en', now);
    const today = items.filter(
      (i) => i.at < Date.parse('2026-11-19T20:30:00Z'),
    );
    // 09:00 now: the 08:00 task and 08:00 habit are past; 10:00 summary, 16:30 and 17:00 task, 20:00 habit, 20:30 review.
    expect(today.map((i) => i.id.split(':')[0])).toEqual([
      'daily-tasks',
      'focus',
      'task',
      'task',
      'habit',
      'review',
    ]);
    expect(today[0].title).toBe('You have 2 tasks planned for today');
    expect(today[1].title).toBe('Pomodoro complete. Time for a break.');
    expect(today[2].title).toBe('Dentist');
    expect(today[2].at).toBe(Date.parse('2026-11-19T13:00:00Z'));
    // Saturday 2026-11-21, 18:00 Tehran: the weekly report, tagged for Android click telemetry (PG-042).
    expect(items.find((i) => i.id === 'progress:2026-11-21')).toMatchObject({
      at: Date.parse('2026-11-21T14:30:00Z'),
      url: '/app/account?aio_src=local_reminder#weekly-progress',
    });
    expect(items.every((i) => i.at > now.getTime())).toBe(true);
    expect(items.every((i) => i.url.startsWith('/app/'))).toBe(true);
    expect(items.every((i) => i.url.includes('aio_src=local_reminder'))).toBe(
      true,
    );
    expect(items.length).toBeLessThanOrEqual(60);
    expect([...items].sort((a, b) => a.at - b.at)).toEqual(items);
  });
});

describe('Reminders on by default (directive 180)', () => {
  function setup() {
    const db = {
      reviewReminderSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      progressNotificationSetting: {
        findUnique: vi.fn().mockResolvedValue(null),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      pushSubscription: { findFirst: vi.fn().mockResolvedValue(null) },
      localReminderDevice: {
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const service = new PushService(
      db as unknown as PrismaService,
      new ConfigService({}),
      {} as TasksService,
    );
    return { db, service };
  }
  it('shows every reminder as on for an account that saved no choice', async () => {
    const { service } = setup();
    expect(await service.reviewSettings('u1')).toEqual({
      enabled: true,
      time: '20:00',
    });
    expect(await service.progressSettings('u1')).toMatchObject({
      firstWeek: true,
      weekly: true,
      dailyTasks: true,
      dailyTasksTime: '10:00',
    });
  });
  it('stores the defaults once and never overwrites a saved choice', async () => {
    const { db, service } = setup();
    await service.ensureDefaultReminders('u1');
    expect(db.reviewReminderSetting.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'u1' }],
      skipDuplicates: true,
    });
    expect(db.progressNotificationSetting.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'u1' }],
      skipDuplicates: true,
    });
  });
  it('records the Android build that scheduled reminders, without a device identifier', async () => {
    const { db, service } = setup();
    const now = new Date('2026-11-20T08:00:00Z');
    await service.recordLocalDevice('u1', 'bazaar', 12, now);
    expect(db.localReminderDevice.upsert).toHaveBeenCalledWith({
      where: { userId_client: { userId: 'u1', client: 'bazaar' } },
      create: {
        userId: 'u1',
        client: 'bazaar',
        reminders: 12,
        firstAt: now,
        lastAt: now,
      },
      update: { reminders: 12, lastAt: now },
    });
    await service.removeLocalDevice('u1', 'bazaar');
    expect(db.localReminderDevice.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', client: 'bazaar' },
    });
  });
  it('counts a recent Android schedule as a reminder device', async () => {
    const { db, service } = setup();
    const now = new Date('2026-11-20T08:00:00Z');
    expect(await service.hasReminderDevice('u1', now)).toBe(false);
    db.localReminderDevice.findFirst.mockResolvedValue({ userId: 'u1' });
    expect(await service.hasReminderDevice('u1', now)).toBe(true);
    expect(db.localReminderDevice.findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        lastAt: { gte: new Date(now.getTime() - 14 * 86_400_000) },
      },
      select: { userId: true },
    });
  });
});
