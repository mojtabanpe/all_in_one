import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, PrismaService } from '@all-in-one/api/db';
import type {
  GrowthEventInput,
  GrowthCampaignFilter,
  GrowthCampaignReport,
  GrowthSummary,
  GrowthRetentionCohort,
  GrowthRetentionFilter,
  GrowthChurnMetrics,
  GrowthChurnReport,
  GrowthMonitoring,
  GrowthReportAuditEntry,
  GrowthClientVisitInput,
  GrowthClientReport,
  GrowthClient,
  GrowthAccountActivationFilter,
  GrowthAccountActivationReport,
  GrowthAccountActivationSource,
  GrowthReminderChannel,
  GrowthSmsNoticeReport,
  GrowthSmsNoticeRow,
  OnboardingGoal,
} from '@all-in-one/shared/schemas';
import {
  GROWTH_CHURN_DAYS,
  GROWTH_CLIENTS,
  GROWTH_QA_SOURCES,
  GROWTH_SIGNUP_SOURCES,
  GROWTH_SMS_DAYS,
  GROWTH_SMS_RETURN_HOURS,
  RESERVED_TEST_EMAIL_PATTERN,
} from '@all-in-one/shared/schemas';
import { LOCAL_DEVICE_ACTIVE_DAYS } from '../push/push.service';
import { SMS_NOTICE_WINDOW_DAYS } from '../push/sms-notices';

const WINDOW_DAYS = 30;
const dayAt = (date: Date) =>
  date.toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });

@Injectable()
export class GrowthService {
  constructor(private readonly prisma: PrismaService) {}

  async recordClient(input: GrowthClientVisitInput): Promise<void> {
    await this.prisma.growthClientDay.createMany({
      data: [{ ...input, day: dayAt(new Date()) }],
      skipDuplicates: true,
    });
  }

  async clients(now = new Date()): Promise<GrowthClientReport> {
    const from = dayAt(new Date(now.getTime() - 29 * 86_400_000));
    const to = dayAt(now);
    const rows = await this.prisma.$queryRaw<
      { client: GrowthClient; visitors: bigint }[]
    >`
      SELECT c.client, COUNT(DISTINCT c."visitorId") AS visitors
      FROM growth_client_days c
      WHERE c.day >= ${from} AND c.day <= ${to}
        AND NOT EXISTS (
          SELECT 1 FROM growth_events qa
          WHERE qa."visitorId" = c."visitorId" AND qa.day <= ${to}
            AND LOWER(qa.campaign->>'utm_source') IN ('qa', 'test', 'roadmap_check')
        )
      GROUP BY c.client
    `;
    return {
      from,
      to,
      rows: GROWTH_CLIENTS.map((client) => ({
        client,
        visitors: Number(
          rows.find((row) => row.client === client)?.visitors ?? 0,
        ),
      })),
    };
  }

  async recordMilestone(
    visitorId: string,
    name:
      'first_task_created' | 'first_review_completed' | 'first_health_logged',
    language: 'fa' | 'en',
  ) {
    await this.prisma.growthEvent.createMany({
      data: [
        {
          visitorId,
          name,
          language,
          day: dayAt(new Date()),
          milestoneKey: `${visitorId}:${name}`,
        },
      ],
      skipDuplicates: true,
    });
  }

  /** One content-free active-day marker, optionally with a first-action milestone. */
  async recordActivity(
    visitorId: string,
    language: 'fa' | 'en',
    milestone?:
      'first_task_created' | 'first_review_completed' | 'first_health_logged',
  ): Promise<void> {
    const base = { visitorId, language, day: dayAt(new Date()) };
    await this.prisma.growthEvent.createMany({
      data: [
        { ...base, name: 'active_day' },
        ...(milestone
          ? [
              {
                ...base,
                name: milestone,
                milestoneKey: `${visitorId}:${milestone}`,
              },
            ]
          : []),
      ],
      skipDuplicates: true,
    });
  }

  async record(input: GrowthEventInput): Promise<void> {
    const day = dayAt(new Date());
    await this.prisma.growthEvent.createMany({
      data: [
        {
          visitorId: input.visitorId,
          name: input.name,
          language: input.language,
          day,
          ...(input.campaign ? { campaign: input.campaign } : {}),
        },
      ],
      skipDuplicates: true,
    });
    // A second link the same day must still count: the visit row keeps only the first source.
    const campaign = input.campaign;
    const source = campaign?.utm_source ?? '';
    const medium = campaign?.utm_medium ?? '';
    const name = campaign?.utm_campaign ?? '';
    if (!source && !medium && !name) return;
    await this.prisma.growthCampaignTouch.createMany({
      data: [
        {
          visitorId: input.visitorId,
          day,
          source,
          medium,
          campaign: name,
        },
      ],
      skipDuplicates: true,
    });
  }

  async campaigns(
    filter: GrowthCampaignFilter = {},
  ): Promise<GrowthCampaignReport> {
    const now = new Date();
    const presetDays = Number(filter.days ?? WINDOW_DAYS);
    const oldest = dayAt(new Date(now.getTime() - 89 * 86_400_000));
    const today = dayAt(now);
    const since =
      filter.from ??
      dayAt(new Date(now.getTime() - (presetDays - 1) * 86_400_000));
    const until = filter.to ?? today;
    if (since < oldest || until > today) {
      throw new BadRequestException('بازهٔ کمپین باید در ۹۰ روز گذشته باشد.');
    }
    const windowDays = (Date.parse(until) - Date.parse(since)) / 86_400_000 + 1;
    const rows = await this.prisma.$queryRaw<
      {
        level: number;
        source: string | null;
        medium: string | null;
        campaign: string | null;
        landing: bigint;
        started: bigint;
        completed: bigint;
        active: bigint;
        first_review: bigint;
        eligible: bigint;
        retained: bigint;
      }[]
    >`
      WITH events AS (
        SELECT * FROM growth_events WHERE day >= ${since} AND day <= ${until}
      ), first_touch AS (
        SELECT DISTINCT ON ("visitorId") "visitorId",
          NULLIF(campaign->>'utm_source', '') AS source,
          NULLIF(campaign->>'utm_medium', '') AS medium,
          NULLIF(campaign->>'utm_campaign', '') AS campaign
        FROM events ORDER BY "visitorId", "createdAt", id
      ), selected AS (
        SELECT f.* FROM first_touch f
        -- A QA tag can predate the selected window even though later events are in it.
        WHERE NOT EXISTS (
          SELECT 1 FROM growth_events qa
          WHERE qa."visitorId" = f."visitorId" AND qa.day <= ${until}
            AND LOWER(qa.campaign->>'utm_source') IN ('qa', 'test', 'roadmap_check')
        )
          AND (${filter.source ?? null}::text IS NULL OR source = ${filter.source ?? null})
          AND (${filter.medium ?? null}::text IS NULL OR medium = ${filter.medium ?? null})
          AND (${filter.campaign ?? null}::text IS NULL OR campaign = ${filter.campaign ?? null})
      ), signups AS (
        SELECT e."visitorId", MIN(e.day::date) AS day
        FROM events e JOIN selected f USING ("visitorId")
        WHERE e.name = 'signup_completed'
        GROUP BY e."visitorId"
      ), mature AS (
        SELECT s."visitorId", COUNT(DISTINCT a.day) AS active_days
        FROM signups s LEFT JOIN events a ON a."visitorId" = s."visitorId"
          AND a.name = 'active_day'
          AND a.day BETWEEN s.day::text AND (s.day + 6)::text
        WHERE s.day + 6 <= LEAST(${until}::date, ${today}::date - 1)
        GROUP BY s."visitorId"
      )
      SELECT GROUPING(f.source, f.medium, f.campaign) AS level,
        f.source, f.medium, f.campaign,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'landing_view') AS landing,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_started') AS started,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_completed') AS completed,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name IN ('active_day', 'first_task_created', 'first_review_completed', 'first_health_logged')) AS active,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'first_review_completed') AS first_review,
        COUNT(DISTINCT m."visitorId") AS eligible,
        COUNT(DISTINCT m."visitorId") FILTER (WHERE m.active_days >= 3) AS retained
      FROM selected f JOIN events e ON e."visitorId" = f."visitorId"
      LEFT JOIN mature m ON m."visitorId" = f."visitorId"
      GROUP BY GROUPING SETS ((f.source, f.medium, f.campaign), ())
      ORDER BY level DESC, landing DESC, completed DESC,
        f.source NULLS LAST, f.medium NULLS LAST, f.campaign NULLS LAST LIMIT 21
    `;
    const metrics = (row?: (typeof rows)[number]) => ({
      landingVisitors: Number(row?.landing ?? 0),
      signupVisitors: Number(row?.started ?? 0),
      completedSignupVisitors: Number(row?.completed ?? 0),
      activeVisitors: Number(row?.active ?? 0),
      firstReviewVisitors: Number(row?.first_review ?? 0),
      eligibleSignupVisitors: Number(row?.eligible ?? 0),
      threeDaySignupVisitors: Number(row?.retained ?? 0),
    });
    const report: GrowthCampaignReport = {
      windowDays,
      from: since,
      to: until,
      totals: metrics(rows.find((row) => row.level === 7)),
      rows: rows
        .filter((row) => row.level === 0)
        .map((row) => ({
          source: row.source,
          medium: row.medium,
          campaign: row.campaign,
          ...metrics(row),
        })),
    };
    if (filter.source || filter.medium || filter.campaign) {
      report.linkOpens = await this.linkOpens(filter, since, until, today);
    }
    return report;
  }

  /**
   * Browsers that opened the filtered link, even when an earlier visit that window
   * already claimed first-touch. The open count is every such browser; later funnel
   * numbers are what those browsers did in the same window.
   */
  private async linkOpens(
    filter: GrowthCampaignFilter,
    since: string,
    until: string,
    today: string,
  ): Promise<GrowthCampaignReport['linkOpens']> {
    const rows = await this.prisma.$queryRaw<
      {
        level: number;
        source: string | null;
        medium: string | null;
        campaign: string | null;
        landing: bigint;
        started: bigint;
        completed: bigint;
        active: bigint;
        first_review: bigint;
        eligible: bigint;
        retained: bigint;
      }[]
    >`
      WITH tagged AS (
        SELECT DISTINCT "visitorId", source, medium, campaign FROM (
          SELECT "visitorId",
            NULLIF("source", '') AS source,
            NULLIF("medium", '') AS medium,
            NULLIF("campaign", '') AS campaign
          FROM growth_campaign_touches
          WHERE day >= ${since} AND day <= ${until}
            AND (${filter.source ?? null}::text IS NULL OR "source" = ${filter.source ?? null})
            AND (${filter.medium ?? null}::text IS NULL OR "medium" = ${filter.medium ?? null})
            AND (${filter.campaign ?? null}::text IS NULL OR "campaign" = ${filter.campaign ?? null})
          UNION ALL
          SELECT e."visitorId",
            NULLIF(e.campaign->>'utm_source', ''),
            NULLIF(e.campaign->>'utm_medium', ''),
            NULLIF(e.campaign->>'utm_campaign', '')
          FROM growth_events e
          WHERE e.day >= ${since} AND e.day <= ${until}
            AND e.campaign IS NOT NULL
            AND (${filter.source ?? null}::text IS NULL OR e.campaign->>'utm_source' = ${filter.source ?? null})
            AND (${filter.medium ?? null}::text IS NULL OR e.campaign->>'utm_medium' = ${filter.medium ?? null})
            AND (${filter.campaign ?? null}::text IS NULL OR e.campaign->>'utm_campaign' = ${filter.campaign ?? null})
        ) raw
      ), selected AS (
        SELECT t.* FROM tagged t
        WHERE NOT EXISTS (
          SELECT 1 FROM growth_events qa
          WHERE qa."visitorId" = t."visitorId" AND qa.day <= ${until}
            AND LOWER(qa.campaign->>'utm_source') IN ('qa', 'test', 'roadmap_check')
        )
      ), events AS (
        SELECT * FROM growth_events WHERE day >= ${since} AND day <= ${until}
      ), signups AS (
        SELECT e."visitorId", MIN(e.day::date) AS day
        FROM events e JOIN selected f USING ("visitorId")
        WHERE e.name = 'signup_completed'
        GROUP BY e."visitorId"
      ), mature AS (
        SELECT s."visitorId", COUNT(DISTINCT a.day) AS active_days
        FROM signups s LEFT JOIN events a ON a."visitorId" = s."visitorId"
          AND a.name = 'active_day'
          AND a.day BETWEEN s.day::text AND (s.day + 6)::text
        WHERE s.day + 6 <= LEAST(${until}::date, ${today}::date - 1)
        GROUP BY s."visitorId"
      )
      SELECT GROUPING(f.source, f.medium, f.campaign) AS level,
        f.source, f.medium, f.campaign,
        COUNT(DISTINCT f."visitorId") AS landing,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_started') AS started,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_completed') AS completed,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name IN ('active_day', 'first_task_created', 'first_review_completed', 'first_health_logged')) AS active,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'first_review_completed') AS first_review,
        COUNT(DISTINCT m."visitorId") AS eligible,
        COUNT(DISTINCT m."visitorId") FILTER (WHERE m.active_days >= 3) AS retained
      FROM selected f LEFT JOIN events e ON e."visitorId" = f."visitorId"
      LEFT JOIN mature m ON m."visitorId" = f."visitorId"
      GROUP BY GROUPING SETS ((f.source, f.medium, f.campaign), ())
      ORDER BY level DESC, landing DESC, completed DESC,
        f.source NULLS LAST, f.medium NULLS LAST, f.campaign NULLS LAST LIMIT 21
    `;
    const metrics = (row?: (typeof rows)[number]) => ({
      landingVisitors: Number(row?.landing ?? 0),
      signupVisitors: Number(row?.started ?? 0),
      completedSignupVisitors: Number(row?.completed ?? 0),
      activeVisitors: Number(row?.active ?? 0),
      firstReviewVisitors: Number(row?.first_review ?? 0),
      eligibleSignupVisitors: Number(row?.eligible ?? 0),
      threeDaySignupVisitors: Number(row?.retained ?? 0),
    });
    return {
      totals: metrics(rows.find((row) => row.level === 7)),
      rows: rows
        .filter((row) => row.level === 0)
        .map((row) => ({
          source: row.source,
          medium: row.medium,
          campaign: row.campaign,
          ...metrics(row),
        })),
    };
  }

  async retentionCohorts(
    filter: GrowthRetentionFilter = {},
    now = new Date(),
  ): Promise<GrowthRetentionCohort[]> {
    const today = dayAt(now);
    const since = dayAt(new Date(now.getTime() - 89 * 86_400_000));
    const rows = await this.prisma.$queryRaw<
      {
        week: string;
        day: number;
        signups: bigint;
        eligible: bigint;
        returned: bigint;
      }[]
    >`
      WITH signups AS (
        SELECT e."visitorId", MIN(e.day::date) AS day
        FROM growth_events e
        WHERE e.name = 'signup_completed' AND e.day BETWEEN ${since} AND ${today}
          AND NOT EXISTS (
            SELECT 1 FROM growth_events qa WHERE qa."visitorId" = e."visitorId"
              AND LOWER(qa.campaign->>'utm_source') IN ('qa', 'test', 'roadmap_check')
          )
        GROUP BY e."visitorId"
      ), cohorts AS (
        SELECT s.*, s.day - ((EXTRACT(DOW FROM s.day)::int + 1) % 7) AS week
        FROM signups s
        WHERE (${filter.source ?? null}::text IS NULL AND ${filter.medium ?? null}::text IS NULL)
          OR EXISTS (
            SELECT 1 FROM (
              SELECT e.campaign FROM growth_events e
              WHERE e."visitorId" = s."visitorId" AND e.day <= ${today}
              ORDER BY e."createdAt", e.id LIMIT 1
            ) first_touch
            WHERE (${filter.source ?? null}::text IS NULL
                OR COALESCE(NULLIF(campaign->>'utm_source', ''), 'direct') = ${filter.source ?? null})
              AND (${filter.medium ?? null}::text IS NULL
                OR COALESCE(NULLIF(campaign->>'utm_medium', ''), 'unknown') = ${filter.medium ?? null})
          )
      )
      SELECT c.week::text, d.day, COUNT(*) AS signups,
        COUNT(*) FILTER (WHERE c.day + d.day < ${today}::date) AS eligible,
        COUNT(a."visitorId") FILTER (WHERE c.day + d.day < ${today}::date) AS returned
      FROM cohorts c CROSS JOIN (VALUES (1), (7), (30)) AS d(day)
      LEFT JOIN growth_events a ON a."visitorId" = c."visitorId"
        AND a.name = 'active_day' AND a.day = (c.day + d.day)::text
      GROUP BY c.week, d.day ORDER BY c.week DESC, d.day
    `;
    const cohorts = new Map<string, GrowthRetentionCohort>();
    for (const row of rows) {
      const cohort = cohorts.get(row.week) ?? {
        week: row.week,
        signups: Number(row.signups),
        days: [],
      };
      cohort.days.push({
        day: row.day,
        eligible: Number(row.eligible),
        returned: Number(row.returned),
      });
      cohorts.set(row.week, cohort);
    }
    return [...cohorts.values()];
  }

  /**
   * Churn by acquisition channel: browsers that signed up in the retained 90 days, grouped by their first
   * observed source/medium (QA traffic excluded). A browser is judged once it signed up at least
   * GROWTH_CHURN_DAYS days ago: churned when it had no active day in the last GROWTH_CHURN_DAYS days (today
   * included), never active when it had none at all after signing up. Browsers, not people or accounts.
   */
  /**
   * Informational SMS (sms_notices) in the last GROWTH_SMS_DAYS days, by kind. A row is kept only when Faraz
   * accepted the send (a refusal removes it for a retry). Delivery counts come from Faraz's send_request receipt
   * poll for tracked rows (those with providerMessageId); older rows without a send id are counted separately as
   * untracked. "Returned" is the account recording a planner task, meal, workout or English review within
   * GROWTH_SMS_RETURN_HOURS after the SMS. Test accounts are left out. Counts only: no number, name or account
   * id leaves the query.
   */
  async smsNotices(now = new Date()): Promise<GrowthSmsNoticeReport> {
    const since = new Date(now.getTime() - GROWTH_SMS_DAYS * 86_400_000);
    const matureBefore = new Date(
      now.getTime() - GROWTH_SMS_RETURN_HOURS * 3_600_000,
    );
    const hours = GROWTH_SMS_RETURN_HOURS;
    const rows = await this.prisma.$queryRaw<
      {
        kind: string | null;
        sent: bigint;
        delivered: bigint;
        failed: bigint;
        pending: bigint;
        untracked: bigint;
        mature: bigint;
        returned: bigint;
        last: Date | null;
      }[]
    >`
      WITH notices AS (
        SELECT n."userId", n.kind, n."createdAt" AS at,
          n."providerMessageId" AS provider_id,
          n."deliveryStatus" AS delivery_status,
          n."createdAt" + make_interval(hours => ${hours}::int) AS until_at
        FROM sms_notices n JOIN users u ON u.id = n."userId"
        WHERE n."createdAt" >= ${since} AND n."createdAt" <= ${now}
          AND u.role = 'CUSTOMER'
          AND LOWER(COALESCE(u."signupSource", '')) <> ALL(${[...GROWTH_QA_SOURCES]}::text[])
          AND COALESCE(u.email, '') !~* ${RESERVED_TEST_EMAIL_PATTERN}
      ), judged AS (
        SELECT n.kind, n.at, n.provider_id, n.delivery_status,
          n.at <= ${matureBefore} AS mature,
          (EXISTS (SELECT 1 FROM planner_tasks t WHERE t."userId" = n."userId"
              AND t."seriesId" IS NULL AND t."createdAt" >= n.at AND t."createdAt" < n.until_at)
            OR EXISTS (SELECT 1 FROM meal_logs m WHERE m."userId" = n."userId"
              AND m."createdAt" >= n.at AND m."createdAt" < n.until_at)
            OR EXISTS (SELECT 1 FROM workout_logs w WHERE w."userId" = n."userId"
              AND w."createdAt" >= n.at AND w."createdAt" < n.until_at)
            OR EXISTS (SELECT 1 FROM english_review_days r WHERE r."userId" = n."userId"
              AND ((r."firstReviewAt" >= n.at AND r."firstReviewAt" < n.until_at)
                OR (r."lastReviewAt" >= n.at AND r."lastReviewAt" < n.until_at)))) AS acted
        FROM notices n
      )
      SELECT kind, COUNT(*) AS sent,
        COUNT(*) FILTER (WHERE provider_id IS NOT NULL AND delivery_status = 'DELIVERED') AS delivered,
        COUNT(*) FILTER (WHERE provider_id IS NOT NULL AND delivery_status = 'FAILED') AS failed,
        COUNT(*) FILTER (WHERE provider_id IS NOT NULL AND COALESCE(delivery_status, '') NOT IN ('DELIVERED', 'FAILED')) AS pending,
        COUNT(*) FILTER (WHERE provider_id IS NULL) AS untracked,
        COUNT(*) FILTER (WHERE mature) AS mature,
        COUNT(*) FILTER (WHERE mature AND acted) AS returned,
        MAX(at) AS last
      FROM judged GROUP BY GROUPING SETS ((kind), ())
      ORDER BY kind NULLS LAST
    `;
    const reach = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM users u
      WHERE u.role = 'CUSTOMER' AND u.phone IS NOT NULL AND u."phoneVerifiedAt" IS NOT NULL
        AND u."createdAt" >= ${new Date(now.getTime() - SMS_NOTICE_WINDOW_DAYS * 86_400_000)}
        AND NOT EXISTS (SELECT 1 FROM push_subscriptions p WHERE p."userId" = u.id)
        AND NOT EXISTS (SELECT 1 FROM local_reminder_devices d WHERE d."userId" = u.id
          AND d."lastAt" >= ${new Date(now.getTime() - LOCAL_DEVICE_ACTIVE_DAYS * 86_400_000)})
        AND NOT EXISTS (SELECT 1 FROM progress_notification_settings s
          WHERE s."userId" = u.id AND NOT s.sms)
        AND LOWER(COALESCE(u."signupSource", '')) <> ALL(${[...GROWTH_QA_SOURCES]}::text[])
        AND COALESCE(u.email, '') !~* ${RESERVED_TEST_EMAIL_PATTERN}
    `;
    const row = (
      r?: (typeof rows)[number],
    ): Omit<GrowthSmsNoticeRow, 'kind'> => ({
      sent: Number(r?.sent ?? 0),
      delivered: Number(r?.delivered ?? 0),
      failed: Number(r?.failed ?? 0),
      pending: Number(r?.pending ?? 0),
      untracked: Number(r?.untracked ?? 0),
      mature: Number(r?.mature ?? 0),
      returned: Number(r?.returned ?? 0),
      lastSentAt: r?.last ? r.last.toISOString() : null,
    });
    return {
      days: GROWTH_SMS_DAYS,
      returnHours: GROWTH_SMS_RETURN_HOURS,
      rows: rows
        .filter((r) => r.kind !== null)
        .map((r) => ({ kind: r.kind as string, ...row(r) })),
      totals: row(rows.find((r) => r.kind === null)),
      reachableNow: Number(reach[0]?.n ?? 0),
    };
  }

  async churn(now = new Date()): Promise<GrowthChurnReport> {
    const today = dayAt(now);
    const since = dayAt(new Date(now.getTime() - 89 * 86_400_000));
    const rows = await this.prisma.$queryRaw<
      {
        level: number;
        source: string | null;
        medium: string | null;
        signups: bigint;
        mature: bigint;
        churned: bigint;
        never: bigint;
      }[]
    >`
      WITH first_touch AS (
        SELECT DISTINCT ON ("visitorId") "visitorId",
          COALESCE(NULLIF(campaign->>'utm_source', ''), 'direct') AS source,
          COALESCE(NULLIF(campaign->>'utm_medium', ''), 'unknown') AS medium
        FROM growth_events WHERE day <= ${today}
        ORDER BY "visitorId", "createdAt", id
      ), signups AS (
        SELECT e."visitorId", MIN(e.day::date) AS day
        FROM growth_events e
        WHERE e.name = 'signup_completed' AND e.day BETWEEN ${since} AND ${today}
          AND NOT EXISTS (
            SELECT 1 FROM growth_events qa WHERE qa."visitorId" = e."visitorId"
              AND LOWER(qa.campaign->>'utm_source') IN ('qa', 'test', 'roadmap_check')
          )
        GROUP BY e."visitorId"
      ), judged AS (
        SELECT f.source, f.medium,
          s.day <= ${today}::date - ${GROWTH_CHURN_DAYS}::int AS mature,
          EXISTS (
            SELECT 1 FROM growth_events a WHERE a."visitorId" = s."visitorId"
              AND a.name = 'active_day' AND a.day::date >= s.day AND a.day <= ${today}
          ) AS ever,
          EXISTS (
            SELECT 1 FROM growth_events a WHERE a."visitorId" = s."visitorId"
              AND a.name = 'active_day' AND a.day <= ${today}
              AND a.day::date > ${today}::date - ${GROWTH_CHURN_DAYS}::int
          ) AS recent
        FROM signups s JOIN first_touch f ON f."visitorId" = s."visitorId"
      )
      SELECT GROUPING(source, medium) AS level, source, medium,
        COUNT(*) AS signups,
        COUNT(*) FILTER (WHERE mature) AS mature,
        COUNT(*) FILTER (WHERE mature AND NOT recent) AS churned,
        COUNT(*) FILTER (WHERE mature AND NOT ever) AS never
      FROM judged
      GROUP BY GROUPING SETS ((source, medium), ())
      ORDER BY level DESC, signups DESC, source, medium LIMIT 21
    `;
    const metrics = (row?: (typeof rows)[number]): GrowthChurnMetrics => ({
      signups: Number(row?.signups ?? 0),
      mature: Number(row?.mature ?? 0),
      churned: Number(row?.churned ?? 0),
      neverActive: Number(row?.never ?? 0),
    });
    return {
      inactiveDays: GROWTH_CHURN_DAYS,
      from: since,
      to: today,
      totals: metrics(rows.find((row) => row.level === 3)),
      rows: rows
        .filter((row) => row.level === 0)
        .map((row) => ({
          source: row.source ?? 'direct',
          medium: row.medium ?? 'unknown',
          ...metrics(row),
        })),
    };
  }

  /**
   * Account-level first action and D1/D7 return for customer accounts that signed up on Tehran days
   * `from`..`to`. Only aggregate counts leave the database query; no account ID, email or time does.
   * Definitions (docs/roadmaps/aio-activation-v1.fa.md, «گزارش فعال‌سازی حساب‌ها»):
   * - action: a planner task the account created (not a recurring-occurrence copy), an English review,
   *   a meal log or a workout log, at its server time, from the signup time to the end of Tehran day 7.
   *   A review row counts by its first and latest review times; a row without times counts for nothing
   *   and is reported in `coverage.untimedReviewAccounts`.
   * - day N: the Tehran calendar day N days after the signup day; a metric's denominator holds only
   *   accounts whose day N ended before today, so today and future days never count.
   * - test accounts (non-customer role, QA source, reserved email domain) are left out.
   */
  async accountActivation(
    filter: GrowthAccountActivationFilter,
    now = new Date(),
  ): Promise<GrowthAccountActivationReport> {
    const today = dayAt(now);
    const oldest = dayAt(new Date(now.getTime() - 89 * 86_400_000));
    if (filter.from < oldest || filter.to > today || filter.from > filter.to)
      throw new BadRequestException('بازهٔ گزارش باید در ۹۰ روز گذشته باشد.');
    const rows = await this.prisma.$queryRaw<ActivationRow[]>(
      accountActivationQuery(filter, today),
    );
    const count = (value: bigint | undefined) => Number(value ?? 0);
    const metric = (eligible?: bigint, successful?: bigint) => ({
      eligible: count(eligible),
      successful: count(successful),
      percent: count(eligible)
        ? Math.round((count(successful) / count(eligible)) * 1000) / 10
        : null,
    });
    const metrics = (row?: ActivationRow) => ({
      firstAction: metric(row?.e0, row?.s0),
      d1: metric(row?.e1, row?.s1),
      d7: metric(row?.e7, row?.s7),
      medianFirstActionMinutes:
        row?.median == null ? null : Math.round(row.median * 10) / 10,
    });
    // All keys come from bounded lists (at most 13 groups with null), so no group is ever dropped.
    // Largest groups first; on a tie the recorded value before null, then by name.
    const groups = (
      level: number,
      key: 'source' | 'platform' | 'goal' | 'reminder_channel',
    ) =>
      rows
        .filter((row) => row.level === level)
        .sort(
          (a, b) =>
            count(b.accounts) - count(a.accounts) ||
            Number(a[key] === null) - Number(b[key] === null) ||
            String(a[key]).localeCompare(String(b[key])),
        );
    const overall = rows.find((row) => row.level === 15);
    return {
      from: filter.from,
      to: filter.to,
      overall: metrics(overall),
      coverage: {
        accounts: count(overall?.accounts),
        excludedTestAccounts: count(overall?.excluded),
        untimedReviewAccounts: count(overall?.untimed),
        phoneOnlyAccounts: count(overall?.phone_only),
      },
      bySource: groups(7, 'source').map((row) => ({
        source: row.source as GrowthAccountActivationSource | null,
        metrics: metrics(row),
      })),
      bySignupPlatform: groups(11, 'platform').map((row) => ({
        signupPlatform: row.platform as GrowthClient | 'other' | null,
        metrics: metrics(row),
      })),
      byGoal: groups(13, 'goal').map((row) => ({
        goal: row.goal as OnboardingGoal | null,
        metrics: metrics(row),
      })),
      byReminderChannel: groups(14, 'reminder_channel').map((row) => ({
        channel: row.reminder_channel as GrowthReminderChannel,
        metrics: metrics(row),
      })),
    };
  }

  async auditReport(
    actorId: string,
    report: GrowthReportAuditEntry['report'],
    action: GrowthReportAuditEntry['action'],
  ): Promise<void> {
    await this.prisma.growthReportAudit.create({
      data: { actorId, report, action },
    });
  }

  async monitoring(now = new Date()): Promise<GrowthMonitoring> {
    const daysAgo = (days: number) =>
      dayAt(new Date(now.getTime() - days * 86_400_000));
    const windows = [
      { from: daysAgo(7), to: daysAgo(1) },
      { from: daysAgo(14), to: daysAgo(8) },
    ];
    const [counts, audit] = await Promise.all([
      this.prisma.$queryRaw<
        { position: number; signups: bigint; activations: bigint }[]
      >`
        WITH weeks AS (
          SELECT * FROM (VALUES
            (0, ${windows[0].from}::text, ${windows[0].to}::text),
            (1, ${windows[1].from}::text, ${windows[1].to}::text)
          ) AS bounds(position, start_day, end_day)
        ), events AS (
          SELECT e.day, e.name, e."visitorId"
          FROM growth_events e
          WHERE e.day BETWEEN ${windows[1].from} AND ${windows[0].to}
            AND e.name IN ('signup_completed', 'first_task_created', 'first_review_completed', 'first_health_logged')
            AND NOT EXISTS (
              SELECT 1 FROM growth_events qa
              WHERE qa."visitorId" = e."visitorId" AND qa.day <= ${daysAgo(1)}
                AND LOWER(qa.campaign->>'utm_source') IN ('qa', 'test', 'roadmap_check')
            )
        )
        SELECT w.position,
          COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_completed') AS signups,
          COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name IN ('first_task_created', 'first_review_completed', 'first_health_logged')) AS activations
        FROM weeks w LEFT JOIN events e ON e.day BETWEEN w.start_day AND w.end_day
        GROUP BY w.position ORDER BY w.position
      `,
      this.prisma.growthReportAudit.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      }),
    ]);
    return {
      weeks: windows.map((window, position) => ({
        ...window,
        signups: Number(counts[position]?.signups ?? 0),
        activations: Number(counts[position]?.activations ?? 0),
      })),
      audit: audit.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async summary(now = new Date()): Promise<GrowthSummary> {
    const since = dayAt(
      new Date(now.getTime() - (WINDOW_DAYS - 1) * 86_400_000),
    );
    const until = dayAt(now);
    const firstWeekCutoff = new Date(
      now.getTime() - 7 * 86_400_000,
    ).toISOString();
    // Aggregate in the database; no visitor identifiers leave this service.
    const rows = await this.prisma.$queryRaw<
      { name: string; visitors: bigint }[]
    >`
      SELECT name, COUNT(DISTINCT "visitorId") AS visitors
      FROM growth_events WHERE day >= ${since} AND day <= ${until}
      GROUP BY name
    `;
    const count = (name: string) =>
      Number(rows.find((row) => row.name === name)?.visitors ?? 0);
    const channelRows = await this.prisma.$queryRaw<
      {
        source: string;
        medium: string;
        landing: bigint;
        started: bigint;
        completed: bigint;
        activated: bigint;
      }[]
    >`
      WITH events AS (
        SELECT * FROM growth_events WHERE day >= ${since} AND day <= ${until}
      ), first_touch AS (
        SELECT DISTINCT ON ("visitorId") "visitorId",
          COALESCE(NULLIF(campaign->>'utm_source', ''), 'direct') AS source,
          COALESCE(NULLIF(campaign->>'utm_medium', ''), 'unknown') AS medium
        FROM events ORDER BY "visitorId", "createdAt", id
      )
      SELECT f.source, f.medium,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'landing_view') AS landing,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_started') AS started,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name = 'signup_completed') AS completed,
        COUNT(DISTINCT e."visitorId") FILTER (WHERE e.name IN ('first_task_created', 'first_review_completed', 'first_health_logged')) AS activated
      FROM events e JOIN first_touch f ON f."visitorId" = e."visitorId"
      GROUP BY f.source, f.medium ORDER BY landing DESC, completed DESC, f.source, f.medium LIMIT 20
    `;
    const [activity] = await this.prisma.$queryRaw<
      {
        daily: bigint;
        weekly: bigint;
        monthly: bigint;
        eligible: bigint;
        retained: bigint;
      }[]
    >`
      WITH active AS (
        SELECT "visitorId", day::date AS day FROM growth_events
        WHERE name = 'active_day' AND day >= ${since} AND day <= ${until}
      ), signups AS (
        SELECT "visitorId", MIN(day::date) AS day FROM growth_events
        WHERE name = 'signup_completed' AND day >= ${since} AND day <= ${until}
        GROUP BY "visitorId"
      ), mature AS (
        SELECT s."visitorId", COUNT(DISTINCT a.day) AS days
        FROM signups s LEFT JOIN active a ON a."visitorId" = s."visitorId"
          AND a.day >= s.day AND a.day < s.day + 7
        WHERE s.day <= ${until}::date - 7
        GROUP BY s."visitorId"
      )
      SELECT
        (SELECT COUNT(DISTINCT "visitorId") FROM active WHERE day = ${until}::date) AS daily,
        (SELECT COUNT(DISTINCT "visitorId") FROM active WHERE day >= ${until}::date - 6) AS weekly,
        (SELECT COUNT(DISTINCT "visitorId") FROM active) AS monthly,
        (SELECT COUNT(*) FROM mature) AS eligible,
        (SELECT COUNT(*) FROM mature WHERE days >= 3) AS retained
    `;
    // Each offset uses 30 fully observed return days, ending yesterday.
    // Earliest retained signup per browser prevents a second account from resetting the cohort.
    const retention = await this.prisma.$queryRaw<
      {
        day: number;
        eligible: bigint;
        returned: bigint;
      }[]
    >`
      WITH signups AS (
        SELECT "visitorId", MIN(day::date) AS day FROM growth_events
        WHERE name = 'signup_completed' AND day <= ${until}
        GROUP BY "visitorId"
      ), offsets AS (SELECT * FROM (VALUES (1), (7), (30)) AS d(day))
      SELECT d.day,
        COUNT(s."visitorId") AS eligible,
        COUNT(a."visitorId") AS returned
      FROM offsets d LEFT JOIN signups s
        ON s.day >= ${until}::date - d.day - 30
        AND s.day < ${until}::date - d.day
      LEFT JOIN growth_events a ON a."visitorId" = s."visitorId"
        AND a.name = 'active_day' AND a.day = (s.day + d.day)::text
      GROUP BY d.day ORDER BY d.day
    `;
    // Account totals stay aggregated and separate from pseudonymous browser events.
    const onboarding = await this.prisma.$queryRaw<
      {
        bucket: string | null;
        first_goal: string | null;
        accounts: bigint;
        completed: bigint;
        eligible: bigint;
        completed_in_week: bigint;
      }[]
    >`
      WITH cohort AS (
        SELECT CASE
          WHEN "onboardingSkipped" THEN 'skipped'
          WHEN "onboardingGoal" IN ('planner', 'english', 'health') THEN "onboardingGoal"
          ELSE 'unselected' END AS bucket,
          history.goal AS first_goal,
          "createdAt", "onboardingCompletedAt"
        FROM users
        LEFT JOIN LATERAL (
          SELECT goal FROM onboarding_goal_changes
          WHERE "userId" = users.id AND goal IN ('planner', 'english', 'health')
          ORDER BY id LIMIT 1
        ) history ON TRUE
        WHERE role = 'CUSTOMER'
          AND "createdAt" >= ((${since}::date::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC')
          AND "createdAt" < (((${until}::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC')
      )
      SELECT bucket, first_goal,
        COUNT(*) AS accounts,
        COUNT(*) FILTER (WHERE "onboardingCompletedAt" IS NOT NULL
          AND bucket IN ('planner', 'english', 'health')) AS completed,
        COUNT(*) FILTER (
          WHERE "createdAt" <= (${firstWeekCutoff}::timestamptz AT TIME ZONE 'UTC')
        ) AS eligible,
        COUNT(*) FILTER (
          WHERE "createdAt" <= (${firstWeekCutoff}::timestamptz AT TIME ZONE 'UTC')
            AND "onboardingCompletedAt" BETWEEN "createdAt" AND "createdAt" + INTERVAL '168 hours'
        ) AS completed_in_week
      FROM cohort
      GROUP BY GROUPING SETS ((bucket), (first_goal))
    `;
    // New customer accounts by the app or browser they signed up in (directive 165).
    const clientRows = await this.prisma.$queryRaw<
      { value: string | null; accounts: bigint }[]
    >`
      SELECT "signupClient" AS value, COUNT(*) AS accounts FROM users
      WHERE role = 'CUSTOMER'
        AND "createdAt" >= ((${since}::date::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC')
        AND "createdAt" < (((${until}::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC')
      GROUP BY 1 ORDER BY 2 DESC
    `;
    // Android apps with reminders on, by build: each schedule fetch is recorded (directive 180).
    const deviceRows = await this.prisma.$queryRaw<
      { client: string; accounts: bigint; active: bigint }[]
    >`
      SELECT d.client, COUNT(*) AS accounts,
        COUNT(*) FILTER (WHERE d."lastAt" >= now() - INTERVAL '7 days') AS active
      FROM local_reminder_devices d JOIN users u ON u.id = d."userId"
      WHERE u.role = 'CUSTOMER'
      GROUP BY 1 ORDER BY 2 DESC
    `;
    const bucketCount = (bucket: string) =>
      Number(onboarding.find((row) => row.bucket === bucket)?.accounts ?? 0);
    return {
      onboarding: {
        accounts: onboarding.reduce(
          (sum, row) => sum + (row.bucket ? Number(row.accounts) : 0),
          0,
        ),
        skippedAccounts: bucketCount('skipped'),
        unselectedAccounts: bucketCount('unselected'),
        goals: (['planner', 'english', 'health'] as const).map((goal) => {
          const row = onboarding.find((row) => row.bucket === goal);
          return {
            goal,
            selectedAccounts: Number(row?.accounts ?? 0),
            firstGoalAccounts: Number(
              onboarding.find((entry) => entry.first_goal === goal)?.accounts ??
                0,
            ),
            completedAccounts: Number(row?.completed ?? 0),
            firstWeekEligibleAccounts: Number(row?.eligible ?? 0),
            firstWeekCompletedAccounts: Number(row?.completed_in_week ?? 0),
          };
        }),
      },
      retention: retention.map((row) => ({
        day: row.day,
        eligibleVisitors: Number(row.eligible),
        returnedVisitors: Number(row.returned),
      })),
      activity: {
        dailyVisitors: Number(activity.daily),
        weeklyVisitors: Number(activity.weekly),
        monthlyVisitors: Number(activity.monthly),
        eligibleSignupVisitors: Number(activity.eligible),
        threeDaySignupVisitors: Number(activity.retained),
      },
      windowDays: WINDOW_DAYS,
      landingVisitors: count('landing_view'),
      signupVisitors: count('signup_started'),
      completedSignupVisitors: count('signup_completed'),
      firstTaskVisitors: count('first_task_created'),
      firstReviewVisitors: count('first_review_completed'),
      pwaPromptVisitors: count('pwa_install_prompt'),
      pwaInstalledVisitors: count('pwa_installed'),
      paywallVisitors: count('paywall_viewed'),
      welcome: {
        viewedVisitors: count('welcome_viewed'),
        skippedVisitors: count('welcome_skipped'),
        notifyPromptVisitors: count('notify_prompt_viewed'),
        notifyUnsupportedVisitors: count('notify_unsupported'),
        notifyEnabledVisitors: count('notify_enabled'),
        notifyFailedVisitors: count('notify_failed'),
        notifyDeclinedVisitors: count('notify_declined'),
      },
      signupClients: clientRows.map((row) => ({
        client: row.value,
        accounts: Number(row.accounts),
      })),
      reminderDevices: deviceRows.map((row) => ({
        client: row.client,
        accounts: Number(row.accounts),
        activeAccounts: Number(row.active),
      })),
      localReminderClicks: count('local_reminder_clicked'),
      channels: channelRows.map((row) => ({
        source: row.source,
        medium: row.medium,
        landingVisitors: Number(row.landing),
        signupVisitors: Number(row.started),
        completedSignupVisitors: Number(row.completed),
        activatedVisitors: Number(row.activated),
      })),
    };
  }
}

interface ActivationRow {
  level: number;
  source: string | null;
  platform: string | null;
  goal: string | null;
  reminder_channel: string | null;
  accounts: bigint;
  excluded: bigint;
  untimed: bigint;
  phone_only: bigint;
  e0: bigint;
  s0: bigint;
  e1: bigint;
  s1: bigint;
  e7: bigint;
  s7: bigint;
  median: number | null;
}

const REPORTED_SOURCES: string[] = GROWTH_SIGNUP_SOURCES.filter(
  (source) => !(GROWTH_QA_SOURCES as readonly string[]).includes(source),
);

/**
 * The account activation query (exported for EXPLAIN). Every action branch is bounded to the
 * account's signup time .. end of its Tehran day 7; activity is aggregated once per account and
 * Tehran day, and the first-action minutes come from that same set.
 */
export function accountActivationQuery(
  filter: GrowthAccountActivationFilter,
  today: string,
): Prisma.Sql {
  return Prisma.sql`
    WITH base AS (
      SELECT u.id, u."createdAt" AS signed_at,
        ((u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date AS day0,
        u.email IS NULL AS phone_only,
        (u.role <> 'CUSTOMER'
          OR LOWER(COALESCE(u."signupSource", '')) = ANY(${[...GROWTH_QA_SOURCES]}::text[])
          OR COALESCE(u.email, '') ~* ${RESERVED_TEST_EMAIL_PATTERN}) AS test,
        CASE WHEN u."signupSource" IS NULL THEN NULL
          WHEN u."signupSource" = ANY(${REPORTED_SOURCES}::text[]) THEN u."signupSource"
          ELSE 'other' END AS source,
        CASE WHEN u."signupClient" IS NULL THEN NULL
          WHEN u."signupClient" = ANY(${[...GROWTH_CLIENTS]}::text[]) THEN u."signupClient"
          ELSE 'other' END AS platform,
        CASE WHEN u."onboardingGoal" IN ('planner', 'english', 'health')
          THEN u."onboardingGoal"
          ELSE NULL END AS goal,
        CASE
          WHEN EXISTS (SELECT 1 FROM telegram_links tl WHERE tl."userId" = u.id) THEN 'telegram'
          WHEN EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps."userId" = u.id) THEN 'web_push'
          WHEN EXISTS (SELECT 1 FROM local_reminder_devices ld WHERE ld."userId" = u.id) THEN 'android_local'
          ELSE 'sms_only' END AS reminder_channel
      FROM users u
      WHERE u."createdAt" >= ((${filter.from}::date::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC')
        AND u."createdAt" < (((${filter.to}::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC')
    ), cohort AS (
      SELECT b.*,
        (((b.day0 + 8)::timestamp AT TIME ZONE 'Asia/Tehran') AT TIME ZONE 'UTC') AS until_at
      FROM base b WHERE NOT b.test
    ), events AS (
      SELECT c.id, t."createdAt" AS at FROM cohort c JOIN planner_tasks t ON t."userId" = c.id
        AND t."seriesId" IS NULL AND t."createdAt" >= c.signed_at AND t."createdAt" < c.until_at
      UNION ALL SELECT c.id, m."createdAt" FROM cohort c JOIN meal_logs m ON m."userId" = c.id
        AND m."createdAt" >= c.signed_at AND m."createdAt" < c.until_at
      UNION ALL SELECT c.id, w."createdAt" FROM cohort c JOIN workout_logs w ON w."userId" = c.id
        AND w."createdAt" >= c.signed_at AND w."createdAt" < c.until_at
      UNION ALL SELECT c.id, r."firstReviewAt" FROM cohort c JOIN english_review_days r
        ON r."userId" = c.id AND r.date BETWEEN c.day0 - 1 AND c.day0 + 8
        AND r."firstReviewAt" >= c.signed_at AND r."firstReviewAt" < c.until_at
      UNION ALL SELECT c.id, r."lastReviewAt" FROM cohort c JOIN english_review_days r
        ON r."userId" = c.id AND r.date BETWEEN c.day0 - 1 AND c.day0 + 8
        AND r."lastReviewAt" >= c.signed_at AND r."lastReviewAt" < c.until_at
    ), days AS (
      SELECT id, ((at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::date AS day,
        MIN(at) AS first_at
      FROM events GROUP BY 1, 2
    ), untimed AS (
      -- A server-day row is at most one day off its Tehran days, so these may touch days 0..7.
      SELECT DISTINCT c.id FROM cohort c JOIN english_review_days r ON r."userId" = c.id
      WHERE r."firstReviewAt" IS NULL AND r.date BETWEEN c.day0 - 1 AND c.day0 + 8
    ), accounts AS (
      SELECT c.source, c.platform, c.goal, c.reminder_channel, c.phone_only, u.id IS NOT NULL AS untimed,
        c.day0 < ${today}::date AS e0,
        c.day0 + 1 < ${today}::date AS e1,
        c.day0 + 7 < ${today}::date AS e7,
        COALESCE(bool_or(d.day = c.day0), false) AS s0,
        COALESCE(bool_or(d.day = c.day0 + 1), false) AS s1,
        COALESCE(bool_or(d.day = c.day0 + 7), false) AS s7,
        EXTRACT(EPOCH FROM MIN(d.first_at) FILTER (WHERE d.day = c.day0) - c.signed_at) / 60
          AS minutes
      FROM cohort c
      LEFT JOIN days d ON d.id = c.id
      LEFT JOIN untimed u ON u.id = c.id
      GROUP BY c.id, c.source, c.platform, c.goal, c.reminder_channel, c.phone_only, c.day0, c.signed_at, u.id
    )
    SELECT GROUPING(source, platform, goal, reminder_channel) AS level, source, platform, goal, reminder_channel,
      COUNT(*) AS accounts,
      (SELECT COUNT(*) FROM base WHERE test) AS excluded,
      COUNT(*) FILTER (WHERE untimed) AS untimed,
      COUNT(*) FILTER (WHERE phone_only) AS phone_only,
      COUNT(*) FILTER (WHERE e0) AS e0, COUNT(*) FILTER (WHERE e0 AND s0) AS s0,
      COUNT(*) FILTER (WHERE e1) AS e1, COUNT(*) FILTER (WHERE e1 AND s1) AS s1,
      COUNT(*) FILTER (WHERE e7) AS e7, COUNT(*) FILTER (WHERE e7 AND s7) AS s7,
      -- An account with an untimed review may have acted earlier than its timed first action.
      (percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
        FILTER (WHERE e0 AND s0 AND NOT untimed AND minutes IS NOT NULL))::float8 AS median
    FROM accounts
    GROUP BY GROUPING SETS ((), (source), (platform), (goal), (reminder_channel))
  `;
}
