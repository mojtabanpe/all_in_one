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

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  async search(
    input: NocheShoppingQuery,
    options?: { force?: boolean },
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
            `Noche ${source} search failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          warnings.push(
            `دریافت نتایج از ${label} موقتاً با اختلال یا محدودیت مواجه شد.`,
          );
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
    if (query.sort === 'cheapest') params.set('sort', '20');
    if (query.minPriceToman !== undefined) {
      params.set('price[min]', String(query.minPriceToman * 10));
    }
    if (query.maxPriceToman !== undefined) {
      params.set('price[max]', String(query.maxPriceToman * 10));
    }

    const response = await this.fetchFn(
      `https://api.digikala.com/v1/search/?${params.toString()}`,
      {
        headers: {
          ...DEFAULT_HEADERS,
          Origin: 'https://www.digikala.com',
          Referer: 'https://www.digikala.com/',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      throw new Error(`Digikala HTTP ${response.status}`);
    }
    const payload = (await parseJsonSafe(response)) as {
      data?: { products?: DigikalaProductRaw[] };
    };
    const products = payload?.data?.products;
    if (!Array.isArray(products)) {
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
      throw new Error(`Torob HTTP ${response.status}`);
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
