import * as z from 'zod/mini';
import type { Role } from './user';

/** Access modes for Noocheh ("نوچه"). */
export const NOCHE_ACCESS_MODES = ['admin_only', 'beta', 'public'] as const;
export type NocheAccessMode = (typeof NOCHE_ACCESS_MODES)[number];

export const DEFAULT_NOCHE_ACCESS_MODE: NocheAccessMode = 'public';

/** Role-based access. The server checks the allowlist separately in beta mode. */
export function canAccessNocheRole(
  role: Role | undefined | null,
  mode: NocheAccessMode = DEFAULT_NOCHE_ACCESS_MODE,
): boolean {
  if (mode === 'public') return role === 'ADMIN' || role === 'CUSTOMER';
  return role === 'ADMIN';
}

/** Searchable areas that can also be pinned as watch cards. PG-047 adds Divar. */
export const NOCHE_DOMAINS = ['shopping', 'travel', 'divar'] as const;
export type NocheDomain = (typeof NOCHE_DOMAINS)[number];
/** Tabs in the Noocheh page: searchable domains, stays, gold/currency prices, and Borderless AI (PG-063). */
export const NOCHE_TABS = [
  ...NOCHE_DOMAINS,
  'stays',
  'prices',
  'borderless',
] as const;
export type NocheTab = (typeof NOCHE_TABS)[number];

export const NOCHE_SHOPPING_SOURCES = ['digikala', 'torob'] as const;
export type NocheShoppingSource = (typeof NOCHE_SHOPPING_SOURCES)[number];

export const NOCHE_STAY_SOURCES = ['jabama', 'jajiga'] as const;
export type NocheStaySource = (typeof NOCHE_STAY_SOURCES)[number];

export const NOCHE_WEATHER_KINDS = [
  'sunny',
  'partly_cloudy',
  'cloudy',
  'fog',
  'rain',
  'snow',
  'storm',
] as const;
export type NocheWeatherKind = (typeof NOCHE_WEATHER_KINDS)[number];

export const NOCHE_TRAVEL_MODES = ['flight', 'train', 'bus'] as const;
export type NocheTravelMode = (typeof NOCHE_TRAVEL_MODES)[number];

export const NOCHE_WATCH_STATUSES = ['idle', 'ok', 'empty', 'error'] as const;
export type NocheWatchStatus = (typeof NOCHE_WATCH_STATUSES)[number];

export const MAX_NOCHE_PRICE_TOMAN = 2_000_000_000;
/** Divar prices (cars, homes) go far beyond shop prices; still a safe integer. */
export const MAX_NOCHE_DIVAR_PRICE_TOMAN = 1_000_000_000_000;
export const MAX_NOCHE_WATCHES_PER_USER = 20;
/** Minimum and maximum background refresh cadence for watch cards in minutes (PG-054). */
export const MIN_NOCHE_REFRESH_MINUTES = 5;
export const MAX_NOCHE_REFRESH_MINUTES = 1440;
export const DEFAULT_NOCHE_REFRESH_MINUTES = 240;

const refreshIntervalMinutesField = z
  .number()
  .check(
    z.int(),
    z.minimum(MIN_NOCHE_REFRESH_MINUTES),
    z.maximum(MAX_NOCHE_REFRESH_MINUTES),
  );

const priceTomanField = z
  .number()
  .check(z.int(), z.minimum(0), z.maximum(MAX_NOCHE_PRICE_TOMAN));

export const nocheShoppingQuerySchema = z.object({
  query: z.string().check(z.trim(), z.minLength(1), z.maxLength(120)),
  minPriceToman: z.optional(priceTomanField),
  maxPriceToman: z.optional(priceTomanField),
  sources: z.optional(
    z
      .array(z.enum(NOCHE_SHOPPING_SOURCES))
      .check(z.minLength(1), z.maxLength(2)),
  ),
  sort: z.optional(z.enum(['relevance', 'cheapest'])),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(10))),
});
export type NocheShoppingQuery = z.infer<typeof nocheShoppingQuerySchema>;

export const nocheTravelQuerySchema = z.object({
  mode: z.enum(NOCHE_TRAVEL_MODES),
  origin: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  destination: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  /** Gregorian ISO date YYYY-MM-DD (Tehran calendar day). */
  date: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  passengers: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(9))),
  maxPriceToman: z.optional(priceTomanField),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(10))),
});
export type NocheTravelQuery = z.infer<typeof nocheTravelQuerySchema>;

/** Most days one range search covers (PG-049); longer ranges are cut with a note. */
export const MAX_NOCHE_TRAVEL_RANGE_DAYS = 7;

/** Several departure days in one go: `date` is the first day, `dateTo` the last (PG-049). */
export const nocheTravelRangeQuerySchema = z.extend(nocheTravelQuerySchema, {
  dateTo: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
});
export type NocheTravelRangeQuery = z.infer<typeof nocheTravelRangeQuerySchema>;

/**
 * Divar categories Noocheh may filter by (PG-047). Checked live against
 * Divar's search; anything else searches all categories.
 */
export const NOCHE_DIVAR_CATEGORIES = [
  'real-estate',
  'apartment-sell',
  'apartment-rent',
  'vehicles',
  'cars',
  'motorcycles',
  'electronic-devices',
  'mobile-phones',
  'laptops',
  'home-kitchen',
  'services',
  'tools-materials-equipment',
  'jobs',
] as const;
export type NocheDivarCategory = (typeof NOCHE_DIVAR_CATEGORIES)[number];

const divarPriceField = z
  .number()
  .check(z.int(), z.minimum(0), z.maximum(MAX_NOCHE_DIVAR_PRICE_TOMAN));

export const nocheDivarQuerySchema = z.object({
  query: z.string().check(z.trim(), z.minLength(1), z.maxLength(120)),
  /** City name as the user wrote it (Persian or Divar's English slug). */
  city: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  category: z.optional(z.enum(NOCHE_DIVAR_CATEGORIES)),
  minPriceToman: z.optional(divarPriceField),
  maxPriceToman: z.optional(divarPriceField),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(20))),
  /**
   * PG-062: only ads from private sellers, via Divar's own advertiser filter
   * («آگهی‌دهنده: شخصی»; no agencies, car dealers or shops).
   */
  personalOnly: z.optional(z.boolean()),
});
export type NocheDivarQuery = z.infer<typeof nocheDivarQuerySchema>;

/** Iranian stays & tourism accommodation search (Jabama & Jajiga, PG-063). */
export const nocheStaysQuerySchema = z.object({
  city: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  /** Optional check-in date (Gregorian ISO YYYY-MM-DD, Tehran day). */
  checkIn: z.optional(z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/))),
  /** Optional check-out date (Gregorian ISO YYYY-MM-DD, Tehran day). */
  checkOut: z.optional(z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/))),
  guests: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(20))),
  minPriceToman: z.optional(priceTomanField),
  maxPriceToman: z.optional(priceTomanField),
  sources: z.optional(
    z
      .array(z.enum(NOCHE_STAY_SOURCES))
      .check(z.minLength(1), z.maxLength(NOCHE_STAY_SOURCES.length)),
  ),
  sort: z.optional(z.enum(['relevance', 'cheapest', 'rating'])),
  limit: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(12))),
});
export type NocheStaysQuery = z.infer<typeof nocheStaysQuerySchema>;

/** Weather forecast for an Iranian city over a date window (up to 16 days ahead, PG-063). */
export const nocheWeatherQuerySchema = z.object({
  city: z.string().check(z.trim(), z.minLength(2), z.maxLength(60)),
  /** Start date YYYY-MM-DD (defaults to today in Tehran). */
  dateFrom: z.optional(z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/))),
  /** End date YYYY-MM-DD (defaults to 2 days after dateFrom). */
  dateTo: z.optional(z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/))),
});
export type NocheWeatherQuery = z.infer<typeof nocheWeatherQuerySchema>;

export const nocheBorderlessTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().check(z.trim(), z.minLength(1), z.maxLength(4000)),
});
export type NocheBorderlessTurn = z.infer<typeof nocheBorderlessTurnSchema>;

/** Borderless («بدون مرز») autonomous multi-source Iranian assistant request (PG-063). */
export const nocheBorderlessRequestSchema = z.object({
  prompt: z.string().check(z.trim(), z.minLength(1), z.maxLength(1000)),
  history: z.optional(
    z.array(nocheBorderlessTurnSchema).check(z.maxLength(10)),
  ),
});
export type NocheBorderlessRequest = z.infer<
  typeof nocheBorderlessRequestSchema
>;

export const createNocheWatchSchema = z.object({
  domain: z.enum(NOCHE_DOMAINS),
  title: z.optional(
    z.string().check(z.trim(), z.minLength(1), z.maxLength(160)),
  ),
  shopping: z.optional(nocheShoppingQuerySchema),
  travel: z.optional(nocheTravelQuerySchema),
  divar: z.optional(nocheDivarQuerySchema),
  /** Strict owner rule: OFF by default; must be explicitly requested by user ("خبرم کن"). */
  notifyOnChange: z.optional(z.boolean()),
  targetPriceToman: z.optional(z.nullable(priceTomanField)),
  refreshIntervalHours: z.optional(
    z.number().check(z.int(), z.minimum(1), z.maximum(24)),
  ),
  refreshIntervalMinutes: z.optional(refreshIntervalMinutesField),
});
export type CreateNocheWatchInput = z.infer<typeof createNocheWatchSchema>;

export const updateNocheWatchSchema = z.object({
  title: z.optional(
    z.string().check(z.trim(), z.minLength(1), z.maxLength(160)),
  ),
  notifyOnChange: z.optional(z.boolean()),
  targetPriceToman: z.optional(z.nullable(priceTomanField)),
  refreshIntervalHours: z.optional(
    z.number().check(z.int(), z.minimum(1), z.maximum(24)),
  ),
  refreshIntervalMinutes: z.optional(refreshIntervalMinutesField),
  paused: z.optional(z.boolean()),
});
export type UpdateNocheWatchInput = z.infer<typeof updateNocheWatchSchema>;

export interface NocheShoppingItem {
  id: string;
  source: NocheShoppingSource;
  title: string;
  priceToman: number;
  url: string;
  imageUrl?: string;
  rating?: number;
  shopText?: string;
  inStock: boolean;
}

export interface NocheShoppingResult {
  query: NocheShoppingQuery;
  items: NocheShoppingItem[];
  lowestPriceToman: number | null;
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

export interface NocheTravelItem {
  id: string;
  provider: 'alibaba';
  mode: NocheTravelMode;
  title: string;
  carrier: string;
  origin: string;
  destination: string;
  departureTime: string;
  arrivalTime?: string;
  priceToman: number;
  seatsLeft?: number;
  className?: string;
  isCharter?: boolean;
  url: string;
}

export interface NocheTravelResult {
  query: NocheTravelQuery;
  originName: string;
  destinationName: string;
  jalaliDate: string;
  items: NocheTravelItem[];
  lowestPriceToman: number | null;
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

/** One search per day of the range, in date order (PG-049). */
export interface NocheTravelRangeResult {
  query: NocheTravelRangeQuery;
  originName: string;
  destinationName: string;
  days: NocheTravelResult[];
  /** Cheapest seat over all days, and the day it is on. */
  lowestPriceToman: number | null;
  cheapestDate: string | null;
  /** True when the asked range was longer than MAX_NOCHE_TRAVEL_RANGE_DAYS and was cut. */
  capped: boolean;
  warnings: string[];
  fetchedAt: string;
}

export interface NocheDivarItem {
  /** Divar post token. */
  id: string;
  title: string;
  /** Sale price, or the deposit for rentals; missing when negotiable or not a price. */
  priceToman?: number;
  /** Price line as Divar shows it, e.g. «ودیعه: … · اجاره: …» or «توافقی». */
  priceText?: string;
  /** Extra line such as mileage («۴۹,۵۰۰ کیلومتر»). */
  detail?: string;
  /** Age and place, e.g. «۳ ساعت پیش در ونک». */
  placeText?: string;
  imageUrl?: string;
  url: string;
}

/**
 * How «فقط آگهی‌های شخصی» was handled (PG-062). `applied`: Divar itself filtered
 * by advertiser in `category`. `unsupported`: Divar has no advertiser filter for
 * this search, so the items are NOT filtered. `unavailable`: Divar failed.
 */
export interface NocheDivarPersonalFilter {
  status: 'applied' | 'unsupported' | 'unavailable';
  /** Divar category the filter ran in, e.g. `light` or `apartment-sell`. */
  category?: string;
}

export interface NocheDivarResult {
  query: NocheDivarQuery;
  cityName: string;
  /** Present only when `query.personalOnly` was requested. */
  personalFilter?: NocheDivarPersonalFilter;
  items: NocheDivarItem[];
  lowestPriceToman: number | null;
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

export interface NocheStayItem {
  id: string;
  source: NocheStaySource;
  title: string;
  city: string;
  province?: string;
  /** Per-night price in Toman. */
  pricePerNightToman: number;
  /** Source-provided total price summary when date-specific pricing was returned (e.g. Jabama). */
  totalPriceText?: string;
  /** True when the upstream site checked availability & exact pricing for the requested dates. */
  dateSpecificPrice?: boolean;
  rating?: number;
  reviewsCount?: number;
  guestsBase?: number;
  guestsMax?: number;
  bedrooms?: number;
  imageUrl?: string;
  url: string;
}

export interface NocheStaysResult {
  query: NocheStaysQuery;
  cityName: string;
  checkInJalali?: string;
  checkOutJalali?: string;
  items: NocheStayItem[];
  lowestPriceToman: number | null;
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

export interface NocheWeatherDay {
  /** Gregorian ISO YYYY-MM-DD (Tehran day). */
  date: string;
  /** Persian calendar label, e.g. «پنجشنبه ۲۶ آذر». */
  jalaliDate: string;
  tempMinC: number;
  tempMaxC: number;
  /** Short Persian weather description, e.g. «آفتابی», «نیمه‌ابری», «بارانی». */
  conditionFa: string;
  conditionKind: NocheWeatherKind;
  precipitationProbPercent?: number;
  windSpeedKmh?: number;
}

export interface NocheWeatherResult {
  query: NocheWeatherQuery;
  cityName: string;
  latitude?: number;
  longitude?: number;
  days: NocheWeatherDay[];
  cached: boolean;
  warnings: string[];
  fetchedAt: string;
}

export type NocheBorderlessSource =
  'stays' | 'weather' | 'travel' | 'shopping' | 'divar' | 'prices';

export interface NocheBorderlessToolCall {
  id: string;
  tool: string;
  source: NocheBorderlessSource;
  /** Short Persian badge label describing what Noche queried, e.g. «اقامتگاه کیش (جاباما و جاجیگا)». */
  label: string;
  status: 'ok' | 'empty' | 'error';
  itemCount: number;
  error?: string;
}

export type NocheBorderlessKind = 'clarify' | 'trip' | 'shopping' | 'other';

export type NocheBorderlessMissing =
  'destination' | 'origin' | 'transport' | 'party' | 'dates';

/** Facts the traveller still has to say before a cost can be shown (PG-064). */
export interface NocheBorderlessClarification {
  question: string;
  missing: NocheBorderlessMissing[];
}

export type NocheTripTier = 'cheap' | 'balanced' | 'comfort';

export type NocheTripTransport = NocheTravelMode | 'personal';

/** One stay shown inside a trip card, with a short review quote when the site has one. */
export interface NocheBorderlessStayPick {
  item: NocheStayItem;
  reviewSnippets: string[];
}

/**
 * One of the three trip cards (ارزان / متعادل / راحت).
 * The card shows the estimate and the weather; flights and stays open under «جزئیات».
 */
export interface NocheBorderlessPlan {
  tier: NocheTripTier;
  label: string;
  destination: string;
  origin?: string;
  transport: NocheTripTransport;
  partySize: number;
  nights: number;
  weatherSummary: string;
  /** Toman. Null when a live price for this tier was not returned. */
  costToman: number | null;
  /** What the estimate includes, in Persian. Never a guessed fuel or return fare. */
  costNote: string;
  transportOptions: NocheTravelItem[];
  stays: NocheBorderlessStayPick[];
}

export interface NocheBorderlessResponse {
  /** Synthesized Persian recommendation grounded in the live Iranian tool calls. */
  answer: string;
  /**
   * How to draw this turn (PG-064). Missing means the older mixed card list.
   * `clarify` asks for facts that were not in the prompt. `trip` is three larger cards.
   * `shopping` is a separate product layout.
   */
  kind?: NocheBorderlessKind;
  clarification?: NocheBorderlessClarification;
  /** Exactly the tiers we could price from live data, at most three. */
  plans?: NocheBorderlessPlan[];
  /** Transparent list of every Iranian source Noche autonomously decided to query. */
  calls: NocheBorderlessToolCall[];
  stays: NocheStaysResult[];
  weather: NocheWeatherResult[];
  travel: (NocheTravelResult | NocheTravelRangeResult)[];
  shopping: NocheShoppingResult[];
  divar: NocheDivarResult[];
  prices?: NochePricesResult;
  warnings: string[];
  fetchedAt: string;
}

/** Gold, coin and currency rates (PG-047, customisable per account in PG-057). */
export const NOCHE_PRICE_IDS = [
  'usd',
  'eur',
  'coin_emami',
  'coin_bahar',
  'coin_half',
  'coin_quarter',
  'coin_gram',
  'gold_18k',
  'gold_24k',
  'gold_mesghal',
  'gold_ounce',
] as const;
export type NochePriceId = (typeof NOCHE_PRICE_IDS)[number];

/** Built-in market data sources supported by Noocheh. */
export const NOCHE_BUILTIN_PRICE_SOURCES = [
  'tgju',
  'bonbast',
  'alanchand',
  'pricetoday',
] as const;
export type NocheBuiltinPriceSourceId =
  (typeof NOCHE_BUILTIN_PRICE_SOURCES)[number];

export type NochePriceAdapterId = NocheBuiltinPriceSourceId;

export interface NochePriceSourceMeta {
  id: NocheBuiltinPriceSourceId;
  adapter: NochePriceAdapterId;
  label: string;
  shortLabel: string;
  host: string;
  url: string;
  supportedIds: readonly NochePriceId[];
}

const BONBAST_ALANCHAND_IDS: readonly NochePriceId[] = [
  'usd',
  'eur',
  'coin_emami',
  'coin_bahar',
  'coin_half',
  'coin_quarter',
  'coin_gram',
  'gold_18k',
  'gold_mesghal',
  'gold_ounce',
];

export const NOCHE_PRICE_SOURCE_CATALOG: readonly NochePriceSourceMeta[] = [
  {
    id: 'tgju',
    adapter: 'tgju',
    label: 'شبکه طلا و ارز (TGJU)',
    shortLabel: 'TGJU',
    host: 'tgju.org',
    url: 'https://www.tgju.org/',
    supportedIds: NOCHE_PRICE_IDS,
  },
  {
    id: 'bonbast',
    adapter: 'bonbast',
    label: 'بن‌بست (Bonbast)',
    shortLabel: 'بن‌بست',
    host: 'bonbast.com',
    url: 'https://www.bonbast.com/',
    supportedIds: BONBAST_ALANCHAND_IDS,
  },
  {
    id: 'alanchand',
    adapter: 'alanchand',
    label: 'الان چند (AlanChand)',
    shortLabel: 'الان چند',
    host: 'alanchand.com',
    url: 'https://alanchand.com/currencies-price',
    supportedIds: BONBAST_ALANCHAND_IDS,
  },
  {
    id: 'pricetoday',
    adapter: 'pricetoday',
    label: 'PriceToDay (فقط دلار)',
    shortLabel: 'PriceToDay',
    host: 'priceto.day',
    url: 'https://priceto.day/',
    supportedIds: ['usd'],
  },
];

export const MAX_NOCHE_CUSTOM_PRICE_SOURCES = 8;

const safeSourceIdField = z
  .string()
  .check(z.trim(), z.minLength(1), z.maxLength(40), z.regex(/^[a-z0-9:_-]+$/));

export const nocheCustomPriceSourceSchema = z.object({
  id: safeSourceIdField,
  label: z.string().check(z.trim(), z.minLength(1), z.maxLength(40)),
  url: z.string().check(z.trim(), z.minLength(8), z.maxLength(300)),
});
export type NocheCustomPriceSource = z.infer<
  typeof nocheCustomPriceSourceSchema
>;

export const nochePriceCardPrefSchema = z.object({
  id: z.enum(NOCHE_PRICE_IDS),
  sourceId: safeSourceIdField,
});
export type NochePriceCardPref = z.infer<typeof nochePriceCardPrefSchema>;

export const updateNochePricePrefsSchema = z.object({
  enabledSources: z
    .array(z.enum(NOCHE_BUILTIN_PRICE_SOURCES))
    .check(z.maxLength(NOCHE_BUILTIN_PRICE_SOURCES.length)),
  customSources: z
    .array(nocheCustomPriceSourceSchema)
    .check(z.maxLength(MAX_NOCHE_CUSTOM_PRICE_SOURCES)),
  cards: z
    .array(nochePriceCardPrefSchema)
    .check(z.maxLength(NOCHE_PRICE_IDS.length)),
});
export type UpdateNochePricePrefsInput = z.infer<
  typeof updateNochePricePrefsSchema
>;
export type NochePricePrefsDto = UpdateNochePricePrefsInput;

export function defaultNochePricePrefs(): NochePricePrefsDto {
  return {
    enabledSources: ['tgju'],
    customSources: [],
    cards: NOCHE_PRICE_IDS.map((id) => ({ id, sourceId: 'tgju' })),
  };
}

export interface NochePriceSourceInfo {
  id: string;
  label: string;
  shortLabel: string;
  host: string;
  url: string;
  builtin: boolean;
  /** Resolved live rate parser, or 'link' for general websites without an automatic parser. */
  adapter: NochePriceAdapterId | 'link';
  supportedIds: readonly NochePriceId[];
  enabled: boolean;
}

export interface NochePriceItem {
  id: NochePriceId;
  label: string;
  /** Toman, except the ounce, which is in US dollars. 0 when unavailable from chosen source. */
  value: number;
  unit: 'toman' | 'usd';
  /** Change since the previous close, in the same unit; may be 0. */
  change: number;
  changePercent: number;
  direction: 'up' | 'down' | 'flat';
  /** Source's own update time (ISO), when it gives one. */
  updatedAt?: string;
  /** A source supplies only the trading date, without a clock time. */
  updatedAtDateOnly?: boolean;
  /** When this source snapshot was fetched, including when served from cache. */
  fetchedAt?: string;
  /** False when the source provides no percentage change. */
  changeReported?: boolean;
  /** Per-card source metadata (PG-057). */
  sourceId?: string;
  sourceLabel?: string;
  sourceUrl?: string;
  /** True when the chosen source failed or does not quote this asset. */
  unavailable?: boolean;
  /** Short Persian explanation when unavailable or served stale. */
  note?: string;
}

export interface NochePricesResult {
  items: NochePriceItem[];
  /** Human source name(s), e.g. «tgju.org» or «TGJU، بن‌بست». */
  source: string;
  sourceUrl: string;
  /** Latest fetch time of the returned quotes (ISO), absent when none are available. */
  fetchedAt?: string;
  cached: boolean;
  /** True when the live source failed and these are the last good numbers. */
  stale: boolean;
  warnings: string[];
  /** Saved per-account card & source configuration (PG-057). */
  prefs?: NochePricePrefsDto;
  /** Full catalog of built-in + custom sources with enabled flags (PG-057). */
  sources?: NochePriceSourceInfo[];
  /** True when prefs differ from the default set of cards/sources. */
  customized?: boolean;
}

export interface NocheWatchSnapshotItem {
  title: string;
  priceToman: number;
  source: string;
  url: string;
  meta?: string;
}

export interface NocheWatchDto {
  id: string;
  domain: NocheDomain;
  title: string;
  query: NocheShoppingQuery | NocheTravelQuery | NocheDivarQuery;
  notifyOnChange: boolean;
  targetPriceToman: number | null;
  refreshIntervalHours: number;
  refreshIntervalMinutes: number;
  paused: boolean;
  lowestPriceToman: number | null;
  previousLowestPriceToman: number | null;
  resultCount: number;
  topItems: NocheWatchSnapshotItem[];
  lastStatus: NocheWatchStatus;
  lastError: string | null;
  lastCheckedAt: string | null;
  lastNotifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Natural-language request for Noocheh's own AI step (PG-044). The model turns it into a clean shopping or
 * travel query, or one short clarifying question; raw user text never reaches Digikala, Torob or Alibaba.
 */
export const nocheUnderstandSchema = z.object({
  text: z.string().check(z.trim(), z.minLength(1), z.maxLength(600)),
  /** The open tab, a hint only. */
  domain: z.optional(z.enum(NOCHE_TABS)),
});
export type NocheUnderstandInput = z.infer<typeof nocheUnderstandSchema>;

export type NocheUnderstanding =
  | { kind: 'shopping'; summary: string; shopping: NocheShoppingQuery }
  | {
      kind: 'travel';
      summary: string;
      travel: NocheTravelQuery;
      /** Last day when the user asked for several days (PG-049); `travel.date` is the first. */
      dateTo?: string;
      /** Shown when the range was cut to MAX_NOCHE_TRAVEL_RANGE_DAYS. */
      note?: string;
    }
  | {
      kind: 'stays';
      summary: string;
      stays: NocheStaysQuery;
      includeWeather?: boolean;
    }
  | { kind: 'divar'; summary: string; divar: NocheDivarQuery }
  | { kind: 'prices'; summary: string; ids?: NochePriceId[] }
  | { kind: 'borderless'; summary: string; prompt: string }
  | { kind: 'clarify'; question: string; domain?: NocheTab }
  | { kind: 'unsupported'; message: string };

/** Most personal suggestions shown above the Noocheh box (PG-050). */
export const MAX_NOCHE_SUGGESTIONS = 5;

/**
 * One personal suggestion, built only from this user's own saved searches (PG-050).
 * `text` goes into the Noocheh box as a new request; nothing is sent or watched by itself.
 */
export interface NocheSuggestion {
  id: string;
  domain: NocheTab;
  text: string;
  /** Short Persian line on why, e.g. «سه بار این هفته گشتی». */
  reason: string;
  /** Original search, with travel dates moved forward when needed, usable without AI. */
  search?: Extract<
    NocheUnderstanding,
    { kind: 'shopping' | 'travel' | 'divar' | 'stays' | 'prices' }
  >;
}

export interface NocheSuggestionsResult {
  /** Empty for a user with no saved searches: the page then shows no suggestions at all. */
  suggestions: NocheSuggestion[];
  /** Saved searches of this user. */
  historyCount: number;
  /** 'ai' when our model ranked and phrased them, 'history' for the plain fallback. */
  source: 'ai' | 'history' | 'none';
}

/**
 * HTTPS hosts that Noocheh may open inside its in-app preview iframe (PG-053).
 * Both the browser preview and the API header probe enforce this allowlist.
 */
export const NOCHE_PREVIEW_HOSTS = [
  'digikala.com',
  'torob.com',
  'alibaba.ir',
  'divar.ir',
  'jabama.com',
  'jajiga.com',
  'tgju.org',
  'bonbast.com',
  'alanchand.com',
  'priceto.day',
] as const;

/** Normalized URL when it is an https page on an allowlisted Noocheh host, else null. */
export function nochePreviewUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'https:' ||
      parsed.port ||
      parsed.username ||
      parsed.password
    )
      return null;
    const host = parsed.hostname.toLowerCase();
    return NOCHE_PREVIEW_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

/** Groups preview diagnostics by the source's domain. */
export function nochePreviewHost(
  url: string | null | undefined,
): string | null {
  const safe = nochePreviewUrl(url);
  if (!safe) return null;
  const host = new URL(safe).hostname;
  return (
    NOCHE_PREVIEW_HOSTS.find(
      (source) => host === source || host.endsWith(`.${source}`),
    ) ?? null
  );
}

export const nochePreviewCheckSchema = z.object({
  url: z.string().check(z.trim(), z.minLength(1), z.maxLength(2000)),
});
export type NochePreviewCheckInput = z.infer<typeof nochePreviewCheckSchema>;

export type NochePreviewBlockReason = 'x-frame-options' | 'csp-frame-ancestors';

export type NochePreviewCheckResult = { host: string } & (
  | { status: 'no-block-observed' }
  | { status: 'blocked'; reason: NochePreviewBlockReason }
  | { status: 'unknown'; reason: 'unavailable' | 'redirect' | 'http-status' }
);
