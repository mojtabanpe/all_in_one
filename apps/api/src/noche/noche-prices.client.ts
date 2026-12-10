import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type {
  NochePriceId,
  NochePriceItem,
  NochePricesResult,
} from '@all-in-one/shared/schemas';
import { NocheCache } from './noche-cache';
import {
  describeError,
  failureWarning,
  NOCHE_FETCH,
  type NocheFetchFn,
  UpstreamHttpError,
} from './noche-shopping.client';

/**
 * Gold, coin and currency rates (PG-047). Main source: TGJU's public market
 * feed (the numbers on tgju.org). Backup for the dollar only: priceto.day.
 * When both fail, the last good numbers are shown with their real time.
 */
const TGJU_URL = 'https://call1.tgju.org/ajax.json';
const TGJU_PAGE = 'https://www.tgju.org/';
const PRICETODAY_USD_URL = 'https://api.priceto.day/v1/latest/irr/usd';
const PRICETODAY_PAGE = 'https://priceto.day/';

const CACHE_TTL_MS = 2 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

const HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

interface PriceDef {
  id: NochePriceId;
  tgjuKey: string;
  label: string;
  unit: 'toman' | 'usd';
}

/** Order here is the display order. TGJU quotes Rial; we show Toman. */
export const NOCHE_PRICE_DEFS: readonly PriceDef[] = [
  { id: 'usd', tgjuKey: 'price_dollar_rl', label: 'دلار آزاد', unit: 'toman' },
  { id: 'eur', tgjuKey: 'price_eur', label: 'یورو', unit: 'toman' },
  { id: 'coin_emami', tgjuKey: 'sekee', label: 'سکه امامی', unit: 'toman' },
  {
    id: 'coin_bahar',
    tgjuKey: 'sekeb',
    label: 'سکه بهار آزادی',
    unit: 'toman',
  },
  { id: 'coin_half', tgjuKey: 'nim', label: 'نیم سکه', unit: 'toman' },
  { id: 'coin_quarter', tgjuKey: 'rob', label: 'ربع سکه', unit: 'toman' },
  { id: 'coin_gram', tgjuKey: 'gerami', label: 'سکه گرمی', unit: 'toman' },
  {
    id: 'gold_18k',
    tgjuKey: 'geram18',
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
    label: 'مثقال طلا',
    unit: 'toman',
  },
  { id: 'gold_ounce', tgjuKey: 'ons', label: 'انس جهانی طلا', unit: 'usd' },
];

interface TgjuEntry {
  p?: string;
  d?: string;
  dp?: number | string;
  dt?: string;
  ts?: string;
}

type Fresh = Omit<NochePricesResult, 'cached' | 'stale'>;

@Injectable()
export class NochePricesClient {
  private readonly logger = new Logger(NochePricesClient.name);
  private readonly fetchFn: NocheFetchFn;
  /** Last complete answer, shown (marked stale) when every source fails. */
  private lastGood: Fresh | null = null;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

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
      fetchedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      warnings: [
        'قیمت طلا و ارز فعلاً از هیچ منبعی دریافت نشد؛ کمی بعد دوباره امتحان کن.',
      ],
    };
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
    return {
      id: 'usd',
      label: 'دلار آزاد',
      value: Math.round(body.price / 10),
      unit: 'toman',
      change: 0,
      changePercent: 0,
      direction: 'flat',
      ...(body.time ? { updatedAt: body.time } : {}),
    };
  }
}

function num(text: string | number | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  if (!text) return null;
  const value = Number(text.replace(/,/g, ''));
  return Number.isFinite(value) ? value : null;
}

/** "2026-12-10 14:30:00" (Tehran time) → ISO. */
function tehranIso(ts: string | undefined): string | undefined {
  if (!ts || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ts))
    return undefined;
  const date = new Date(`${ts.replace(' ', 'T')}+03:30`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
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
    const updatedAt = tehranIso(entry.ts);
    items.push({
      id: def.id,
      label: def.label,
      value: round(raw),
      unit: def.unit,
      change: sign * round(change),
      changePercent: sign * Math.abs(num(entry.dp) ?? 0),
      direction,
      ...(updatedAt ? { updatedAt } : {}),
    });
  }
  return items;
}
