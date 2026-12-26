import * as z from 'zod/mini';

export const pushEndpointSchema = z.string().check(
  z.maxLength(2048),
  z.refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        [
          'fcm.googleapis.com',
          'updates.push.services.mozilla.com',
          'web.push.apple.com',
        ].includes(url.hostname)
      );
    } catch {
      return false;
    }
  }, 'نشانی سرویس اعلان معتبر نیست.'),
);
export const pushSubscriptionSchema = z.object({
  language: z.optional(z.enum(['fa', 'en'])),
  endpoint: pushEndpointSchema,
  keys: z.object({
    p256dh: z.string().check(z.regex(/^[A-Za-z0-9_-]{87}=?$/)),
    auth: z.string().check(z.regex(/^[A-Za-z0-9_-]{22}={0,2}$/)),
  }),
});
export const nativePushSchema = z.object({
  language: z.optional(z.enum(['fa', 'en'])),
  platform: z.enum(['ANDROID', 'MACOS']),
  token: z
    .string()
    .check(z.minLength(20), z.maxLength(4096), z.regex(/^[A-Za-z0-9_:.-]+$/)),
});
export type NativePushInput = z.infer<typeof nativePushSchema>;
export const removePushSchema = z.object({
  endpoint: z.union([
    pushEndpointSchema,
    z.string().check(z.regex(/^native:[a-f0-9]{64}$/)),
  ]),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

/** Daily language reminder; times are Tehran wall-clock times. */
export const reviewReminderSchema = z.object({
  enabled: z.boolean(),
  time: z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
});
export type ReviewReminderSettings = z.infer<typeof reviewReminderSchema>;

export const comebackSettingsSchema = z.strictObject({ enabled: z.boolean() });
export type ComebackSettings = z.infer<typeof comebackSettingsSchema>;
export const comebackActivitySchema = z.strictObject({
  language: z.enum(['fa', 'en']),
});
export const localComebackClaimSchema = z.strictObject({ ticket: z.uuid() });

/** Mid-morning: the owner judged 08:30 too early (directive 154). */
export const DAILY_TASKS_DEFAULT_TIME = '10:00';
/** The daily-tasks fields are optional so an installed older client keeps saving its two switches. */
export const progressNotificationSchema = z.strictObject({
  firstWeek: z.boolean(),
  weekly: z.boolean(),
  dailyTasks: z.optional(z.boolean()),
  /** Informational account SMS when the account has a phone and no push device. */
  sms: z.optional(z.boolean()),
  dailyTasksTime: z.optional(
    z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
  ),
});
export type ProgressNotificationInput = z.infer<
  typeof progressNotificationSchema
>;
/** `dailyTasks`: a morning digest of today's open tasks at `dailyTasksTime` (Tehran). */
export type ProgressNotificationSettings = Required<ProgressNotificationInput>;

export interface WeeklyProgress {
  from: string;
  to: string;
  tasks: number;
  reviews: number;
  workouts: number;
  meals: number;
}

export const focusPushTimerSchema = z.strictObject({
  remainingMs: z
    .number()
    .check(z.int(), z.minimum(1), z.maximum(12 * 60 * 60_000)),
});
export interface FocusPushDeadline {
  id: string;
  dueAt: string;
}

/**
 * A reminder the Android app schedules on the device itself (no Google push service, which is blocked in Iran).
 * `at` is epoch milliseconds; `url` is an `/app/…` path opened on tap.
 */
export interface LocalReminder {
  id: string;
  at: number;
  title: string;
  url: string;
  /** The Android shell checks this with the API at delivery time. */
  comebackTicket?: string;
}
/** At most this many reminders, over the next `LOCAL_SCHEDULE_DAYS` days, are scheduled on a device. */
export const LOCAL_SCHEDULE_LIMIT = 60;
export const LOCAL_SCHEDULE_DAYS = 7;
export const localScheduleQuerySchema = z.object({
  language: z.optional(z.enum(['fa', 'en'])),
});
export type LocalScheduleQuery = z.infer<typeof localScheduleQuerySchema>;
