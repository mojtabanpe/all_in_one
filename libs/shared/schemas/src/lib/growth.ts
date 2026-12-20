import type { OnboardingGoal } from './onboarding';
import * as z from 'zod/mini';

/** Store flavors whose installs the native shell tags (`utm_source=<store>&utm_medium=store`, PG-073/PG-082). */
export const GROWTH_STORE_SOURCES = ['bazaar', 'myket'] as const;

export const GROWTH_CLIENTS = [
  'bazaar',
  'myket',
  'direct_apk',
  'pwa',
  'web',
  'macos',
  // In-app browsers of the apps our links are shared in (not our own app).
  'instagram_browser',
  'linkedin_browser',
  'telegram_browser',
  'facebook_browser',
  'unknown_app',
] as const;
export type GrowthClient = (typeof GROWTH_CLIENTS)[number];

/** Current client, not a verified installer or the person's acquisition source. */
export function detectGrowthClient(environment: {
  userAgent: string;
  nativeBridge: boolean;
  standalone: boolean;
}): GrowthClient {
  const { userAgent, nativeBridge, standalone } = environment;
  const store = /\bPoshtetgarmStore\/(bazaar|myket)\b/.exec(userAgent)?.[1];
  if (store === 'bazaar' || store === 'myket') return store;
  if (nativeBridge || /\bPoshtetgarmApp\/\d+\.\d+\.\d+\b/.test(userAgent)) {
    if (/Android/i.test(userAgent)) return 'direct_apk';
    if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos';
    return 'unknown_app';
  }
  // Links shared on social apps open in that app's own browser.
  if (/\bInstagram\b/.test(userAgent)) return 'instagram_browser';
  if (/LinkedInApp/i.test(userAgent)) return 'linkedin_browser';
  if (/Telegram/i.test(userAgent)) return 'telegram_browser';
  if (/\bFBA[NV]\/|\bFB_IAB\b/.test(userAgent)) return 'facebook_browser';
  // A generic Android WebView is not enough evidence to call it our direct APK.
  if (/\bwv\b/.test(userAgent)) return 'unknown_app';
  return standalone ? 'pwa' : 'web';
}
export const growthClientVisitSchema = z.strictObject({
  visitorId: z.string().check(z.uuid()),
  client: z.enum(GROWTH_CLIENTS),
});
export type GrowthClientVisitInput = z.infer<typeof growthClientVisitSchema>;
export interface GrowthClientReport {
  from: string;
  to: string;
  rows: { client: GrowthClient; visitors: number }[];
}

export const GROWTH_EVENTS = [
  'landing_view',
  'signup_started',
  'pwa_install_prompt',
  'pwa_installed',
  'paywall_viewed',
  // First-step page (/welcome) and its notification offer: where new accounts drop off.
  'welcome_viewed',
  'welcome_skipped',
  'notify_prompt_viewed',
  'notify_unsupported',
  'notify_enabled',
  'notify_failed',
  'notify_declined',
  // Telegram review-reminder offer (PG-012): review-end sheet and failed/unsupported notification fallback.
  'tg_offer_viewed_review_end',
  'tg_offer_viewed_notify',
  'tg_offer_clicked_review_end',
  'tg_offer_clicked_notify',
  // Android local-reminder click/return telemetry (PG-042).
  'local_reminder_clicked',
] as const;

/** Query parameter appended to Android local reminder URLs so taps record return clicks (PG-042). */
export const LOCAL_REMINDER_SOURCE_PARAM = 'aio_src';
export const LOCAL_REMINDER_SOURCE_VALUE = 'local_reminder';
const campaignValue = z.string().check(
  z.minLength(1),
  z.maxLength(200),
  z.refine(
    (value) =>
      !Array.from(value).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      ),
  ),
);

export const GROWTH_REFERRAL_SOURCE = 'referral';

export const GROWTH_CAMPAIGN_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
] as const;
export const growthCampaignSchema = z.strictObject({
  utm_source: z.optional(campaignValue),
  utm_medium: z.optional(campaignValue),
  utm_campaign: z.optional(campaignValue),
  utm_term: z.optional(campaignValue),
  utm_content: z.optional(campaignValue),
});
export type GrowthCampaign = z.infer<typeof growthCampaignSchema>;

/** URL handoff never forwards a token, redirect, visitor ID or arbitrary query. */
export function extractGrowthCampaign(params: {
  get(key: string): string | null;
}): GrowthCampaign {
  const campaign: GrowthCampaign = {};
  for (const key of GROWTH_CAMPAIGN_KEYS) {
    const parsed = campaignValue.safeParse(params.get(key));
    if (parsed.success) campaign[key] = parsed.data;
  }
  return campaign;
}

/**
 * Store install handoff (Myket install referrer): the landing page puts only the random growth visitor ID into the
 * store link, the store build reads it on first launch and opens the app with `?aio_vid=`, and the app keeps that ID
 * so the signup inherits the web visit's first touch. Nothing else crosses.
 */
export const STORE_VISITOR_PARAM = 'aio_vid';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function storeReferrer(visitorId: string): string | null {
  return UUID.test(visitorId) ? `vid=${visitorId.toLowerCase()}` : null;
}
/** The visitor ID from a store referrer or the `aio_vid` query value, or null for anything else. */
export function storeVisitorId(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const id = value.startsWith('vid=') ? value.slice(4) : value;
  return UUID.test(id) ? id.toLowerCase() : null;
}

/** No arbitrary properties, page URLs, referrers or user-authored content. */
export const growthEventSchema = z.strictObject({
  visitorId: z.string().check(z.uuid()),
  name: z.enum(GROWTH_EVENTS),
  language: z.enum(['fa', 'en']),
  campaign: z.optional(growthCampaignSchema),
});
export type GrowthEventInput = z.infer<typeof growthEventSchema>;
/** Optional attribution only; the server decides whether registration succeeded. */
export const growthAttributionSchema = z.omit(growthEventSchema, {
  name: true,
});
export type GrowthAttribution = z.infer<typeof growthAttributionSchema>;
export interface GrowthSummary {
  onboarding: {
    accounts: number;
    skippedAccounts: number;
    unselectedAccounts: number;
    goals: {
      goal: OnboardingGoal;
      selectedAccounts: number;
      firstGoalAccounts: number;
      completedAccounts: number;
      firstWeekEligibleAccounts: number;
      firstWeekCompletedAccounts: number;
    }[];
  };
  retention: {
    day: number;
    eligibleVisitors: number;
    returnedVisitors: number;
  }[];
  activity: {
    dailyVisitors: number;
    weeklyVisitors: number;
    monthlyVisitors: number;
    eligibleSignupVisitors: number;
    threeDaySignupVisitors: number;
  };
  windowDays: number;
  landingVisitors: number;
  signupVisitors: number;
  completedSignupVisitors: number;
  firstTaskVisitors: number;
  firstReviewVisitors: number;
  pwaPromptVisitors: number;
  pwaInstalledVisitors: number;
  paywallVisitors: number;
  /** First-step page and its notification offer, unique visitors (directive 151). */
  welcome: {
    viewedVisitors: number;
    skippedVisitors: number;
    notifyPromptVisitors: number;
    notifyUnsupportedVisitors: number;
    notifyEnabledVisitors: number;
    notifyFailedVisitors: number;
    notifyDeclinedVisitors: number;
  };
  /** New customer accounts in the window by the app or browser they signed up in; `null` = not recorded. */
  signupClients: { client: string | null; accounts: number }[];
  /**
   * Customer accounts whose Android app has reminders on, by build (`bazaar`, `myket`, `direct_apk`);
   * `activeAccounts` fetched their schedule in the last 7 days.
   */
  reminderDevices: {
    client: string;
    accounts: number;
    activeAccounts: number;
  }[];
  /** Unique visitors in the 30-day window who opened the app from an Android local reminder (PG-042). */
  localReminderClicks?: number;
  channels: GrowthChannel[];
}

export interface GrowthChannel {
  source: string;
  medium: string;
  landingVisitors: number;
  signupVisitors: number;
  completedSignupVisitors: number;
  activatedVisitors: number;
}

/** Exact first-touch campaign filters; empty form controls are omitted. */
export const GROWTH_CAMPAIGN_WINDOWS = ['7', '30', '90'] as const;

export const growthCampaignFilterSchema = z
  .strictObject({
    days: z.optional(z.enum(GROWTH_CAMPAIGN_WINDOWS)),
    from: z.optional(z.iso.date()),
    to: z.optional(z.iso.date()),
    source: z.optional(campaignValue),
    medium: z.optional(campaignValue),
    campaign: z.optional(campaignValue),
  })
  .check(
    z.refine(({ days, from, to }) =>
      from || to ? !days && !!from && !!to && from <= to : true,
    ),
  );
export type GrowthCampaignFilter = z.infer<typeof growthCampaignFilterSchema>;
export const growthRetentionFilterSchema = z.strictObject({
  source: z.optional(campaignValue),
  medium: z.optional(campaignValue),
});
export type GrowthRetentionFilter = z.infer<typeof growthRetentionFilterSchema>;

export interface GrowthCampaignMetrics {
  landingVisitors: number;
  signupVisitors: number;
  completedSignupVisitors: number;
  activeVisitors: number;
  firstReviewVisitors: number;
  eligibleSignupVisitors: number;
  threeDaySignupVisitors: number;
}
export interface GrowthCampaignRow extends GrowthCampaignMetrics {
  source: string | null;
  medium: string | null;
  campaign: string | null;
}

export interface GrowthCampaignReport {
  windowDays: number;
  from: string;
  to: string;
  totals: GrowthCampaignMetrics;
  rows: GrowthCampaignRow[];
  /**
   * Present only when a source, medium or campaign filter is set.
   * Browsers that opened that exact link, including ones whose first visit was somewhere else.
   * `landingVisitors` here is the link open, not the first-touch landing.
   */
  linkOpens?: {
    totals: GrowthCampaignMetrics;
    rows: GrowthCampaignRow[];
  };
}

/** Days without activity after which a signed-up browser counts as churned. */
export const GROWTH_CHURN_DAYS = 14;
/** SMS notice report window and how long after an SMS an action counts as a return. */
export const GROWTH_SMS_DAYS = 30;
export const GROWTH_SMS_RETURN_HOURS = 48;

export interface GrowthChurnMetrics {
  /** Browsers that completed signup in the retained 90 days. */
  signups: number;
  /** Of those, signed up at least GROWTH_CHURN_DAYS days ago (old enough to judge). */
  mature: number;
  /** Mature browsers with no active day in the last GROWTH_CHURN_DAYS days. */
  churned: number;
  /** Mature browsers never active after signing up. */
  neverActive: number;
}

export interface GrowthChurnRow extends GrowthChurnMetrics {
  /** First observed utm_source / utm_medium; 'direct' / 'unknown' when missing. */
  source: string;
  medium: string;
}

export interface GrowthChurnReport {
  inactiveDays: number;
  /** Signup days covered (Tehran, inclusive). */
  from: string;
  to: string;
  totals: GrowthChurnMetrics;
  /** Top 20 channels by signups. */
  rows: GrowthChurnRow[];
}

/** One informational SMS kind (ACCOUNT_READY, FIRST_STEP, DAILY_SUMMARY, TRIAL_ENDING). */
export interface GrowthSmsNoticeRow {
  kind: string;
  /** SMS the provider accepted in the window (a refused one is not kept, so it is retried). */
  sent: number;
  /** Confirmed delivered to the handset by Faraz. */
  delivered: number;
  /** Delivery failed (send/delivery failure, system error, or blacklist). */
  failed: number;
  /** Tracked sends still awaiting a final receipt or undetermined by the operator. */
  pending: number;
  /** Older sends recorded before Faraz send-id tracking (no providerMessageId). */
  untracked: number;
  /** Of those, sent at least GROWTH_SMS_RETURN_HOURS ago, so old enough to judge. */
  mature: number;
  /** Mature sends whose account recorded an action within GROWTH_SMS_RETURN_HOURS after the SMS. */
  returned: number;
  /** Latest accepted send, ISO; null when none. */
  lastSentAt: string | null;
}

export interface GrowthSmsNoticeReport {
  days: number;
  returnHours: number;
  rows: GrowthSmsNoticeRow[];
  totals: Omit<GrowthSmsNoticeRow, 'kind'>;
  /** Accounts that may get a notice now: verified phone, no push device, notices on, signed up in 10 days. */
  reachableNow: number;
}

export interface GrowthRetentionCohort {
  week: string;
  signups: number;
  days: {
    day: number;
    eligible: number;
    returned: number;
  }[];
}

/** Sources that mark QA traffic in every growth report (case-insensitive). */
export const GROWTH_QA_SOURCES = ['qa', 'test', 'roadmap_check'] as const;

/** Acquisition sources used by the growth links (directives 129, 183) and store installs (PG-073/PG-082): kept as they are. */
export const GROWTH_KNOWN_SOURCES = [
  'instagram',
  'telegram',
  'linkedin',
  'youtube',
  ...GROWTH_STORE_SOURCES,
  GROWTH_REFERRAL_SOURCE,
] as const;
/**
 * The only values `users.signupSource` and the activation report hold. `direct` = the recorded signup
 * had no tag; `unknown` = attribution was sent but the source could not be read; `other` = any tag
 * outside the known list (so a phone number or an ID typed into a link never comes back). QA tags are
 * kept so the account stays out of reports; `null` (not in this list) = nothing recorded.
 */
export const GROWTH_SIGNUP_SOURCES = [
  ...GROWTH_KNOWN_SOURCES,
  'direct',
  'unknown',
  'other',
  ...GROWTH_QA_SOURCES,
] as const;
export type GrowthSignupSource = (typeof GROWTH_SIGNUP_SOURCES)[number];

/** The controlled signup source of an `utm_source` value. */
export function signupSourceOf(
  utmSource: string | null | undefined,
): GrowthSignupSource {
  const value = utmSource?.trim().toLowerCase();
  if (!value) return 'direct';
  return (GROWTH_SIGNUP_SOURCES as readonly string[]).includes(value) &&
    value !== 'direct' &&
    value !== 'unknown' &&
    value !== 'other'
    ? (value as GrowthSignupSource)
    : 'other';
}

/** The visitor turned acquisition analytics off (cookie set by `GrowthAnalytics.choose`). */
export function growthOptedOut(cookieHeader: string | null | undefined) {
  return /(?:^|;\s*)aio_growth_(?:preference|consent)=denied(?:;|$)/.test(
    cookieHeader ?? '',
  );
}

/**
 * Test accounts by email: reserved names of RFC 2606 / RFC 6761 (`example.com|net|org` and the
 * `.test`, `.example`, `.invalid`, `.localhost` TLDs, subdomains included). Create every new test
 * account with such an address (or a QA source); phone-only accounts cannot be recognised.
 * PostgreSQL `~*` pattern; `isReservedTestEmail` is the same rule in TypeScript.
 */
export const RESERVED_TEST_EMAIL_PATTERN =
  '@([^@]+\\.)?(example\\.(com|net|org)|test|example|invalid|localhost)$';
export function isReservedTestEmail(email: string | null | undefined) {
  return !!email && new RegExp(RESERVED_TEST_EMAIL_PATTERN, 'i').test(email);
}

/** Signup days (Tehran, both inclusive) of `GET /growth/account-activation`. */
export const growthAccountActivationFilterSchema = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .check(z.refine(({ from, to }) => from <= to));
export type GrowthAccountActivationFilter = z.infer<
  typeof growthAccountActivationFilterSchema
>;

/** `percent` is 0..100 (one decimal), `null` when `eligible` is 0. */
export interface GrowthAccountActivationMetric {
  eligible: number;
  successful: number;
  percent: number | null;
}

/**
 * Account-level activation of a signup cohort. Definitions: docs/roadmaps/aio-activation-v1.fa.md
 * («گزارش فعال‌سازی حساب‌ها»). `medianFirstActionMinutes` is `null` when no first-action time is known.
 */
export interface GrowthAccountActivationMetrics {
  firstAction: GrowthAccountActivationMetric;
  d1: GrowthAccountActivationMetric;
  d7: GrowthAccountActivationMetric;
  medianFirstActionMinutes: number | null;
}

/** Aggregate coverage of the cohort; every field is an account count. */
export interface GrowthAccountActivationCoverage {
  /** Accounts in the report (after test exclusion). */
  accounts: number;
  /** Test accounts left out: non-customer role, QA source or reserved email domain. */
  excludedTestAccounts: number;
  /**
   * Accounts with a review day written without review times (before this release, or by the
   * previous release during a switch) that may touch days 0–7: such reviews are not counted, so the
   * rates may be undercounted for them.
   */
  untimedReviewAccounts: number;
  /** Accounts without an email: the reserved-domain test rule cannot apply to them. */
  phoneOnlyAccounts: number;
}

/** A source of `GROWTH_SIGNUP_SOURCES` except the QA tags; `null` = not recorded. */
export type GrowthAccountActivationSource = Exclude<
  GrowthSignupSource,
  (typeof GROWTH_QA_SOURCES)[number]
>;

/** Primary active reminder channel of an account (mutually exclusive priority order, PG-042). */
export const GROWTH_REMINDER_CHANNELS = [
  'telegram',
  'web_push',
  'android_local',
  'sms_only',
] as const;
export type GrowthReminderChannel = (typeof GROWTH_REMINDER_CHANNELS)[number];

/**
 * Aggregate counts only. Breakdowns are bounded lists (at most 20 groups) and always keep the
 * `null` group when it has accounts; a platform outside `GROWTH_CLIENTS` is reported as `other`.
 */
export interface GrowthAccountActivationReport {
  from: string;
  to: string;
  overall: GrowthAccountActivationMetrics;
  coverage: GrowthAccountActivationCoverage;
  bySource: {
    source: GrowthAccountActivationSource | null;
    metrics: GrowthAccountActivationMetrics;
  }[];
  bySignupPlatform: {
    signupPlatform: GrowthClient | 'other' | null;
    metrics: GrowthAccountActivationMetrics;
  }[];
  byGoal?: {
    goal: OnboardingGoal | null;
    metrics: GrowthAccountActivationMetrics;
  }[];
  byReminderChannel?: {
    channel: GrowthReminderChannel;
    metrics: GrowthAccountActivationMetrics;
  }[];
}

export interface GrowthReportAuditEntry {
  id: string;
  actorId: string;
  report: 'SUMMARY' | 'CAMPAIGNS' | 'RETENTION' | 'CHURN';
  action: 'VIEW' | 'EXPORT';
  createdAt: string;
}

export interface GrowthMonitoring {
  weeks: {
    from: string;
    to: string;
    signups: number;
    activations: number;
  }[];
  audit: GrowthReportAuditEntry[];
}
