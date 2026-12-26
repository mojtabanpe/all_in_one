import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, PrismaService } from '@all-in-one/api/db';
import {
  addDays,
  isoDateIn,
  timeIn,
  zonedInstant,
  PLANNER_TIME_ZONE,
} from '@all-in-one/applets/planner/contracts';
import {
  GROWTH_QA_SOURCES,
  isReservedTestEmail,
  type LocalReminder,
} from '@all-in-one/shared/schemas';
import { loadMessages, translateMessage } from '@all-in-one/localization';
import { TelegramService } from '../telegram/telegram.service';
import { accountActionDays } from '../account-action-days';
import { lockAccountNotices } from '../account-notice-lock';
import { PushService } from './push.service';

const IDLE_DAYS = 3;
const SEND_FROM = '10:00';
const SEND_UNTIL = '20:00';
const BATCH_SIZE = 100;
const TITLE = 'چند روز است پشتت‌گرم را باز نکرده‌ای.';
type Language = 'fa' | 'en';
type Channel = 'push' | 'telegram';

const ownsData: Prisma.UserWhereInput = {
  OR: [
    { plannerTasks: { some: { seriesId: null } } },
    { englishCards: { some: {} } },
    { mealLogs: { some: {} } },
    { workoutLogs: { some: {} } },
  ],
};

const enabledAccount: Prisma.UserWhereInput = {
  AND: [
    {
      OR: [
        { progressNotification: null },
        { progressNotification: { comeback: true } },
      ],
    },
    {
      OR: [
        { signupSource: null },
        { signupSource: { notIn: [...GROWTH_QA_SOURCES] } },
      ],
    },
  ],
};

const accountFields = {
  email: true,
  sessionVersion: true,
  telegramLink: {
    select: {
      chatId: true,
      lastReviewReminderDay: true,
      lastSummaryNoticeDay: true,
    },
  },
} satisfies Prisma.UserSelect;

function inDeliveryWindow(now: Date) {
  const hour = timeIn(now);
  return hour >= SEND_FROM && hour < SEND_UNTIL;
}

function unclaimed(
  channel: Channel,
  spell: string,
): Prisma.ComebackActivityWhereInput {
  const field = channel === 'push' ? 'pushSpell' : 'telegramSpell';
  return { OR: [{ [field]: null }, { [field]: { lt: spell } }] };
}

@Injectable()
export class IdleComeback implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IdleComeback.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly push: PushService,
    private readonly telegram: TelegramService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 10 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async settings(userId: string) {
    const row = await this.db.progressNotificationSetting.findUnique({
      where: { userId },
      select: { comeback: true },
    });
    return { enabled: row?.comeback ?? true };
  }

  async updateSettings(userId: string, enabled: boolean) {
    await this.db.progressNotificationSetting.upsert({
      where: { userId },
      create: { userId, comeback: enabled },
      update: { comeback: enabled },
    });
    return { enabled };
  }

  /** The customer app reports foreground use. Anonymous visits and background jobs cannot renew a spell. */
  async recordActivity(userId: string, language: Language, now = new Date()) {
    const today = isoDateIn(now);
    const previous = await this.db.comebackActivity.findUnique({
      where: { userId },
      select: { lastDay: true, established: true, language: true },
    });
    if (previous?.lastDay === today && previous.language === language) return;
    const [history] = previous
      ? []
      : await this.db.$queryRaw<{ earlier: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM (${accountActionDays(userId)}) AS active WHERE d < ${today}::date
        ) AS earlier
      `;
    // A different day is enough to establish the account. The SQL update also covers overlapping requests.
    await this.db.$executeRaw`
      INSERT INTO "comeback_activity" ("userId", "lastDay", "established", "language", "localTicket")
      VALUES (${userId}::uuid, ${today}, ${history?.earlier ?? false}, ${language}, ${randomUUID()}::uuid)
      ON CONFLICT ("userId") DO UPDATE SET
        "established" = "comeback_activity"."established" OR EXCLUDED."established"
          OR "comeback_activity"."lastDay" <> EXCLUDED."lastDay",
        "localTicket" = CASE WHEN "comeback_activity"."lastDay" < EXCLUDED."lastDay"
          OR "comeback_activity"."localTicket" IS NULL
          THEN EXCLUDED."localTicket" ELSE "comeback_activity"."localTicket" END,
        "localSessionVersion" = CASE WHEN "comeback_activity"."lastDay" < EXCLUDED."lastDay"
          THEN NULL ELSE "comeback_activity"."localSessionVersion" END,
        "lastDay" = EXCLUDED."lastDay",
        "language" = EXCLUDED."language"
      WHERE "comeback_activity"."lastDay" <= EXCLUDED."lastDay"
    `;
  }

  private eligibleAccount(lastDay: string): Prisma.ComebackActivityWhereInput {
    return {
      lastDay,
      user: enabledAccount,
      OR: [{ established: true }, { user: ownsData }],
    };
  }

  /** Claims one account delivery per channel and spell. A return, opt-out or unlink defeats stale sweeps. */
  private async claim(
    userId: string,
    spell: string,
    channel: Channel,
    user: Prisma.UserWhereInput,
    today: string,
    ticket?: string,
  ) {
    return this.db.$transaction(async (tx) => {
      await lockAccountNotices(tx, userId);
      const telegramNotice = await tx.telegramLink.findFirst({
        where: {
          userId,
          OR: [
            { lastSummaryNoticeDay: today },
            { lastReviewReminderDay: today },
          ],
        },
        select: { userId: true },
      });
      if (telegramNotice) return false;
      const { count } = await tx.comebackActivity.updateMany({
        where: {
          userId,
          localTicket: ticket,
          AND: [
            this.eligibleAccount(spell),
            unclaimed(channel, spell),
            { user },
          ],
        },
        data: {
          ...(channel === 'push'
            ? { pushSpell: spell }
            : { telegramSpell: spell }),
          lastNoticeDay: today,
        },
      });
      return count > 0;
    });
  }

  private async alreadyContacted(userId: string, now: Date) {
    const since = zonedInstant(isoDateIn(now), '00:00', PLANNER_TIME_ZONE)!;
    const [push, sms] = await Promise.all([
      this.db.pushDelivery.findFirst({
        where: { subscription: { userId }, createdAt: { gte: since } },
        select: { key: true },
      }),
      this.db.smsNotice.findFirst({
        where: { userId, createdAt: { gte: since } },
        select: { kind: true },
      }),
    ]);
    return !!(push || sms);
  }

  async tick(now = new Date()) {
    const status = this.push.status();
    if (
      this.running ||
      !inDeliveryWindow(now) ||
      (!this.telegram.enabled && !status.enabled && !status.nativeEnabled)
    )
      return;
    this.running = true;
    try {
      await loadMessages();
      const today = isoDateIn(now);
      const cutoff = addDays(today, -IDLE_DAYS);
      const channels: Prisma.ComebackActivityWhereInput[] = [];
      if (this.telegram.enabled)
        channels.push({
          user: { telegramLink: { isNot: null } },
          OR: [
            { telegramSpell: null },
            { telegramSpell: { lt: this.db.comebackActivity.fields.lastDay } },
          ],
        });
      if (status.enabled || status.nativeEnabled)
        channels.push({
          user: { pushSubscriptions: { some: {} } },
          OR: [
            { pushSpell: null },
            { pushSpell: { lt: this.db.comebackActivity.fields.lastDay } },
          ],
        });
      let after: string | undefined;
      for (;;) {
        const accounts = await this.db.comebackActivity.findMany({
          where: {
            lastDay: { lte: cutoff },
            userId: after ? { gt: after } : undefined,
            user: enabledAccount,
            AND: [
              { OR: [{ established: true }, { user: ownsData }] },
              { OR: channels },
            ],
          },
          select: {
            userId: true,
            lastDay: true,
            language: true,
            telegramSpell: true,
            pushSpell: true,
            user: { select: accountFields },
          },
          orderBy: { userId: 'asc' },
          take: BATCH_SIZE,
        });
        for (const {
          userId,
          lastDay,
          language,
          telegramSpell,
          pushSpell,
          user,
        } of accounts) {
          if (isReservedTestEmail(user.email)) continue;
          try {
            const link = user.telegramLink;
            if (
              link?.lastReviewReminderDay === today ||
              link?.lastSummaryNoticeDay === today ||
              (await this.alreadyContacted(userId, now))
            )
              continue;
            const lang = language === 'en' ? 'en' : 'fa';
            if (
              this.telegram.enabled &&
              link &&
              telegramSpell !== lastDay &&
              (await this.telegram.membership(link.chatId)) === 'member' &&
              (await this.claim(
                userId,
                lastDay,
                'telegram',
                { telegramLink: { chatId: link.chatId } },
                today,
              ))
            ) {
              await this.telegram.sendComeback(
                link.chatId,
                translateMessage(TITLE, lang),
              );
            }
            const platforms = [
              ...(status.enabled ? ['WEB'] : []),
              ...(status.nativeEnabled ? ['ANDROID', 'MACOS'] : []),
            ];
            if (!platforms.length || pushSpell === lastDay) continue;
            const sub = await this.db.pushSubscription.findFirst({
              where: {
                userId,
                sessionVersion: user.sessionVersion,
                platform: { in: platforms },
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            });
            if (
              sub &&
              (await this.claim(
                userId,
                lastDay,
                'push',
                {
                  sessionVersion: user.sessionVersion,
                  pushSubscriptions: { some: { id: sub.id } },
                },
                today,
              ))
            ) {
              await this.push.send(
                { ...sub, language: lang },
                TITLE,
                '/app/',
                'idle-comeback',
              );
            }
          } catch {
            this.logger.warn(
              'An account comeback notice could not be prepared',
            );
          }
        }
        if (accounts.length < BATCH_SIZE) break;
        after = accounts.at(-1)?.userId;
      }
    } catch {
      this.logger.error('Comeback sweep failed');
    } finally {
      this.running = false;
    }
  }

  /** Android proposes an alarm, but must request permission to display it at delivery time. */
  async localReminder(
    userId: string,
    language: Language,
    now = new Date(),
  ): Promise<LocalReminder | null> {
    const today = isoDateIn(now);
    const activity = await this.db.comebackActivity.findFirst({
      where: {
        userId,
        AND: [this.eligibleAccount(today), unclaimed('push', today)],
      },
      select: {
        localTicket: true,
        localSessionVersion: true,
        user: { select: { email: true, sessionVersion: true } },
      },
    });
    if (!activity || isReservedTestEmail(activity.user.email)) return null;
    let ticket = activity.localTicket;
    const sessionVersion = activity.user.sessionVersion;
    if (!ticket || activity.localSessionVersion !== sessionVersion) {
      // A revoked session cannot reuse a ticket from a previous login.
      ticket = randomUUID();
      const { count } = await this.db.comebackActivity.updateMany({
        where: {
          userId,
          lastDay: today,
          localTicket: activity.localTicket,
          user: { sessionVersion },
        },
        data: { localTicket: ticket, localSessionVersion: sessionVersion },
      });
      if (!count) {
        // Another schedule request may have installed the ticket for this spell.
        const current = await this.db.comebackActivity.findFirst({
          where: {
            userId,
            localSessionVersion: sessionVersion,
            AND: [
              this.eligibleAccount(today),
              unclaimed('push', today),
              { user: { sessionVersion } },
            ],
          },
          select: { localTicket: true },
        });
        if (!current?.localTicket) return null;
        ticket = current.localTicket;
      }
    }
    const at = zonedInstant(
      addDays(today, IDLE_DAYS),
      SEND_FROM,
      PLANNER_TIME_ZONE,
    );
    if (!at) return null;
    await loadMessages();
    return {
      id: 'idle-comeback',
      at: at.getTime(),
      title: translateMessage(TITLE, language),
      url: '/app/',
      comebackTicket: ticket,
    };
  }

  async claimLocal(ticket: string, now = new Date()): Promise<boolean> {
    if (!inDeliveryWindow(now)) return false;
    const today = isoDateIn(now);
    const spell = addDays(today, -IDLE_DAYS);
    const activity = await this.db.comebackActivity.findFirst({
      where: {
        localTicket: ticket,
        AND: [this.eligibleAccount(spell), unclaimed('push', spell)],
      },
      select: {
        userId: true,
        localSessionVersion: true,
        user: { select: accountFields },
      },
    });
    if (
      !activity ||
      activity.localSessionVersion !== activity.user.sessionVersion ||
      isReservedTestEmail(activity.user.email) ||
      activity.user.telegramLink?.lastReviewReminderDay === today ||
      activity.user.telegramLink?.lastSummaryNoticeDay === today ||
      (await this.alreadyContacted(activity.userId, now))
    )
      return false;
    return this.claim(
      activity.userId,
      spell,
      'push',
      {
        sessionVersion: activity.user.sessionVersion,
        localReminderDevices: { some: {} },
      },
      today,
      ticket,
    );
  }
}
