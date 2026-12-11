import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  fetch as undiciFetch,
  type RequestInfo as UndiciRequestInfo,
  type RequestInit as UndiciRequestInit,
} from 'undici';
import { proxyAgent } from '@all-in-one/api/ai';
import {
  NOCHE_PRICE_SOURCE_CATALOG,
  type NochePriceAdapterId,
  type NochePriceId,
  type NochePriceItem,
  type NochePricePrefsDto,
  type NochePriceSourceInfo,
  type NochePricesResult,
} from '@all-in-one/shared/schemas';
import { NocheCache } from './noche-cache';
import { isPricePrefsCustomized } from './noche-price-prefs.service';
import {
  describeError,
  failureWarning,
  NOCHE_FETCH,
  type NocheFetchFn,
  UpstreamHttpError,
} from './noche-shopping.client';

/** Optional test/override token for the proxied fetch used by Bonbast & AlanChand. */
export const NOCHE_PROXY_FETCH = Symbol('NOCHE_PROXY_FETCH');

/** Sources whose outbound requests must route through the server's local HTTP proxy (PG-058). */
export const NOCHE_PROXIED_PRICE_SOURCES: ReadonlySet<NochePriceAdapterId> =
  new Set<NochePriceAdapterId>(['bonbast', 'alanchand']);

export function normalizeHttpProxyUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export function createNocheProxyFetch(proxyUrl: string): NocheFetchFn {
  const dispatcher = proxyAgent(proxyUrl);
  return (input, init) =>
    undiciFetch(input as UndiciRequestInfo, {
      ...(init as UndiciRequestInit),
      dispatcher,
    }) as unknown as Promise<Response>;
}

function sanitizeLogText(text: string): string {
  return text.replace(/(https?:\/\/)[^/\s@]+@/gi, '$1<redacted>@');
}

/**
 * Gold, coin and currency rates (PG-047 & PG-057).
 * Supports live fetching from TGJU, Bonbast, AlanChand (الان چند) and PriceToDay,
 * with per-source caching, stale fallback and error isolation across sources.
 */
const TGJU_URL = 'https://call1.tgju.org/ajax.json';
const TGJU_PAGE = 'https://www.tgju.org/';
const BONBAST_PAGE = 'https://www.bonbast.com/';
const BONBAST_JSON_URL = 'https://www.bonbast.com/json';
const ALANCHAND_CURRENCIES_URL = 'https://alanchand.com/currencies-price';
const ALANCHAND_GOLD_URL = 'https://alanchand.com/gold-price';
const PRICETODAY_USD_URL = 'https://api.priceto.day/v1/latest/irr/usd';
const PRICETODAY_PAGE = 'https://priceto.day/';

const CACHE_TTL_MS = 2 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const PROXY_REQUEST_TIMEOUT_MS = 12_000;

const HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const HTML_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8',
  'User-Agent': HEADERS['User-Agent'],
};

interface PriceDef {
  id: NochePriceId;
  tgjuKey: string;
  bonbastKey?: string;
  alanchandKey?: string;
  label: string;
  unit: 'toman' | 'usd';
}

/** Order here is the default display order. TGJU quotes Rial; Bonbast & AlanChand quote Toman. */
export const NOCHE_PRICE_DEFS: readonly PriceDef[] = [
  {
    id: 'usd',
    tgjuKey: 'price_dollar_rl',
    bonbastKey: 'usd1',
    alanchandKey: 'c.usd',
    label: 'دلار آزاد',
    unit: 'toman',
  },
  {
    id: 'eur',
    tgjuKey: 'price_eur',
    bonbastKey: 'eur1',
    alanchandKey: 'c.eur',
    label: 'یورو',
    unit: 'toman',
  },
  {
    id: 'coin_emami',
    tgjuKey: 'sekee',
    bonbastKey: 'emami1',
    alanchandKey: 'g.sekkeh',
    label: 'سکه امامی',
    unit: 'toman',
  },
  {
    id: 'coin_bahar',
    tgjuKey: 'sekeb',
    bonbastKey: 'azadi1',
    alanchandKey: 'g.bahar',
    label: 'سکه بهار آزادی',
    unit: 'toman',
  },
  {
    id: 'coin_half',
    tgjuKey: 'nim',
    bonbastKey: 'azadi1_2',
    alanchandKey: 'g.nim',
    label: 'نیم سکه',
    unit: 'toman',
  },
  {
    id: 'coin_quarter',
    tgjuKey: 'rob',
    bonbastKey: 'azadi1_4',
    alanchandKey: 'g.rob',
    label: 'ربع سکه',
    unit: 'toman',
  },
  {
    id: 'coin_gram',
    tgjuKey: 'gerami',
    bonbastKey: 'azadi1g',
    alanchandKey: 'g.sek',
    label: 'سکه گرمی',
    unit: 'toman',
  },
  {
    id: 'gold_18k',
    tgjuKey: 'geram18',
    bonbastKey: 'gol18',
    alanchandKey: 'g.18ayar',
    label: 'طلای ۱۸ عیار (هر گرم)',
    unit: 'toman',
  },
  {
    id: 'gold_24k',
    tgjuKey: 'geram24',
    label: 'طلای ۲۴ عیار (هر گرم)',
    unit: 'toman',
  },
  {
    id: 'gold_mesghal',
    tgjuKey: 'mesghal',
    bonbastKey: 'mithqal',
    alanchandKey: 'g.abshodeh',
    label: 'مثقال طلا',
    unit: 'toman',
  },
  {
    id: 'gold_ounce',
    tgjuKey: 'ons',
    bonbastKey: 'ounce',
    alanchandKey: 'g.usd_xau',
    label: 'انس جهانی طلا',
    unit: 'usd',
  },
];

const DEF_BY_ID = new Map(NOCHE_PRICE_DEFS.map((def) => [def.id, def]));
const SOURCE_META_BY_ID = new Map(
  NOCHE_PRICE_SOURCE_CATALOG.map((meta) => [meta.id, meta]),
);

interface TgjuEntry {
  p?: string;
  d?: string;
  dp?: number | string;
  dt?: string;
  ts?: string;
  t?: string;
}

type Fresh = Omit<NochePricesResult, 'cached' | 'stale'>;

interface SourceFetchOutcome {
  itemsById: Map<NochePriceId, NochePriceItem>;
  fetchedAt?: string;
  cached: boolean;
  stale: boolean;
  warning?: string;
}

@Injectable()
export class NochePricesClient {
  private readonly logger = new Logger(NochePricesClient.name);
  private readonly fetchFn: NocheFetchFn;
  /** Routed through NOCHE_PROXY_URL (or SMTP_PROXY_URL fallback) for Bonbast & AlanChand. */
  private readonly proxiedFetchFn: NocheFetchFn;
  private readonly usingProxy: boolean;
  /** Last complete answer for legacy latest(), shown stale when every source fails. */
  private lastGood: Fresh | null = null;
  /** Per-source last good snapshot, so one failing source degrades gracefully on its own. */
  private readonly lastGoodBySource = new Map<
    NochePriceAdapterId,
    { items: NochePriceItem[]; fetchedAt: string }
  >();

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
    @Optional() config?: ConfigService,
    @Optional() @Inject(NOCHE_PROXY_FETCH) proxyFetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
    const proxyUrl =
      normalizeHttpProxyUrl(config?.get<string>('NOCHE_PROXY_URL')) ??
      normalizeHttpProxyUrl(config?.get<string>('SMTP_PROXY_URL'));
    if (proxyFetchFn) {
      this.proxiedFetchFn = proxyFetchFn;
      this.usingProxy = true;
    } else if (proxyUrl) {
      this.proxiedFetchFn = createNocheProxyFetch(proxyUrl);
      this.usingProxy = true;
    } else {
      this.proxiedFetchFn = this.fetchFn;
      this.usingProxy = false;
    }
  }

  /** Legacy single-feed latest() kept for MCP tools and backward compatibility. */
  async latest(options?: { force?: boolean }): Promise<NochePricesResult> {
    const { value, cached } = await this.cache.getOrFetch(
      'prices:latest',
      CACHE_TTL_MS,
      () => this.fetchFresh(),
      { force: options?.force, cacheIf: (v) => v !== null },
    );
    if (value) return { ...value, cached, stale: false };

    if (this.lastGood) {
      return {
        ...this.lastGood,
        cached: true,
        stale: true,
        warnings: [
          'منبع قیمت‌ها فعلاً جواب نمی‌دهد؛ آخرین قیمت‌های دریافت‌شده با زمانشان نمایش داده شده است.',
        ],
      };
    }
    return {
      items: [],
      source: 'tgju.org',
      sourceUrl: TGJU_PAGE,
      cached: false,
      stale: false,
      warnings: [
        'قیمت طلا و ارز فعلاً از هیچ منبعی دریافت نشد؛ کمی بعد دوباره امتحان کن.',
      ],
    };
  }

  /**
   * Per-account customisable prices (PG-057): fetches only the distinct live
   * adapters referenced by the user's cards in parallel and isolates failures.
   */
  async latestForPrefs(
    prefs: NochePricePrefsDto,
    sources: NochePriceSourceInfo[],
    options?: { force?: boolean },
  ): Promise<NochePricesResult> {
    const sourceById = new Map(sources.map((src) => [src.id, src]));
    const adaptersNeeded = new Set<NochePriceAdapterId>();
    for (const card of prefs.cards) {
      const info = sourceById.get(card.sourceId);
      if (info && info.adapter !== 'link') {
        adaptersNeeded.add(info.adapter);
      }
    }

    const outcomes = new Map<NochePriceAdapterId, SourceFetchOutcome>();
    await Promise.all(
      [...adaptersNeeded].map(async (adapter) => {
        outcomes.set(adapter, await this.fetchAdapterCached(adapter, options));
      }),
    );

    const items: NochePriceItem[] = [];
    const warnings: string[] = [];
    const usedLabels: string[] = [];
    let primaryUrl = TGJU_PAGE;
    let anyCached = false;
    let anyStale = false;
    let latestFetchedAt: string | undefined;

    for (const card of prefs.cards) {
      const def = DEF_BY_ID.get(card.id);
      if (!def) continue;
      const info =
        sourceById.get(card.sourceId) ?? sourceById.get('tgju') ?? sources[0];
      const sourceLabel = info?.shortLabel ?? 'TGJU';
      const sourceUrl = info?.url ?? TGJU_PAGE;
      const sourceId = info?.id ?? 'tgju';

      if (!usedLabels.includes(sourceLabel)) {
        usedLabels.push(sourceLabel);
        if (usedLabels.length === 1) primaryUrl = sourceUrl;
      }

      if (!info || info.adapter === 'link') {
        items.push({
          id: def.id,
          label: def.label,
          value: 0,
          unit: def.unit,
          change: 0,
          changePercent: 0,
          direction: 'flat',
          sourceId,
          sourceLabel,
          sourceUrl,
          unavailable: true,
          note: 'برای مشاهدهٔ نرخ به منبع مراجعه کنید.',
        });
        continue;
      }

      const outcome = outcomes.get(info.adapter);
      const matched = outcome?.itemsById.get(def.id);
      if (outcome && matched) {
        if (outcome.cached) anyCached = true;
        if (outcome.stale) anyStale = true;
        if (
          outcome.fetchedAt &&
          (!latestFetchedAt || outcome.fetchedAt > latestFetchedAt)
        ) {
          latestFetchedAt = outcome.fetchedAt;
        }
        items.push({
          ...matched,
          fetchedAt: outcome.fetchedAt,
          sourceId,
          sourceLabel,
          sourceUrl,
          ...(outcome.stale ? { note: 'آخرین نرخ ذخیره‌شدهٔ این منبع' } : {}),
        });
      } else {
        const supportsAsset = info.supportedIds.includes(def.id);
        items.push({
          id: def.id,
          label: def.label,
          value: 0,
          unit: def.unit,
          change: 0,
          changePercent: 0,
          direction: 'flat',
          sourceId,
          sourceLabel,
          sourceUrl,
          unavailable: true,
          note: supportsAsset
            ? 'دریافت نرخ از این منبع الان ممکن نشد.'
            : `${sourceLabel} نرخ این دارایی را ارائه نمی‌دهد.`,
        });
      }
    }

    for (const outcome of outcomes.values()) {
      if (outcome.warning && !warnings.includes(outcome.warning)) {
        warnings.push(outcome.warning);
      }
    }

    return {
      items,
      source: usedLabels.length ? usedLabels.join('، ') : 'tgju.org',
      sourceUrl: primaryUrl,
      fetchedAt: latestFetchedAt,
      cached: anyCached,
      stale: anyStale,
      warnings,
      prefs,
      sources,
      customized: isPricePrefsCustomized(prefs),
    };
  }

  private async fetchAdapterCached(
    sourceId: NochePriceAdapterId,
    options?: { force?: boolean },
  ): Promise<SourceFetchOutcome> {
    const label = SOURCE_META_BY_ID.get(sourceId)?.label ?? sourceId;
    let lastError: unknown = null;
    const { value, cached } = await this.cache.getOrFetch(
      `prices:source:${sourceId}`,
      CACHE_TTL_MS,
      async () => {
        try {
          const items = await this.fetchByAdapter(sourceId);
          if (!items.length) return null;
          const snapshot = { items, fetchedAt: new Date().toISOString() };
          this.lastGoodBySource.set(sourceId, snapshot);
          return snapshot;
        } catch (error) {
          lastError = error;
          const route =
            this.usingProxy && NOCHE_PROXIED_PRICE_SOURCES.has(sourceId)
              ? 'proxy'
              : 'direct';
          this.logger.warn(
            `Noche prices ${sourceId} failed (${route}): ${sanitizeLogText(describeError(error))}`,
          );
          return null;
        }
      },
      { force: options?.force, cacheIf: (v) => v !== null },
    );

    if (value) {
      return {
        itemsById: new Map(value.items.map((item) => [item.id, item])),
        fetchedAt: value.fetchedAt,
        cached,
        stale: false,
      };
    }

    const fallback = this.lastGoodBySource.get(sourceId);
    if (fallback) {
      return {
        itemsById: new Map(fallback.items.map((item) => [item.id, item])),
        fetchedAt: fallback.fetchedAt,
        cached: true,
        stale: true,
        warning: `منبع «${label}» الان پاسخ نداد؛ آخرین نرخ دریافت‌شده نمایش داده شد.`,
      };
    }

    return {
      itemsById: new Map(),
      cached: false,
      stale: false,
      warning: lastError
        ? failureWarning(label, lastError)
        : `منبع «${label}» نرخی برنگرداند.`,
    };
  }

  private async fetchByAdapter(
    sourceId: NochePriceAdapterId,
  ): Promise<NochePriceItem[]> {
    switch (sourceId) {
      case 'tgju':
        return this.fetchTgju();
      case 'bonbast':
        return this.fetchBonbast();
      case 'alanchand':
        return this.fetchAlanchand();
      case 'pricetoday':
        return [await this.fetchPricetodayUsd()];
    }
  }

  /** null when no source gave any number (so nothing is cached). */
  private async fetchFresh(): Promise<Fresh | null> {
    const warnings: string[] = [];
    try {
      const items = await this.fetchTgju();
      if (items.length) {
        const fresh: Fresh = {
          items,
          source: 'tgju.org',
          sourceUrl: TGJU_PAGE,
          fetchedAt: new Date().toISOString(),
          warnings: [],
        };
        this.lastGood = fresh;
        return fresh;
      }
      warnings.push('منبع اصلی (tgju.org) قیمتی برنگرداند.');
    } catch (error) {
      this.logger.warn(`Noche prices TGJU failed: ${describeError(error)}`);
      warnings.push(failureWarning('منبع اصلی (tgju.org)', error));
    }

    try {
      const usd = await this.fetchPricetodayUsd();
      return {
        items: [usd],
        source: 'priceto.day',
        sourceUrl: PRICETODAY_PAGE,
        fetchedAt: new Date().toISOString(),
        warnings: [
          ...warnings,
          'فقط قیمت دلار از منبع پشتیبان (priceto.day) آمد؛ طلا و سکه فعلاً در دسترس نیست.',
        ],
      };
    } catch (error) {
      this.logger.warn(
        `Noche prices priceto.day failed: ${describeError(error)}`,
      );
      return null;
    }
  }

  private async fetchTgju(): Promise<NochePriceItem[]> {
    const res = await this.fetchFn(TGJU_URL, {
      headers: HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new UpstreamHttpError('TGJU', res.status);
    const body = (await res.json()) as {
      current?: Record<string, TgjuEntry>;
    };
    return parseTgju(body.current ?? {});
  }

  private async fetchBonbast(): Promise<NochePriceItem[]> {
    const pageRes = await this.proxiedFetchFn(BONBAST_PAGE, {
      headers: HTML_HEADERS,
      signal: AbortSignal.timeout(PROXY_REQUEST_TIMEOUT_MS),
    });
    if (!pageRes.ok) throw new UpstreamHttpError('Bonbast', pageRes.status);
    const html = await pageRes.text();
    const paramMatch = /param["']?\s*:\s*["']([^"']+)["']/.exec(html);
    if (!paramMatch?.[1]) {
      throw new Error('Bonbast: missing param token');
    }
    const cookieHeader = extractCookieHeader(pageRes.headers);
    const jsonRes = await this.proxiedFetchFn(BONBAST_JSON_URL, {
      method: 'POST',
      headers: {
        ...HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Referer: BONBAST_PAGE,
        Origin: 'https://www.bonbast.com',
        'X-Requested-With': 'XMLHttpRequest',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: new URLSearchParams({ param: paramMatch[1] }).toString(),
      signal: AbortSignal.timeout(PROXY_REQUEST_TIMEOUT_MS),
    });
    if (!jsonRes.ok) throw new UpstreamHttpError('Bonbast', jsonRes.status);
    const data = (await jsonRes.json()) as Record<string, unknown>;
    return parseBonbast(data);
  }

  private async fetchAlanchand(): Promise<NochePriceItem[]> {
    const [currencies, gold] = await Promise.allSettled([
      this.fetchHtml(
        ALANCHAND_CURRENCIES_URL,
        'AlanChand',
        this.proxiedFetchFn,
        PROXY_REQUEST_TIMEOUT_MS,
      ),
      this.fetchHtml(
        ALANCHAND_GOLD_URL,
        'AlanChand',
        this.proxiedFetchFn,
        PROXY_REQUEST_TIMEOUT_MS,
      ),
    ]);
    const currenciesHtml =
      currencies.status === 'fulfilled' ? currencies.value : '';
    const goldHtml = gold.status === 'fulfilled' ? gold.value : '';
    if (!currenciesHtml && !goldHtml) {
      const reason =
        currencies.status === 'rejected'
          ? currencies.reason
          : gold.status === 'rejected'
            ? gold.reason
            : new Error('AlanChand: empty response');
      throw reason;
    }
    return parseAlanchand(currenciesHtml, goldHtml);
  }

  private async fetchHtml(
    url: string,
    provider: string,
    fetchImpl: NocheFetchFn = this.fetchFn,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<string> {
    const res = await fetchImpl(url, {
      headers: HTML_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new UpstreamHttpError(provider, res.status);
    return res.text();
  }

  private async fetchPricetodayUsd(): Promise<NochePriceItem> {
    const res = await this.fetchFn(PRICETODAY_USD_URL, {
      headers: HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new UpstreamHttpError('priceto.day', res.status);
    const body = (await res.json()) as {
      success?: boolean;
      price?: number;
      time?: string;
    };
    if (!body.success || typeof body.price !== 'number' || body.price <= 0) {
      throw new Error('priceto.day: no USD price');
    }
    const updatedAt = zonedIso(body.time);
    return {
      id: 'usd',
      label: 'دلار آزاد',
      value: Math.round(body.price / 10),
      unit: 'toman',
      change: 0,
      changePercent: 0,
      direction: 'flat',
      changeReported: false,
      ...(updatedAt ? { updatedAt } : {}),
    };
  }
}

function extractCookieHeader(headers: Headers): string {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  const rawList =
    typeof getSetCookie === 'function'
      ? getSetCookie.call(headers)
      : headers.get('set-cookie')
        ? [headers.get('set-cookie') as string]
        : [];
  return rawList
    .map((line) => line.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

function normalizeDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u2212−]/g, '-')
    .replace(/[٬,]/g, '')
    .replace(/٫/g, '.')
    .replace(/[%٪]/g, '')
    .trim();
}

function num(text: string | number | unknown): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (typeof text !== 'string' || !text.trim()) return null;
  const value = Number(normalizeDigits(text));
  return Number.isFinite(value) ? value : null;
}

function zonedIso(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      value,
    )
  ) {
    return undefined;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Date(timestamp).toISOString()
    : undefined;
}

function sourceTime(
  value: unknown,
  offset: 'Z' | '+03:30',
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().replace(' ', 'T');
  return (
    zonedIso(normalized) ??
    (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalized)
      ? zonedIso(normalized + offset)
      : undefined)
  );
}

export function parseTgju(
  current: Record<string, TgjuEntry>,
): NochePriceItem[] {
  const items: NochePriceItem[] = [];
  for (const def of NOCHE_PRICE_DEFS) {
    const entry = current[def.tgjuKey];
    const raw = num(entry?.p);
    if (!entry || raw === null || raw <= 0) continue;
    // Rial → Toman for local prices; the ounce is already US dollars.
    const scale = def.unit === 'toman' ? 10 : 1;
    const round = (v: number) =>
      def.unit === 'toman' ? Math.round(v / scale) : Math.round(v * 100) / 100;
    const change = Math.abs(num(entry.d) ?? 0);
    const direction: NochePriceItem['direction'] =
      change === 0
        ? 'flat'
        : entry.dt === 'low'
          ? 'down'
          : entry.dt === 'high'
            ? 'up'
            : 'flat';
    const sign = direction === 'down' ? -1 : 1;
    const updatedAt = sourceTime(entry.ts, '+03:30');
    // TGJU sets ts to local midnight when its visible timestamp is a trading date.
    const updatedAtDateOnly =
      entry.ts?.endsWith(' 00:00:00') &&
      !/^\d{2}:\d{2}(?::\d{2})?$/.test(normalizeDigits(entry.t ?? ''));
    items.push({
      id: def.id,
      label: def.label,
      value: round(raw),
      unit: def.unit,
      change: sign * round(change),
      changePercent: sign * Math.abs(num(entry.dp) ?? 0),
      direction,
      ...(updatedAt
        ? { updatedAt, ...(updatedAtDateOnly ? { updatedAtDateOnly } : {}) }
        : {}),
    });
  }
  return items;
}

/** Parses Bonbast's `/json` payload (values are already in Toman, ounce in USD). */
export function parseBonbast(data: Record<string, unknown>): NochePriceItem[] {
  // Bonbast labels its unzoned last_modified field as UTC.
  const modified = data['last_modified'];
  const date =
    typeof modified === 'string' &&
    /^[a-z]+ \d{1,2}, \d{4} \d{2}:\d{2}(?::\d{2})?$/i.test(modified)
      ? new Date(modified + ' UTC')
      : null;
  const updatedAt =
    sourceTime(modified, 'Z') ??
    (date && Number.isFinite(date.getTime()) ? date.toISOString() : undefined);

  const items: NochePriceItem[] = [];
  for (const def of NOCHE_PRICE_DEFS) {
    if (!def.bonbastKey) continue;
    const raw = num(data[def.bonbastKey]);
    if (raw === null || raw <= 0) continue;
    const value =
      def.unit === 'toman' ? Math.round(raw) : Math.round(raw * 100) / 100;
    items.push({
      id: def.id,
      label: def.label,
      value,
      unit: def.unit,
      change: 0,
      changePercent: 0,
      direction: 'flat',
      changeReported: false,
      ...(updatedAt ? { updatedAt } : {}),
    });
  }
  return items;
}

/** Parses AlanChand (`alanchand.com`) `data-live` attributes from currencies & gold HTML. */
export function parseAlanchand(
  currenciesHtml: string,
  goldHtml: string,
): NochePriceItem[] {
  const values = new Map<
    string,
    { s?: number; p?: number; updatedAt?: string }
  >();
  const scan = (html: string) => {
    // The currency and gold pages each report the freshness of their own quotes.
    const updatedAt = zonedIso(
      /<time\b[^>]*\bdatetime="([^"]+)"/i.exec(html)?.[1],
    );
    const regex =
      /data-live="([^"]+)"[^>]*data-f="([sp])"[^>]*>([^<]+)<|data-f="([sp])"[^>]*data-live="([^"]+)"[^>]*>([^<]+)</g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(html)) !== null) {
      const key = match[1] ?? match[5];
      const field = (match[2] ?? match[4]) as 's' | 'p';
      const parsed = num(match[3] ?? match[6]);
      if (!key || parsed === null) continue;
      const entry = values.get(key) ?? {};
      if (entry[field] === undefined) {
        entry[field] = parsed;
        if (field === 's') entry.updatedAt = updatedAt;
      }
      values.set(key, entry);
    }
  };
  scan(currenciesHtml);
  scan(goldHtml);

  const items: NochePriceItem[] = [];
  for (const def of NOCHE_PRICE_DEFS) {
    if (!def.alanchandKey) continue;
    const entry = values.get(def.alanchandKey);
    if (!entry || entry.s === undefined || entry.s <= 0) continue;
    const value =
      def.unit === 'toman'
        ? Math.round(entry.s)
        : Math.round(entry.s * 100) / 100;
    const pct = entry.p ?? 0;
    const direction: NochePriceItem['direction'] =
      pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
    const estimatedChange =
      pct !== 0
        ? def.unit === 'toman'
          ? Math.round((value * pct) / 100)
          : Math.round(((value * pct) / 100) * 100) / 100
        : 0;
    items.push({
      id: def.id,
      label: def.label,
      value,
      unit: def.unit,
      change: estimatedChange,
      changePercent: pct,
      direction,
      ...(entry.p === undefined ? { changeReported: false } : {}),
      ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
    });
  }
  return items;
}
