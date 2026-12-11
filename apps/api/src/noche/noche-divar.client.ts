import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type {
  NocheDivarItem,
  NocheDivarQuery,
  NocheDivarResult,
} from '@all-in-one/shared/schemas';
import { normalizeCityKey } from './iran-cities';
import { NocheCache } from './noche-cache';
import {
  describeError,
  failureWarning,
  NOCHE_FETCH,
  type NocheFetchFn,
  UpstreamHttpError,
} from './noche-shopping.client';

/**
 * Divar (divar.ir) classifieds, read-only (PG-047): the same public JSON API
 * the website uses. No login, no seller phone numbers.
 */
const DIVAR_SEARCH_URL = 'https://api.divar.ir/v8/postlist/w/search';
const DIVAR_CITIES_URL = 'https://api.divar.ir/v8/places/cities';
const DIVAR_POST_URL = 'https://divar.ir/v/';

const SEARCH_CACHE_TTL_MS = 15 * 60_000;
const CITIES_CACHE_TTL_MS = 24 * 3_600_000;
const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_LIMIT = 10;
const LABEL = 'دیوار';

const HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

export interface DivarCity {
  id: number;
  name: string;
  slug: string;
}

export type DivarCityMatch =
  | { status: 'ok'; city: DivarCity }
  | { status: 'ambiguous'; options: DivarCity[] }
  | { status: 'unknown' }
  | { status: 'unavailable' };

/** One short Persian line for a city that is not a clean match. */
export function divarCityMessage(match: DivarCityMatch, typed: string): string {
  switch (match.status) {
    case 'ambiguous':
      return `منظورت کدام است: ${match.options
        .slice(0, 4)
        .map((c) => c.name)
        .join('، ')}؟`;
    case 'unknown':
      return `شهر «${typed}» را در دیوار پیدا نکردم؛ نامش را دقیق‌تر بنویس.`;
    case 'unavailable':
      return 'فهرست شهرهای دیوار فعلاً در دسترس نیست؛ کمی بعد دوباره امتحان کن.';
    default:
      return '';
  }
}

interface DivarPostRow {
  widget_type?: string;
  data?: {
    title?: string;
    token?: string;
    image_url?: string;
    top_description_text?: string;
    middle_description_text?: string;
    bottom_description_text?: string;
    action?: { payload?: { token?: string } };
  };
}

@Injectable()
export class NocheDivarClient {
  private readonly logger = new Logger(NocheDivarClient.name);
  private readonly fetchFn: NocheFetchFn;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  /** Matches a typed city against Divar's own city list (cached for a day). */
  async resolveCity(typed: string): Promise<DivarCityMatch> {
    let cities: DivarCity[];
    try {
      cities = await this.cities();
    } catch (error) {
      this.logger.warn(`Divar city list failed: ${describeError(error)}`);
      return { status: 'unavailable' };
    }
    return matchDivarCity(cities, typed);
  }

  async search(
    input: NocheDivarQuery,
    options?: { force?: boolean; maxAgeMs?: number },
  ): Promise<NocheDivarResult> {
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), 20);
    const query: NocheDivarQuery = {
      query: input.query.trim(),
      city: input.city.trim(),
      ...(input.category ? { category: input.category } : {}),
      ...(input.minPriceToman !== undefined
        ? { minPriceToman: input.minPriceToman }
        : {}),
      ...(input.maxPriceToman !== undefined
        ? { maxPriceToman: input.maxPriceToman }
        : {}),
      limit,
    };
    const fetchedAt = new Date().toISOString();

    const match = await this.resolveCity(query.city);
    if (match.status !== 'ok') {
      return {
        query,
        cityName: query.city,
        items: [],
        lowestPriceToman: null,
        cached: false,
        warnings: [divarCityMessage(match, query.city)],
        fetchedAt,
      };
    }
    const city = match.city;

    const key = `divar:${JSON.stringify({
      q: query.query.toLowerCase(),
      c: city.id,
      cat: query.category ?? null,
      min: query.minPriceToman ?? null,
      max: query.maxPriceToman ?? null,
      limit,
    })}`;

    const { value, cached } = await this.cache.getOrFetch(
      key,
      SEARCH_CACHE_TTL_MS,
      async (): Promise<Omit<NocheDivarResult, 'cached'>> => {
        try {
          const items = (await this.fetchPosts(query, city.id)).slice(0, limit);
          return {
            query,
            cityName: city.name,
            items,
            lowestPriceToman: lowestPrice(items),
            warnings: [],
            fetchedAt: new Date().toISOString(),
          };
        } catch (error) {
          this.logger.warn(
            `Noche divar search failed: ${describeError(error)}`,
          );
          return {
            query,
            cityName: city.name,
            items: [],
            lowestPriceToman: null,
            warnings: [failureWarning(LABEL, error)],
            fetchedAt: new Date().toISOString(),
          };
        }
      },
      {
        force: options?.force,
        maxAgeMs: options?.maxAgeMs,
        cacheIf: (res) => res.warnings.length === 0,
      },
    );
    return { ...value, cached };
  }

  private async cities(): Promise<DivarCity[]> {
    const { value } = await this.cache.getOrFetch(
      'divar:cities',
      CITIES_CACHE_TTL_MS,
      async () => {
        const res = await this.fetchFn(DIVAR_CITIES_URL, {
          headers: HEADERS,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) throw new UpstreamHttpError('Divar cities', res.status);
        const body = (await res.json()) as {
          cities?: { id?: number; name?: string; slug?: string }[];
        };
        const list = (body.cities ?? [])
          .filter(
            (c): c is DivarCity =>
              typeof c.id === 'number' &&
              typeof c.name === 'string' &&
              typeof c.slug === 'string',
          )
          .map(({ id, name, slug }) => ({ id, name, slug }));
        if (!list.length) throw new Error('Divar cities: empty list');
        return list;
      },
    );
    return value;
  }

  private async fetchPosts(
    query: NocheDivarQuery,
    cityId: number,
  ): Promise<NocheDivarItem[]> {
    const formData: Record<string, unknown> = {};
    if (query.category) {
      formData['category'] = { str: { value: query.category } };
    }
    if (
      query.minPriceToman !== undefined ||
      query.maxPriceToman !== undefined
    ) {
      formData['price'] = {
        number_range: {
          ...(query.minPriceToman !== undefined
            ? { minimum: String(query.minPriceToman) }
            : {}),
          ...(query.maxPriceToman !== undefined
            ? { maximum: String(query.maxPriceToman) }
            : {}),
        },
      };
    }
    const res = await this.fetchFn(DIVAR_SEARCH_URL, {
      method: 'POST',
      headers: { ...HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city_ids: [String(cityId)],
        search_data: {
          form_data: { data: formData },
          query: query.query,
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new UpstreamHttpError('Divar', res.status);
    const body = (await res.json()) as { list_widgets?: DivarPostRow[] };
    return parseDivarPosts(body.list_widgets ?? []);
  }
}

/** Exact name or slug first, then a single partial match; several matches ask. */
export function matchDivarCity(
  cities: DivarCity[],
  typed: string,
): DivarCityMatch {
  const key = normalizeCityKey(typed).replace(/^شهر /, '');
  if (!key) return { status: 'unknown' };
  const exact = cities.filter(
    (c) => normalizeCityKey(c.name) === key || c.slug.toLowerCase() === key,
  );
  if (exact.length === 1) return { status: 'ok', city: exact[0] };
  if (exact.length > 1) return { status: 'ambiguous', options: exact };
  const partial = cities.filter((c) => normalizeCityKey(c.name).includes(key));
  if (partial.length === 1) return { status: 'ok', city: partial[0] };
  if (partial.length > 1) return { status: 'ambiguous', options: partial };
  return { status: 'unknown' };
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** «۳,۹۹۵,۰۰۰,۰۰۰ تومان» → 3995000000; anything without a number → undefined. */
export function parseTomanText(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const latin = text.replace(/[۰-۹٠-٩]/g, (d) => {
    const p = PERSIAN_DIGITS.indexOf(d);
    return String(p >= 0 ? p : ARABIC_DIGITS.indexOf(d));
  });
  if (!/تومان/.test(latin)) return undefined;
  const digits = latin.match(/[\d,٬]+/)?.[0]?.replace(/[,٬]/g, '');
  if (!digits) return undefined;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function parseDivarPosts(widgets: DivarPostRow[]): NocheDivarItem[] {
  const items: NocheDivarItem[] = [];
  for (const widget of widgets) {
    if (widget.widget_type !== 'POST_ROW' || !widget.data) continue;
    const d = widget.data;
    const token = d.token ?? d.action?.payload?.token;
    const title = d.title?.trim();
    if (!token || !title) continue;
    const top = d.top_description_text?.trim() || undefined;
    const middle = d.middle_description_text?.trim() || undefined;
    const isRental = !!top && top.startsWith('ودیعه');
    const middlePrice = parseTomanText(middle);
    // Sale price in the middle line; rentals put the deposit on top.
    const priceToman = isRental ? parseTomanText(top) : middlePrice;
    const priceText = isRental
      ? [top, middle].filter(Boolean).join(' · ')
      : middle;
    items.push({
      id: token,
      title,
      ...(priceToman !== undefined ? { priceToman } : {}),
      ...(priceText ? { priceText } : {}),
      ...(!isRental && top ? { detail: top } : {}),
      ...(d.bottom_description_text?.trim()
        ? { placeText: d.bottom_description_text.trim() }
        : {}),
      ...(d.image_url?.startsWith('https://') ? { imageUrl: d.image_url } : {}),
      url: `${DIVAR_POST_URL}${encodeURIComponent(token)}`,
    });
  }
  return items;
}

function lowestPrice(items: NocheDivarItem[]): number | null {
  const prices = items
    .map((i) => i.priceToman)
    .filter((p): p is number => typeof p === 'number');
  return prices.length ? Math.min(...prices) : null;
}
