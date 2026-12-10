import { loadMessages, translateMessage } from '@all-in-one/localization';
import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  ServiceUnavailableException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@all-in-one/api/db';
import { TasksService } from '@all-in-one/applets/planner/api';
import {
  addDays,
  isoDateIn,
  habitDueOn,
  zonedInstant,
  reminderMinutesBefore,
} from '@all-in-one/applets/planner/contracts';
import type {
  PushSubscriptionInput,
  ReviewReminderSettings,
  NativePushInput,
  ProgressNotificationInput,
  ProgressNotificationSettings,
  WeeklyProgress,
} from '@all-in-one/shared/schemas';
import {
  DAILY_TASKS_DEFAULT_TIME,
  LOCAL_REMINDER_SOURCE_PARAM,
  LOCAL_REMINDER_SOURCE_VALUE,
  LOCAL_SCHEDULE_DAYS,
  LOCAL_SCHEDULE_LIMIT,
  type LocalReminder,
} from '@all-in-one/shared/schemas';
import * as webpush from 'web-push';
import { createHash } from 'node:crypto';
import { NativePush } from './native-push';

/** Milliseconds from the task's time to its reminder (≤ 0), for every ISO spelling a client may have saved. */
export function reminderOffset(value: string): number | null {
  const minutes = reminderMinutesBefore(value);
  return minutes === null ? null : -minutes * 60000;
}
/** A device that fetched its schedule within this many days still has reminders on (directive 180). */
export const LOCAL_DEVICE_ACTIVE_DAYS = 14;
export type LocalReminderClient = 'bazaar' | 'myket' | 'direct_apk';

const PROGRESS_FIELDS = {
  firstWeek: true,
  weekly: true,
  dailyTasks: true,
  dailyTasksTime: true,
  sms: true,
} as const;

/** Appends the local-reminder source query parameter while preserving existing query and hash (PG-042). */
export function withLocalReminderSource(url: string): string {
  const hashIndex = url.indexOf('#');
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const queryIndex = base.indexOf('?');
  const path = queryIndex >= 0 ? base.slice(0, queryIndex) : base;
  const params = new URLSearchParams(
    queryIndex >= 0 ? base.slice(queryIndex + 1) : '',
  );
  params.set(LOCAL_REMINDER_SOURCE_PARAM, LOCAL_REMINDER_SOURCE_VALUE);
  return `${path}?${params.toString()}${hash}`;
}

@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PushService.name);
  private timer?: ReturnType<typeof setInterval>;
  private readonly focusTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private running = false;
  private readonly native: NativePush;
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly tasks: TasksService,
  ) {
    this.native = new NativePush(config);
  }
  status() {
    const publicKey = this.config.get<string>('VAPID_PUBLIC_KEY');
    return {
      enabled: !!(
        publicKey &&
        this.config.get('VAPID_PRIVATE_KEY') &&
        this.config.get('VAPID_SUBJECT')
      ),
      publicKey: publicKey ?? null,
      nativeEnabled: this.native.enabled,
    };
  }
  onModuleInit() {
    this.native.start();
    if (this.status().enabled || this.native.enabled) {
      this.timer = setInterval(() => {
        void this.tick();
      }, 30000);
      this.timer.unref();
      void this.tick();
      void this.armPendingFocusTimers();
    }
  }
  onModuleDestroy() {
    this.native.stop();
    if (this.timer) clearInterval(this.timer);
    for (const handle of this.focusTimers.values()) clearTimeout(handle);
    this.focusTimers.clear();
  }
  private armFocusTimer(id: string, dueAt: Date) {
    this.disarmFocusTimer(id);
    if (!this.status().enabled && !this.native.enabled) return;
    const delay = Math.min(
      Math.max(0, dueAt.getTime() - Date.now()),
      2_147_483_647,
    );
    const handle = setTimeout(() => {
      this.focusTimers.delete(id);
      void this.deliverFocusTimerById(id);
    }, delay);
    handle.unref();
    this.focusTimers.set(id, handle);
  }
  private disarmFocusTimer(id: string) {
    const handle = this.focusTimers.get(id);
    if (handle) {
      clearTimeout(handle);
      this.focusTimers.delete(id);
    }
  }
  private async armPendingFocusTimers() {
    const pending = await this.db.focusPushTimer.findMany({
      where: { dueAt: { gt: new Date() } },
      select: { id: true, dueAt: true },
    });
    for (const t of pending) this.armFocusTimer(t.id, t.dueAt);
  }
  async scheduleFocus(userId: string, remainingMs: number) {
    const { sessionVersion } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { sessionVersion: true },
    });
    const existing = await this.db.focusPushTimer.findMany({
      where: { userId },
      select: { id: true },
    });
    if (existing.length) {
      for (const row of existing) this.disarmFocusTimer(row.id);
      await this.db.focusPushTimer.deleteMany({ where: { userId } });
    }
    const timer = await this.db.focusPushTimer.create({
      data: {
        userId,
        sessionVersion,
        dueAt: new Date(Date.now() + remainingMs),
      },
    });
    this.armFocusTimer(timer.id, timer.dueAt);
    return { id: timer.id, dueAt: timer.dueAt.toISOString() };
  }

  async cancelFocus(userId: string, id: string) {
    this.disarmFocusTimer(id);
    await this.db.focusPushTimer.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  async deliverFocusTimerById(id: string) {
    const timer = await this.db.focusPushTimer.findUnique({
      where: { id },
      include: { user: { select: { sessionVersion: true } } },
    });
    if (!timer) return;
    await this.deliverFocusTimer(timer);
  }

  private async deliverFocusTimer(timer: {
    id: string;
    userId: string;
    sessionVersion: number;
    user: { sessionVersion: number };
  }) {
    if (timer.sessionVersion !== timer.user.sessionVersion) return;
    const subscriptions = await this.db.pushSubscription.findMany({
      where: { userId: timer.userId, sessionVersion: timer.sessionVersion },
    });
    for (const sub of subscriptions) {
      const key = `focus:${timer.id}`;
      const claimed = await this.db.pushDelivery.createMany({
        data: [{ subscriptionId: sub.id, key }],
        skipDuplicates: true,
      });
      if (!claimed.count) continue;
      // A pause/reset may have cancelled this timer during the sweep.
      if (!(await this.db.focusPushTimer.count({ where: { id: timer.id } })))
        continue;
      const sent = await this.send(
        sub,
        'پومودورو تمام شد؛ وقت استراحت است.',
        '/app/planner/focus',
        key,
      );
      if (!sent)
        await this.db.pushDelivery.deleteMany({
          where: { subscriptionId: sub.id, key },
        });
    }
  }

  async sendFocusReminders(now: Date) {
    const cutoff = new Date(now.getTime() - 300_000);
    const timers = await this.db.focusPushTimer.findMany({
      where: { dueAt: { lte: now, gte: cutoff } },
      include: { user: { select: { sessionVersion: true } } },
    });
    for (const timer of timers) {
      await this.deliverFocusTimer(timer);
    }
    await this.db.focusPushTimer.deleteMany({
      where: { dueAt: { lt: cutoff } },
    });
  }

  async reviewSettings(userId: string): Promise<ReviewReminderSettings> {
    const settings = await this.db.reviewReminderSetting.findUnique({
      where: { userId },
    });
    return settings
      ? { enabled: settings.enabled, time: settings.time }
      : { enabled: true, time: '20:00' };
  }
  async updateReviewSettings(
    userId: string,
    input: ReviewReminderSettings,
  ): Promise<ReviewReminderSettings> {
    const settings = await this.db.reviewReminderSetting.upsert({
      where: { userId },
      create: { userId, ...input },
      update: input,
    });
    return { enabled: settings.enabled, time: settings.time };
  }

  async progressSettings(
    userId: string,
  ): Promise<ProgressNotificationSettings> {
    return (
      (await this.db.progressNotificationSetting.findUnique({
        where: { userId },
        select: PROGRESS_FIELDS,
      })) ?? {
        firstWeek: true,
        weekly: true,
        dailyTasks: true,
        dailyTasksTime: DAILY_TASKS_DEFAULT_TIME,
        sms: true,
      }
    );
  }

  /**
   * Reminders are on by default (directive 180): the first device of an account stores the defaults (column
   * defaults: all on), so the senders, which read stored rows, include it. A choice the account already saved is
   * never changed.
   */
  async ensureDefaultReminders(userId: string) {
    await Promise.all([
      this.db.reviewReminderSetting.createMany({
        data: [{ userId }],
        skipDuplicates: true,
      }),
      this.db.progressNotificationSetting.createMany({
        data: [{ userId }],
        skipDuplicates: true,
      }),
    ]);
  }

  /** The Android app fetched its schedule: it has reminders on (the server never sees local notifications). */
  async recordLocalDevice(
    userId: string,
    client: LocalReminderClient,
    reminders: number,
    now = new Date(),
  ) {
    await this.db.localReminderDevice.upsert({
      where: { userId_client: { userId, client } },
      create: { userId, client, reminders, firstAt: now, lastAt: now },
      update: { reminders, lastAt: now },
    });
  }
  async removeLocalDevice(userId: string, client: LocalReminderClient) {
    await this.db.localReminderDevice.deleteMany({ where: { userId, client } });
    return { ok: true };
  }
  /** A web/native push subscription or an Android app that scheduled reminders recently. */
  async hasReminderDevice(userId: string, now = new Date()) {
    const since = new Date(
      now.getTime() - LOCAL_DEVICE_ACTIVE_DAYS * 86_400_000,
    );
    const [push, local] = await Promise.all([
      this.db.pushSubscription.findFirst({
        where: { userId },
        select: { id: true },
      }),
      this.db.localReminderDevice.findFirst({
        where: { userId, lastAt: { gte: since } },
        select: { userId: true },
      }),
    ]);
    return !!(push || local);
  }

  /** Fields an older client does not send keep their stored value. */
  async updateProgressSettings(
    userId: string,
    input: ProgressNotificationInput,
  ): Promise<ProgressNotificationSettings> {
    return this.db.progressNotificationSetting.upsert({
      where: { userId },
      create: { userId, ...input },
      update: input,
      select: PROGRESS_FIELDS,
    });
  }

  /**
   * Morning digest of today's open tasks. Due from the chosen Tehran time for three hours, so a restart does
   * not lose the morning and nothing arrives late in the day; skipped when the day has no open task.
   */
  private async sendDailyTasks(
    subscriptions: (Parameters<PushService['send']>[0] & { userId: string })[],
    today: string,
    now: Date,
  ) {
    if (!subscriptions.length) return;
    const settings = await this.db.progressNotificationSetting.findMany({
      where: {
        userId: { in: [...new Set(subscriptions.map((sub) => sub.userId))] },
        dailyTasks: true,
      },
      select: { userId: true, dailyTasksTime: true },
    });
    for (const setting of settings) {
      const due = zonedInstant(
        today,
        setting.dailyTasksTime,
        'Asia/Tehran',
      )?.getTime();
      if (
        due === undefined ||
        now.getTime() < due ||
        now.getTime() >= due + 3 * 3_600_000
      )
        continue;
      const open = (
        await this.tasks.filter(
          setting.userId,
          { from: today, to: today, status: 'open' },
          true,
        )
      ).filter((task) => task.kind === 'TASK').length;
      if (!open) continue;
      const key = `daily-tasks:${today}`;
      for (const sub of subscriptions.filter(
        (s) => s.userId === setting.userId,
      )) {
        const claimed = await this.db.pushDelivery.createMany({
          data: [{ subscriptionId: sub.id, key }],
          skipDuplicates: true,
        });
        if (!claimed.count) continue;
        const sent = await this.send(
          sub,
          'امروز {0} کار در برنامه‌ات داری',
          '/app/planner',
          key,
          [open],
        );
        if (!sent)
          await this.db.pushDelivery.deleteMany({
            where: { subscriptionId: sub.id, key },
          });
      }
    }
  }

  /** The last complete Saturday–Friday week in Tehran. */
  async weeklyProgress(
    userId: string,
    now = new Date(),
  ): Promise<WeeklyProgress> {
    const today = isoDateIn(now, 'Asia/Tehran');
    const weekday = new Date(today).getUTCDay();
    const next = addDays(today, -((weekday + 1) % 7));
    const from = addDays(next, -7);
    const to = addDays(next, -1);
    const date = { gte: new Date(from), lt: new Date(next) };
    const completedAt = {
      gte: zonedInstant(from, '00:00', 'Asia/Tehran')!,
      lt: zonedInstant(next, '00:00', 'Asia/Tehran')!,
    };
    const [tasks, reviews, workouts, meals] = await Promise.all([
      this.db.plannerTask.count({
        where: { userId, completedAt, status: 'DONE', deletedAt: null },
      }),
      this.db.englishReviewDay.aggregate({
        where: { userId, date },
        _sum: { reviews: true },
      }),
      this.db.workoutLog.count({ where: { userId, date } }),
      this.db.mealLog.count({ where: { userId, date } }),
    ]);
    return {
      from,
      to,
      tasks,
      reviews: reviews._sum.reviews ?? 0,
      workouts,
      meals,
    };
  }

  private async sendProgress(
    subscriptions: (Parameters<PushService['send']>[0] & { userId: string })[],
    today: string,
    now: Date,
  ) {
    if (!subscriptions.length) return;
    // Fixed Tehran daytime slot, with a one-hour retry window. Never catch up at night.
    const due = zonedInstant(today, '18:00', 'Asia/Tehran');
    if (!due || now < due || now.getTime() >= due.getTime() + 3_600_000) return;
    const isSaturday = new Date(today).getUTCDay() === 6;
    const settings = await this.db.progressNotificationSetting.findMany({
      where: {
        userId: { in: [...new Set(subscriptions.map((sub) => sub.userId))] },
        OR: [{ firstWeek: true }, ...(isSaturday ? [{ weekly: true }] : [])],
        user: {
          role: 'CUSTOMER',
          // Confirmed by email, or a phone-only account (directive 119).
          OR: [
            { emailVerifiedAt: { not: null } },
            { phoneVerifiedAt: { not: null } },
          ],
        },
      },
      include: { user: { select: { createdAt: true } } },
    });
    for (const setting of settings) {
      const signup = isoDateIn(setting.user.createdAt, 'Asia/Tehran');
      const firstWeek =
        setting.firstWeek &&
        [1, 3, 5].some((day) => addDays(signup, day) === today);
      const weekly =
        setting.weekly && isSaturday
          ? await this.weeklyProgress(setting.userId, now)
          : undefined;
      const hasProgress =
        weekly &&
        weekly.tasks + weekly.reviews + weekly.workouts + weekly.meals > 0;
      if (!firstWeek && !hasProgress) continue;
      // At most one progress push per device/day, even if the two schedules coincide.
      const key = `progress:${today}`;
      for (const sub of subscriptions.filter(
        (s) => s.userId === setting.userId,
      )) {
        const claimed = await this.db.pushDelivery.createMany({
          data: [{ subscriptionId: sub.id, key }],
          skipDuplicates: true,
        });
        if (!claimed.count) continue;
        const sent = await this.send(
          sub,
          hasProgress
            ? 'گزارش هفتگی‌ات آماده است'
            : 'برای یک قدم کوچک به Poshtetgarm برگرد',
          hasProgress ? '/app/account#weekly-progress' : '/app/',
          key,
        );
        if (!sent)
          await this.db.pushDelivery.deleteMany({
            where: { subscriptionId: sub.id, key },
          });
      }
    }
  }

  /**
   * The timed reminders of the next week for the Android app to schedule on the device: task reminders, habit
   * reminders on their weekdays, the language review time (when the account has cards), the morning summary on
   * days with open tasks, a running Pomodoro's end (the web app resyncs right after start, pause or reset), the
   * Saturday report and the first-week nudges at 18:00. Same wording as the server push; soonest first, at most
   * `LOCAL_SCHEDULE_LIMIT`. The trial-ending reminder is added by the controller (`TrialEndingPush`).
   */
  async localSchedule(
    userId: string,
    language: 'fa' | 'en' = 'fa',
    now = new Date(),
  ): Promise<LocalReminder[]> {
    await loadMessages();
    const t = (text: string, values: readonly (string | number)[] = []) =>
      translateMessage(text, language, values);
    const today = isoDateIn(now, 'Asia/Tehran');
    const last = addDays(today, LOCAL_SCHEDULE_DAYS - 1);
    const end = now.getTime() + LOCAL_SCHEDULE_DAYS * 86_400_000;
    const items: LocalReminder[] = [];
    const add = (
      id: string,
      at: number | undefined,
      title: string,
      url: string,
    ) => {
      if (at !== undefined && at > now.getTime() && at <= end)
        items.push({ id, at, title, url: withLocalReminderSource(url) });
    };
    const days = Array.from({ length: LOCAL_SCHEDULE_DAYS }, (_, i) =>
      addDays(today, i),
    );

    const tasks = (
      await this.tasks.filter(
        userId,
        { from: today, to: last, status: 'open' },
        true,
      )
    ).filter((task) => task.kind === 'TASK');
    for (const task of tasks) {
      if (!task.date || !task.time) continue;
      const at = zonedInstant(task.date, task.time, 'Asia/Tehran');
      if (!at) continue;
      const offsets = task.reminders
        .map(reminderOffset)
        .filter((x): x is number => x !== null);
      for (const offset of new Set(offsets))
        add(
          `task:${task.id}:${at.getTime() + offset}`,
          at.getTime() + offset,
          task.title,
          `/app/planner?remind=${encodeURIComponent(`task:${task.id}`)}`,
        );
    }

    const habits = await this.db.plannerHabit.findMany({
      where: { userId, archived: false, NOT: { reminders: { isEmpty: true } } },
      include: {
        checkins: { where: { date: new Date(`${today}T00:00:00Z`) } },
      },
    });
    for (const habit of habits)
      for (const date of days) {
        if (!habitDueOn(habit, date)) continue;
        if (date === today && habit.checkins.some((c) => c.value >= habit.goal))
          continue;
        for (const time of new Set(habit.reminders)) {
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) continue;
          const at = zonedInstant(date, time, 'Asia/Tehran')?.getTime();
          add(
            `habit:${habit.id}:${at}`,
            at,
            t('وقت {0} است', [habit.name]),
            `/app/planner/habits?remind=${encodeURIComponent(`habit:${habit.id}:${date}`)}`,
          );
        }
      }

    const [review, progress, cards, focus, user] = await Promise.all([
      this.db.reviewReminderSetting.findUnique({ where: { userId } }),
      this.db.progressNotificationSetting.findUnique({ where: { userId } }),
      this.db.englishCard.count({
        where: { userId, suspended: false, deck: { userId } },
      }),
      this.db.focusPushTimer.findMany({
        where: { userId, dueAt: { gt: now } },
        select: { id: true, dueAt: true },
      }),
      this.db.user.findUnique({
        where: { id: userId },
        select: {
          createdAt: true,
          role: true,
          emailVerifiedAt: true,
          phoneVerifiedAt: true,
        },
      }),
    ]);
    for (const timer of focus)
      add(
        `focus:${timer.id}`,
        timer.dueAt.getTime(),
        t('پومودورو تمام شد؛ وقت استراحت است.'),
        '/app/planner/focus',
      );
    // Same rule as sendProgress: confirmed customers, 18:00 Tehran, at most one a day (the report wins).
    if (
      progress &&
      user?.role === 'CUSTOMER' &&
      (user.emailVerifiedAt || user.phoneVerifiedAt)
    ) {
      const signup = isoDateIn(user.createdAt, 'Asia/Tehran');
      for (const date of days) {
        const at = zonedInstant(date, '18:00', 'Asia/Tehran')?.getTime();
        const saturday = new Date(date).getUTCDay() === 6;
        if (progress.weekly && saturday)
          add(
            `progress:${date}`,
            at,
            t('گزارش هفتگی‌ات آماده است'),
            '/app/account#weekly-progress',
          );
        else if (
          progress.firstWeek &&
          [1, 3, 5].some((day) => addDays(signup, day) === date)
        )
          add(
            `progress:${date}`,
            at,
            t('برای یک قدم کوچک به Poshtetgarm برگرد'),
            '/app/',
          );
      }
    }
    if (review?.enabled && cards)
      for (const date of days) {
        const at = zonedInstant(date, review.time, 'Asia/Tehran')?.getTime();
        add(
          `review:${date}`,
          at,
          t('وقت مرور کارت‌های زبان است'),
          '/app/english',
        );
      }
    if (progress?.dailyTasks)
      for (const date of days) {
        const open = tasks.filter((task) => task.date === date).length;
        if (!open) continue;
        const at = zonedInstant(
          date,
          progress.dailyTasksTime,
          'Asia/Tehran',
        )?.getTime();
        add(
          `daily-tasks:${date}`,
          at,
          t('امروز {0} کار در برنامه‌ات داری', [open]),
          '/app/planner',
        );
      }
    return items.sort((a, b) => a.at - b.at).slice(0, LOCAL_SCHEDULE_LIMIT);
  }

  async subscribe(userId: string, input: PushSubscriptionInput) {
    if (!this.status().enabled)
      throw new ServiceUnavailableException(
        'اعلان‌های سرور هنوز تنظیم نشده‌اند.',
      );
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const existing = await this.db.pushSubscription.findUnique({
      where: { endpoint: input.endpoint },
    });
    if (existing && existing.userId !== userId)
      throw new ConflictException(
        'ابتدا اعلان‌های حساب قبلی را در این مرورگر غیرفعال کن.',
      );
    const data = {
      userId,
      endpoint: input.endpoint,
      ...input.keys,
      sessionVersion: user.sessionVersion,
      language: input.language ?? 'fa',
    };
    await this.db.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: data,
      update: data,
    });
    await this.ensureDefaultReminders(userId);
    return { ok: true };
  }
  async subscribeNative(userId: string, input: NativePushInput) {
    if (!this.native.enabled)
      throw new ServiceUnavailableException(
        'اعلان‌های اپ هنوز روی سرور تنظیم نشده‌اند.',
      );
    const endpoint = `native:${createHash('sha256').update(input.token).digest('hex')}`;
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const existing = await this.db.pushSubscription.findUnique({
      where: { endpoint },
    });
    if (existing && existing.userId !== userId)
      throw new ConflictException(
        'ابتدا اعلان‌های حساب قبلی را در این اپ غیرفعال کن.',
      );
    const data = {
      userId,
      endpoint,
      platform: input.platform,
      fcmToken: input.token,
      p256dh: '',
      auth: '',
      sessionVersion: user.sessionVersion,
      language: input.language ?? 'fa',
    };
    await this.db.pushSubscription.upsert({
      where: { endpoint },
      create: data,
      update: data,
    });
    await this.ensureDefaultReminders(userId);
    return { ok: true, endpoint };
  }
  async remove(userId: string, endpoint: string) {
    await this.db.pushSubscription.deleteMany({ where: { userId, endpoint } });
    return { ok: true };
  }
  async send(
    subscription: {
      id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
      platform?: string;
      fcmToken?: string | null;
      language?: string;
    },
    title: string,
    url: string,
    tag: string,
    values: readonly (string | number)[] = [],
  ) {
    const language = subscription.language === 'en' ? 'en' : 'fa';
    await loadMessages();
    title = translateMessage(title, language, values);
    try {
      if (subscription.platform && subscription.platform !== 'WEB') {
        if (!subscription.fcmToken) return false;
        await this.native.send(subscription.fcmToken, title, url, tag);
        return true;
      }
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify({
          notification: {
            title,
            body: 'Poshtetgarm',
            icon: '/app/icons/icon-192.png',
            tag,
            dir: language === 'en' ? 'ltr' : 'rtl',
            lang: language,
            data: {
              // Focus at once (navigating first loses the click's focus permission);
              // the open app routes to `url` itself, a closed one opens at it.
              url,
              onActionClick: {
                default: { operation: 'focusLastFocusedOrOpen', url },
              },
            },
          },
        }),
        {
          TTL: 300,
          timeout: 10000,
          vapidDetails: {
            subject: this.config.getOrThrow<string>('VAPID_SUBJECT'),
            publicKey: this.config.getOrThrow<string>('VAPID_PUBLIC_KEY'),
            privateKey: this.config.getOrThrow<string>('VAPID_PRIVATE_KEY'),
          },
        },
      );
      return true;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      const code = (error as { code?: string }).code;
      if (
        status === 404 ||
        status === 410 ||
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      )
        await this.db.pushSubscription.deleteMany({
          where: { id: subscription.id },
        });
      // Never log subscription endpoints, keys, or provider response bodies.
      this.logger.warn(`Push failed (${status ?? 'network'})`);
      return false;
    }
  }
  async test(userId: string, endpoint: string) {
    const sub = await this.db.pushSubscription.findFirst({
      where: { userId, endpoint },
      include: { user: true },
    });
    if (!sub || sub.sessionVersion !== sub.user.sessionVersion)
      throw new ConflictException('اعلان‌های این دستگاه را دوباره فعال کن.');
    const sent = await this.send(
      sub,
      'اعلان آزمایشی Poshtetgarm',
      '/app/account',
      'test',
    );
    if (!sent)
      throw new ServiceUnavailableException(
        'ارسال اعلان موفق نبود. دوباره تلاش کن.',
      );
    return { ok: true };
  }
  async testDevices(userId: string) {
    const subscriptions = await this.db.pushSubscription.findMany({
      where: { userId },
      include: { user: { select: { sessionVersion: true } } },
    });
    let sent = 0;
    for (const sub of subscriptions) {
      if (sub.sessionVersion === sub.user.sessionVersion) {
        await this.test(userId, sub.endpoint);
        sent++;
      }
    }
    return { sent };
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      try {
        await this.sendFocusReminders(now);
      } catch {
        this.logger.error('Focus reminder sweep failed');
      }
      const subscriptions = await this.db.pushSubscription.findMany({
        include: { user: { select: { sessionVersion: true } } },
      });
      const users = [...new Set(subscriptions.map((s) => s.userId))];
      const today = isoDateIn(now, 'Asia/Tehran');
      try {
        await this.sendProgress(
          subscriptions.filter(
            (sub) => sub.sessionVersion === sub.user.sessionVersion,
          ),
          today,
          now,
        );
      } catch {
        this.logger.error('Progress notification sweep failed');
      }
      try {
        await this.sendDailyTasks(
          subscriptions.filter(
            (sub) => sub.sessionVersion === sub.user.sessionVersion,
          ),
          today,
          now,
        );
      } catch {
        this.logger.error('Daily tasks digest sweep failed');
      }
      // Language reminders must not depend on planner queries succeeding.
      try {
        const reviewSettings = await this.db.reviewReminderSetting.findMany({
          where: { userId: { in: users }, enabled: true },
        });
        for (const setting of reviewSettings) {
          for (const date of [addDays(today, -1), today]) {
            const due = zonedInstant(
              date,
              setting.time,
              'Asia/Tehran',
            )?.getTime();
            if (
              due === undefined ||
              due > now.getTime() ||
              // A daily review remains useful later the same Tehran day. A
              // restart or failed sweep must not silently cancel today's review.
              // Only yesterday's reminder retains the short midnight grace.
              (date !== today && due < now.getTime() - 300000)
            )
              continue;
            // Match the study queue: include new/due cards, but never suspended cards.
            const count = await this.db.englishCard.count({
              where: {
                userId: setting.userId,
                suspended: false,
                dueAt: { lte: now },
                deck: { userId: setting.userId },
              },
            });
            if (!count) continue;
            for (const sub of subscriptions.filter(
              (s) =>
                s.userId === setting.userId &&
                s.sessionVersion === s.user.sessionVersion,
            )) {
              // One successful reminder per device/day, even if the time is changed later.
              const key = `review:${date}`;
              const claimed = await this.db.pushDelivery.createMany({
                data: [{ subscriptionId: sub.id, key }],
                skipDuplicates: true,
              });
              if (!claimed.count) continue;
              const sent = await this.send(
                sub,
                `${count.toLocaleString('fa-IR')} کارت آمادهٔ مرور داری`,
                '/app/english',
                key,
              );
              if (!sent)
                await this.db.pushDelivery.deleteMany({
                  where: { subscriptionId: sub.id, key },
                });
            }
          }
        }
      } catch {
        this.logger.error('Language review reminder sweep failed');
      }
      for (const userId of users) {
        const tasks = await this.tasks.filter(
          userId,
          { from: addDays(today, -1), to: addDays(today, 7), status: 'open' },
          true,
        );
        for (const task of tasks) {
          if (!task.date || !task.time || task.kind !== 'TASK') continue;
          const at = zonedInstant(task.date, task.time, 'Asia/Tehran');
          if (!at) continue;
          const offsets = task.reminders.length
            ? task.reminders
                .map(reminderOffset)
                .filter((x): x is number => x !== null)
            : [];
          for (const offset of new Set(offsets)) {
            const due = at.getTime() + offset;
            if (due > now.getTime() || due < now.getTime() - 300000) continue;
            for (const sub of subscriptions.filter(
              (s) =>
                s.userId === userId &&
                s.sessionVersion === s.user.sessionVersion,
            )) {
              const key = `${task.id}:${due}`;
              const claimed = await this.db.pushDelivery.createMany({
                data: [{ subscriptionId: sub.id, key }],
                skipDuplicates: true,
              });
              if (!claimed.count) continue;
              const sent = await this.send(
                sub,
                task.title,
                `/app/planner?remind=${encodeURIComponent(`task:${task.id}`)}`,
                key,
              );
              if (!sent)
                await this.db.pushDelivery.deleteMany({
                  where: { subscriptionId: sub.id, key },
                });
            }
          }
        }
      }
      // Check the previous day too: the five-minute retry window can cross midnight.
      const previousDay = addDays(today, -1);
      const habits = await this.db.plannerHabit.findMany({
        where: {
          userId: { in: users },
          archived: false,
          NOT: { reminders: { isEmpty: true } },
        },
        include: {
          checkins: {
            where: {
              date: {
                gte: new Date(`${previousDay}T00:00:00Z`),
                lte: new Date(`${today}T00:00:00Z`),
              },
            },
          },
        },
      });
      for (const habit of habits) {
        for (const date of [previousDay, today]) {
          if (!habitDueOn(habit, date)) continue;
          if (
            habit.checkins.some(
              (c) =>
                c.date.toISOString().slice(0, 10) === date &&
                c.value >= habit.goal,
            )
          )
            continue;
          for (const time of new Set(habit.reminders)) {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) continue;
            const due = zonedInstant(date, time, 'Asia/Tehran')?.getTime();
            if (
              due === undefined ||
              due > now.getTime() ||
              due < now.getTime() - 300000
            )
              continue;
            for (const sub of subscriptions.filter(
              (s) =>
                s.userId === habit.userId &&
                s.sessionVersion === s.user.sessionVersion,
            )) {
              const key = `habit:${habit.id}:${due}`;
              const claimed = await this.db.pushDelivery.createMany({
                data: [{ subscriptionId: sub.id, key }],
                skipDuplicates: true,
              });
              if (!claimed.count) continue;
              const sent = await this.send(
                sub,
                `وقت ${habit.name} است`,
                `/app/planner/habits?remind=${encodeURIComponent(`habit:${habit.id}:${date}`)}`,
                key,
              );
              if (!sent)
                await this.db.pushDelivery.deleteMany({
                  where: { subscriptionId: sub.id, key },
                });
            }
          }
        }
      }
      await this.db.pushDelivery.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - 30 * 86400000) } },
      });
    } catch {
      this.logger.error('Push reminder sweep failed');
    } finally {
      this.running = false;
    }
  }
}
