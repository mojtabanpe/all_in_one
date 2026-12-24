import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type {
  NocheDivarItem,
  NocheDivarPersonalFilter,
  NocheDivarQuery,
  NocheDivarResult,
} from '@all-in-one/shared/schemas';
import { normalizeCityKey } from './iran-cities';
import { NocheCache } from './noche-cache';
import {
  attributeSummaryFa,
  filterAndRankProducts,
  hasProductAttributes,
  normalizeSearchText,
  type NocheProductAttributes,
} from './noche-product-attributes';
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
/** Per-category filter form, the same one divar.ir renders (PG-062). */
const DIVAR_FILTERS_URL = 'https://api.divar.ir/v8/postlist/w/filters';
const DIVAR_POST_URL = 'https://divar.ir/v/';

const SEARCH_CACHE_TTL_MS = 15 * 60_000;
const CITIES_CACHE_TTL_MS = 24 * 3_600_000;
const FILTERS_CACHE_TTL_MS = 24 * 3_600_000;
const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_LIMIT = 10;
const LABEL = 'دیوار';
/** Option key of «آگهی‌دهنده: شخصی» in Divar's advertiser filters. */
const PERSONAL_OPTION = 'personal';

export const DIVAR_PERSONAL_UNSUPPORTED_WARNING =
  'دیوار برای این جست‌وجو فیلتر «آگهی‌دهنده» ندارد؛ این نتایج آگهی‌های شخصی و غیرشخصی را با هم نشان می‌دهند. یک دستهٔ مشخص مثل خودرو سواری، آپارتمان یا موبایل را انتخاب کن.';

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

/** One Divar search page plus the category Divar actually searched in. */
interface DivarSearchPage {
  items: NocheDivarItem[];
  /** Effective category (Divar may narrow a plain search, e.g. «پژو ۲۰۶» → `light`). */
  category?: string;
  /** The category and its parents from Divar's breadcrumb, e.g. light, cars, vehicles. */
  lineage: string[];
  /** Divar echoed the advertiser filter back in the search it ran. */
  personalEchoed: boolean;
}

interface DivarFormData {
  data?: Record<
    string,
    { str?: { value?: string }; repeated_string?: { value?: string[] } }
  >;
}

interface DivarSearchBody {
  list_widgets?: DivarPostRow[];
  search_data?: { form_data?: DivarFormData };
  seo_details?: {
    bread_crumb?: { search_data?: { form_data?: DivarFormData } }[];
  };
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
    options?: {
      force?: boolean;
      maxAgeMs?: number;
      attributes?: NocheProductAttributes;
    },
  ): Promise<NocheDivarResult> {
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), 20);
    const attributes = hasProductAttributes(options?.attributes)
      ? options?.attributes
      : undefined;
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
      ...(input.personalOnly ? { personalOnly: true } : {}),
    };
    const personalOnly = query.personalOnly === true;
    const fetchedAt = new Date().toISOString();

    const match = await this.resolveCity(query.city);
    if (match.status !== 'ok') {
      return {
        query,
        cityName: query.city,
        ...(personalOnly
          ? { personalFilter: { status: 'unavailable' as const } }
          : {}),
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
      p: personalOnly,
      attrs: attributes ?? null,
    })}`;

    const { value, cached } = await this.cache.getOrFetch(
      key,
      SEARCH_CACHE_TTL_MS,
      async (): Promise<Omit<NocheDivarResult, 'cached'>> => {
        try {
          const extraFilters = await this.attributeFilters(
            query.category,
            city.id,
            attributes,
          );
          if (personalOnly) {
            const { page, personalFilter } = await this.fetchPersonal(
              query,
              city.id,
              extraFilters,
            );
            const refined = refineDivarItems(page.items, query, attributes);
            const items = refined.items.slice(0, limit);
            const warnings = [
              ...(personalFilter.status === 'applied'
                ? []
                : [DIVAR_PERSONAL_UNSUPPORTED_WARNING]),
              ...refined.warnings,
            ];
            return {
              query,
              cityName: city.name,
              personalFilter,
              items,
              lowestPriceToman: lowestPrice(items),
              warnings,
              fetchedAt: new Date().toISOString(),
            };
          }
          const page = await this.fetchPage(query, city.id, { extraFilters });
          const refined = refineDivarItems(page.items, query, attributes);
          const items = refined.items.slice(0, limit);
          return {
            query,
            cityName: city.name,
            items,
            lowestPriceToman: lowestPrice(items),
            warnings: refined.warnings,
            fetchedAt: new Date().toISOString(),
          };
        } catch (error) {
          this.logger.warn(
            `Noche divar search failed: ${describeError(error)}`,
          );
          return {
            query,
            cityName: city.name,
            ...(personalOnly
              ? { personalFilter: { status: 'unavailable' as const } }
              : {}),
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
        // An unsupported advertiser filter is a stable answer; real failures are not cached.
        cacheIf: (res) =>
          res.personalFilter?.status !== 'unavailable' &&
          res.warnings.every(
            (w) =>
              w === DIVAR_PERSONAL_UNSUPPORTED_WARNING ||
              w.startsWith('در دیوار آگهی‌ای با معیار'),
          ),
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

  /**
   * PG-062: Divar's own advertiser filter («آگهی‌دهنده: شخصی»). Its key differs
   * per category (`business-type` for cars and property, `goods-business-type`
   * for goods) and some categories have none, so it is read from Divar's filter
   * form instead of guessed. When the chosen category has no such filter, the
   * narrower category Divar itself picks for the text is used, but only if it
   * lies under the chosen one. Otherwise the items come back unfiltered and
   * marked `unsupported`.
   */
  private async fetchPersonal(
    query: NocheDivarQuery,
    cityId: number,
    extraFilters?: Record<string, unknown>,
  ): Promise<{
    page: DivarSearchPage;
    personalFilter: NocheDivarPersonalFilter;
  }> {
    const first = await this.fetchPage(query, cityId, { extraFilters });
    let category = first.category;
    let key = category ? await this.personalFilterKey(category, cityId) : null;

    if (!key && query.category) {
      const guess = await this.fetchPage(query, cityId, {
        category: null,
        extraFilters,
      });
      if (guess.category && guess.lineage.includes(query.category)) {
        const guessKey = await this.personalFilterKey(guess.category, cityId);
        if (guessKey) {
          category = guess.category;
          key = guessKey;
        }
      }
    }

    if (!key || !category) {
      return {
        page: first,
        personalFilter: {
          status: 'unsupported',
          ...(category ? { category } : {}),
        },
      };
    }

    const filtered = await this.fetchPage(query, cityId, {
      category,
      personalKey: key,
      extraFilters,
    });
    if (!filtered.personalEchoed || filtered.category !== category) {
      return {
        page: first,
        personalFilter: { status: 'unsupported', category },
      };
    }
    return { page: filtered, personalFilter: { status: 'applied', category } };
  }

  /** Fetches and caches a category's filter form from Divar (reused for advertiser & attribute filters). */
  private async categoryFilterForm(
    category: string,
    cityId: number,
  ): Promise<unknown> {
    const { value } = await this.cache.getOrFetch(
      `divar:filter-form:${category}`,
      FILTERS_CACHE_TTL_MS,
      async () => {
        const res = await this.fetchFn(DIVAR_FILTERS_URL, {
          method: 'POST',
          headers: { ...HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            city_ids: [String(cityId)],
            data: {
              form_data: { data: { category: { str: { value: category } } } },
            },
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) throw new UpstreamHttpError('Divar filters', res.status);
        return (await res.json()) as unknown;
      },
    );
    return value;
  }

  /** Reads Divar's per-category filter form to map requested attributes (e.g. minimum RAM) when supported. */
  private async attributeFilters(
    category: string | undefined,
    cityId: number,
    attributes: NocheProductAttributes | undefined,
  ): Promise<Record<string, unknown> | undefined> {
    if (!category || !attributes?.minRamGb) return undefined;
    try {
      const form = await this.categoryFilterForm(category, cityId);
      const ramKeys = findRamFilterKeys(form, attributes.minRamGb);
      if (!ramKeys.length) return undefined;
      return { ram_memory: { repeated_string: { value: ramKeys } } };
    } catch (error) {
      this.logger.warn(
        `Divar attribute filters skipped for ${category}: ${describeError(error)}`,
      );
      return undefined;
    }
  }

  /** The advertiser filter key of a category, or null when Divar has none (cached a day). */
  private async personalFilterKey(
    category: string,
    cityId: number,
  ): Promise<string | null> {
    const form = await this.categoryFilterForm(category, cityId);
    return findPersonalFilterKey(form);
  }

  private async fetchPage(
    query: NocheDivarQuery,
    cityId: number,
    options: {
      category?: string | null;
      personalKey?: string;
      extraFilters?: Record<string, unknown>;
    } = {},
  ): Promise<DivarSearchPage> {
    const formData: Record<string, unknown> = {
      ...(options.extraFilters ?? {}),
    };
    const category =
      options.category === undefined ? query.category : options.category;
    if (category) {
      formData['category'] = { str: { value: category } };
    }
    if (options.personalKey) {
      formData[options.personalKey] = {
        repeated_string: { value: [PERSONAL_OPTION] },
      };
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
    const body = (await res.json()) as DivarSearchBody;
    return parseDivarSearchPage(body, options.personalKey);
  }
}

function categoryOf(form: DivarFormData | undefined): string | undefined {
  const value = form?.data?.['category']?.str?.value;
  return value && value !== 'ROOT' ? value : undefined;
}

export function parseDivarSearchPage(
  body: DivarSearchBody,
  personalKey?: string,
): DivarSearchPage {
  const category = categoryOf(body.search_data?.form_data);
  const lineage = (body.seo_details?.bread_crumb ?? [])
    .map((crumb) => categoryOf(crumb.search_data?.form_data))
    .filter((c): c is string => !!c);
  const echoed = personalKey
    ? body.search_data?.form_data?.data?.[personalKey]?.repeated_string?.value
    : undefined;
  return {
    items: parseDivarPosts(body.list_widgets ?? []),
    ...(category ? { category } : {}),
    lineage:
      category && !lineage.includes(category)
        ? [category, ...lineage]
        : lineage,
    personalEchoed:
      !!echoed && echoed.length === 1 && echoed[0] === PERSONAL_OPTION,
  };
}

/**
 * Finds the multi-select advertiser field («آگهی‌دهنده» / «نوع آگهی‌دهنده») that
 * offers `personal` in Divar's filter form; null when the category has none.
 */
export function findPersonalFilterKey(form: unknown): string | null {
  let found: string | null = null;
  const walk = (node: unknown): void => {
    if (found || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const obj = node as Record<string, unknown>;
    const field = obj['field'] as { key?: unknown; type?: unknown } | undefined;
    if (
      field &&
      typeof field.key === 'string' &&
      /(^|-)business-type$/.test(field.key) &&
      field.type === 'repeated_string' &&
      hasOption(obj, PERSONAL_OPTION)
    ) {
      found = field.key;
      return;
    }
    Object.values(obj).forEach(walk);
  };
  walk(form);
  return found;
}

/** Extracts `ram_memory` option keys from Divar's filter form whose RAM GB is >= `minRamGb`. */
export function findRamFilterKeys(form: unknown, minRamGb: number): string[] {
  const keys: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const obj = node as Record<string, unknown>;
    const field = obj['field'] as { key?: unknown; type?: unknown } | undefined;
    if (field?.key === 'ram_memory' && field.type === 'repeated_string') {
      collectOptionKeys(obj, keys);
      return;
    }
    Object.values(obj).forEach(walk);
  };
  walk(form);
  return [...new Set(keys)].filter((key) => {
    const match = normalizeSearchText(key).match(/(\d{1,3})\s*(?:گیگ|gb)/i);
    if (!match) return false;
    const gb = Number(match[1]);
    return Number.isFinite(gb) && gb >= minRamGb;
  });
}

function collectOptionKeys(node: unknown, out: string[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((entry) => collectOptionKeys(entry, out));
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj['key'] === 'string' && typeof obj['title'] === 'string') {
    out.push(obj['key']);
  }
  Object.entries(obj).forEach(([k, v]) => {
    if (k !== 'field') collectOptionKeys(v, out);
  });
}

function refineDivarItems(
  raw: NocheDivarItem[],
  query: NocheDivarQuery,
  attributes?: NocheProductAttributes,
): { items: NocheDivarItem[]; warnings: string[] } {
  const inRange = raw.filter((item) => {
    if (item.priceToman === undefined) return true;
    if (
      query.minPriceToman !== undefined &&
      item.priceToman < query.minPriceToman
    )
      return false;
    if (
      query.maxPriceToman !== undefined &&
      item.priceToman > query.maxPriceToman
    )
      return false;
    return true;
  });

  if (!attributes) return { items: inRange, warnings: [] };
  const filtered = filterAndRankProducts(inRange, attributes, 'cheapest');
  const warnings =
    filtered.items.length === 0 && filtered.excludedCount > 0
      ? [
          `در دیوار آگهی‌ای با معیار «${attributeSummaryFa(attributes)}» در این بازه پیدا نشد.`,
        ]
      : [];
  return { items: filtered.items, warnings };
}

function hasOption(node: unknown, key: string): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some((n) => hasOption(n, key));
  const obj = node as Record<string, unknown>;
  if (obj['key'] === key && typeof obj['title'] === 'string') return true;
  return Object.entries(obj).some(
    ([k, v]) => k !== 'field' && hasOption(v, key),
  );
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
