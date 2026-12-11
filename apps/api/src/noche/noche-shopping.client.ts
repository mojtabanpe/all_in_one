import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type {
  NocheShoppingItem,
  NocheShoppingQuery,
  NocheShoppingResult,
  NocheShoppingSource,
} from '@all-in-one/shared/schemas';
import { NocheCache } from './noche-cache';

export const NOCHE_FETCH = Symbol('NOCHE_FETCH');
export type NocheFetchFn = typeof fetch;

const SHOPPING_CACHE_TTL_MS = 30 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_LIMIT = 8;
/**
 * Digikala's product search (PG-046). The old `/v1/search/` endpoint now
 * answers 404; the web shop uses this discovery endpoint instead.
 */
const DIGIKALA_SEARCH_URL = 'https://api.digikala.com/discovery/api/v2/search';
/** Digikala sort ids (from the site's sort options): 20 = cheapest. */
const DIGIKALA_SORT_CHEAPEST = '20';
/**
 * DigiCDN answers a cookie-less request with a 307 back to the same URL plus a
 * `digicdn_cookie`. fetch() keeps no cookies, so following that redirect
 * loops until "redirect count exceeded". We follow redirects by hand and
 * replay the cookies; a few hops are enough.
 */
const MAX_EDGE_REDIRECTS = 3;

const DEFAULT_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

interface DigikalaProductRaw {
  id?: number | string;
  title_fa?: string;
  title_en?: string;
  status?: string;
  url?: { uri?: string };
  images?: { main?: { url?: string[] } };
  rating?: { rate?: number };
  default_variant?: {
    price?: { selling_price?: number; rrp_price?: number };
  };
}

interface TorobProductRaw {
  random_key?: string;
  name1?: string;
  name2?: string;
  price?: number;
  price_text?: string;
  shop_text?: string;
  image_url?: string;
  web_client_absolute_url?: string;
  stock_status?: string;
}

@Injectable()
export class NocheShoppingClient {
  private readonly logger = new Logger(NocheShoppingClient.name);
  private readonly fetchFn: NocheFetchFn;
  /** Edge cookies (e.g. digicdn_cookie) for Digikala, reused across searches. */
  private readonly digikalaCookies = new Map<string, string>();

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  async search(
    input: NocheShoppingQuery,
    options?: { force?: boolean; maxAgeMs?: number },
  ): Promise<NocheShoppingResult> {
    const sources: NocheShoppingSource[] =
      input.sources && input.sources.length
        ? [...new Set(input.sources)]
        : ['digikala', 'torob'];
    const sort = input.sort ?? 'cheapest';
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), 10);
    const normalizedQuery: NocheShoppingQuery = {
      query: input.query.trim(),
      ...(input.minPriceToman !== undefined
        ? { minPriceToman: input.minPriceToman }
        : {}),
      ...(input.maxPriceToman !== undefined
        ? { maxPriceToman: input.maxPriceToman }
        : {}),
      sources,
      sort,
      limit,
    };

    const cacheKey = `shopping:${JSON.stringify({
      q: normalizedQuery.query.toLowerCase(),
      min: normalizedQuery.minPriceToman ?? null,
      max: normalizedQuery.maxPriceToman ?? null,
      sources: [...sources].sort(),
      sort,
      limit,
    })}`;

    const { value, cached } = await this.cache.getOrFetch(
      cacheKey,
      SHOPPING_CACHE_TTL_MS,
      async () => this.fetchAll(normalizedQuery, sources, sort, limit),
      {
        force: options?.force,
        maxAgeMs: options?.maxAgeMs,
        // Avoid caching complete outages where both sources failed with zero items.
        cacheIf: (res) => res.items.length > 0 || res.warnings.length === 0,
      },
    );

    return { ...value, cached };
  }

  private async fetchAll(
    query: NocheShoppingQuery,
    sources: NocheShoppingSource[],
    sort: 'relevance' | 'cheapest',
    limit: number,
  ): Promise<Omit<NocheShoppingResult, 'cached'>> {
    const warnings: string[] = [];
    const results = await Promise.all(
      sources.map(async (source) => {
        try {
          return source === 'digikala'
            ? await this.fetchDigikala(query)
            : await this.fetchTorob(query);
        } catch (error) {
          const label = source === 'digikala' ? 'دیجی‌کالا' : 'ترب';
          this.logger.warn(
            `Noche ${source} search failed: ${describeError(error)}`,
          );
          warnings.push(failureWarning(label, error));
          return [] as NocheShoppingItem[];
        }
      }),
    );

    const filtered = results.flat().filter((item) => {
      if (item.priceToman <= 0) return false;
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

    const ordered =
      sort === 'cheapest'
        ? [...filtered].sort((a, b) => a.priceToman - b.priceToman)
        : interleaveBySource(filtered);

    const items = ordered.slice(0, limit);
    const lowestPriceToman = items.length
      ? Math.min(...items.map((i) => i.priceToman))
      : null;

    return {
      query,
      items,
      lowestPriceToman,
      warnings,
      fetchedAt: new Date().toISOString(),
    };
  }

  private async fetchDigikala(
    query: NocheShoppingQuery,
  ): Promise<NocheShoppingItem[]> {
    const params = new URLSearchParams({
      q: query.query,
      page: '1',
      has_selling_stock: '1',
    });
    if (query.sort === 'cheapest') params.set('sort', DIGIKALA_SORT_CHEAPEST);
    if (query.minPriceToman !== undefined) {
      params.set('price[min]', String(query.minPriceToman * 10));
    }
    if (query.maxPriceToman !== undefined) {
      params.set('price[max]', String(query.maxPriceToman * 10));
    }

    const response = await this.fetchDigikalaWithEdgeCookies(
      `${DIGIKALA_SEARCH_URL}?${params.toString()}`,
      {
        ...DEFAULT_HEADERS,
        Origin: 'https://www.digikala.com',
        Referer: 'https://www.digikala.com/',
      },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new UpstreamHttpError('Digikala', response.status);
    }
    const payload = await parseJsonSafe(response);
    const products = extractDigikalaProducts(payload);
    if (!products) {
      throw new Error('Digikala unexpected response shape');
    }

    const items: NocheShoppingItem[] = [];
    for (const raw of products) {
      const rial = raw.default_variant?.price?.selling_price;
      if (typeof rial !== 'number' || rial <= 0) continue;
      const title = (raw.title_fa || raw.title_en || '').trim();
      if (!title) continue;
      const uri = raw.url?.uri?.trim();
      const id = String(raw.id ?? '');
      const url = uri
        ? uri.startsWith('http')
          ? uri
          : `https://www.digikala.com${uri.startsWith('/') ? uri : `/${uri}`}`
        : id
          ? `https://www.digikala.com/product/dkp-${id}/`
          : 'https://www.digikala.com/';
      const rating =
        typeof raw.rating?.rate === 'number' && raw.rating.rate > 0
          ? Math.round((raw.rating.rate / 20) * 10) / 10
          : undefined;
      items.push({
        id: `dk-${id || items.length}`,
        source: 'digikala',
        title,
        priceToman: Math.round(rial / 10),
        url,
        imageUrl: raw.images?.main?.url?.[0],
        rating,
        inStock: raw.status !== 'out_of_stock',
      });
    }
    return items;
  }

  /**
   * Fetches a Digikala URL, following DigiCDN's cookie redirect by hand
   * (redirect: 'manual') and replaying the cookies it sets.
   */
  private async fetchDigikalaWithEdgeCookies(
    url: string,
    headers: Record<string, string>,
  ): Promise<Response> {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let current = url;
    for (let hop = 0; hop <= MAX_EDGE_REDIRECTS; hop++) {
      const cookie = [...this.digikalaCookies]
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');
      const response = await this.fetchFn(current, {
        headers: cookie ? { ...headers, Cookie: cookie } : headers,
        redirect: 'manual',
        signal,
      });
      for (const [name, value] of readSetCookies(response.headers)) {
        this.digikalaCookies.set(name, value);
      }
      if (response.status < 300 || response.status >= 400) return response;

      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!location) {
        throw new UpstreamHttpError('Digikala', response.status, 'no Location');
      }
      current = new URL(location, current).toString();
    }
    // The edge keeps redirecting even with its cookies: start fresh next time.
    this.digikalaCookies.clear();
    throw new Error(
      `Digikala redirect loop: edge cookie challenge not satisfied after ${MAX_EDGE_REDIRECTS} redirects`,
    );
  }

  private async fetchTorob(
    query: NocheShoppingQuery,
  ): Promise<NocheShoppingItem[]> {
    const params = new URLSearchParams({
      q: query.query,
      page: '0',
      size: '12',
    });
    if (query.sort === 'cheapest') params.set('sort', 'price');
    if (query.minPriceToman !== undefined) {
      params.set('price__gt', String(query.minPriceToman));
    }
    if (query.maxPriceToman !== undefined) {
      params.set('price__lt', String(query.maxPriceToman));
    }

    const response = await this.fetchFn(
      `https://api.torob.com/v4/base-product/search/?${params.toString()}`,
      {
        headers: {
          ...DEFAULT_HEADERS,
          Origin: 'https://torob.com',
          Referer: 'https://torob.com/',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      throw new UpstreamHttpError('Torob', response.status);
    }
    const payload = (await parseJsonSafe(response)) as {
      results?: TorobProductRaw[];
    };
    const results = payload?.results;
    if (!Array.isArray(results)) {
      throw new Error('Torob unexpected response shape');
    }

    const items: NocheShoppingItem[] = [];
    for (const raw of results) {
      const price = typeof raw.price === 'number' ? Math.round(raw.price) : 0;
      if (price <= 0) continue;
      const title = (raw.name1 || raw.name2 || '').trim();
      if (!title) continue;
      const key = raw.random_key?.trim() ?? String(items.length);
      const path = raw.web_client_absolute_url?.trim();
      const url = path
        ? path.startsWith('http')
          ? path
          : `https://torob.com${path.startsWith('/') ? path : `/${path}`}`
        : `https://torob.com/p/${key}/`;
      items.push({
        id: `tr-${key}`,
        source: 'torob',
        title,
        priceToman: price,
        url,
        imageUrl: raw.image_url,
        shopText: raw.shop_text?.trim() || undefined,
        inStock: raw.stock_status !== 'out_of_stock',
      });
    }
    return items;
  }
}

export class UpstreamHttpError extends Error {
  constructor(
    source: string,
    readonly status: number,
    detail?: string,
  ) {
    super(`${source} HTTP ${status}${detail ? ` (${detail})` : ''}`);
    this.name = 'UpstreamHttpError';
  }
}

/** Log text with the underlying cause (fetch hides it in `error.cause`). */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause;
  const causeText =
    cause instanceof Error
      ? `${cause.name}: ${cause.message}`
      : cause !== undefined
        ? String(cause)
        : '';
  return `${error.name}: ${error.message}${causeText ? ` [cause: ${causeText}]` : ''}`;
}

/** User-facing warning that says what kind of failure happened. */
export function failureWarning(label: string, error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return `${label} به‌موقع جواب نداد؛ کمی بعد دوباره امتحان کن.`;
  }
  if (error instanceof UpstreamHttpError) {
    if (error.status === 403 || error.status === 429 || error.status === 490) {
      return `${label} فعلاً درخواست‌های ما را محدود کرده است (کد ${error.status}).`;
    }
    return `${label} پاسخ نامعتبر داد (کد ${error.status}).`;
  }
  return `دریافت نتایج از ${label} موقتاً با اختلال مواجه شد.`;
}

function readSetCookies(headers: Headers): [string, string][] {
  const raw =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : (headers.get('set-cookie')?.split(/,(?=\s*[^;,=\s]+=)/) ?? []);
  const out: [string, string][] = [];
  for (const line of raw) {
    const pair = line.split(';', 1)[0]?.trim() ?? '';
    const eq = pair.indexOf('=');
    if (eq > 0) out.push([pair.slice(0, eq), pair.slice(eq + 1)]);
  }
  return out;
}

/**
 * Products from the discovery search (`data.widgets[].data.widgets[]` with
 * `type: 'product'`), or the legacy `data.products` list. Null when the shape
 * is unknown.
 */
function extractDigikalaProducts(
  payload: unknown,
): DigikalaProductRaw[] | null {
  const data = (payload as { data?: unknown } | null)?.data as
    { products?: unknown; widgets?: unknown } | undefined;
  if (Array.isArray(data?.products)) {
    return data.products as DigikalaProductRaw[];
  }
  if (!Array.isArray(data?.widgets)) return null;

  const products: DigikalaProductRaw[] = [];
  const walk = (widgets: unknown[], depth: number) => {
    for (const widget of widgets) {
      const w = widget as { type?: string; data?: { widgets?: unknown } };
      if (w?.type === 'product' && w.data) {
        products.push(w.data as DigikalaProductRaw);
      } else if (depth < 3 && Array.isArray(w?.data?.widgets)) {
        walk(w.data.widgets, depth + 1);
      }
    }
  };
  walk(data.widgets, 0);
  return products;
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Upstream returned non-JSON response');
  }
}

function interleaveBySource(items: NocheShoppingItem[]): NocheShoppingItem[] {
  const digikala = items.filter((i) => i.source === 'digikala');
  const torob = items.filter((i) => i.source === 'torob');
  const out: NocheShoppingItem[] = [];
  const max = Math.max(digikala.length, torob.length);
  for (let i = 0; i < max; i++) {
    if (digikala[i]) out.push(digikala[i]);
    if (torob[i]) out.push(torob[i]);
  }
  return out;
}
