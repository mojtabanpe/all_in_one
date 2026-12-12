import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  NOCHE_STAY_SOURCES,
  type NocheStayItem,
  type NocheStaySource,
  type NocheStaysQuery,
  type NocheStaysResult,
} from '@all-in-one/shared/schemas';
import { isoToJalaliSlug, normalizeCityKey } from './iran-cities';
import { NocheCache } from './noche-cache';
import { NOCHE_FETCH, type NocheFetchFn } from './noche-shopping.client';

const STAYS_CACHE_TTL_MS = 15 * 60_000;
const PLACE_CACHE_TTL_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_LIMIT = 8;

const JABAMA_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Content-Type': 'application/json',
  Origin: 'https://www.jabama.com',
  Referer: 'https://www.jabama.com/',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const JAJIGA_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://www.jajiga.com',
  Referer: 'https://www.jajiga.com/',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const JAJIGA_IMAGE_BASE = 'https://storage.jajiga.com/public/pictures/medium/';

interface TourismPlace {
  nameFa: string;
  /** Jabama keyword slug, e.g. `city-kish` or `province-mazandaran`. */
  jabamaSlug: string;
  /** Jajiga search URL path, e.g. `/s/kish`. */
  jajigaPath: string;
  aliases: readonly string[];
}

/** Major Iranian tourist cities and regions for instant Jabama & Jajiga lookup. */
export const IRAN_TOURISM_PLACES: readonly TourismPlace[] = [
  {
    nameFa: 'کیش',
    jabamaSlug: 'city-kish',
    jajigaPath: '/s/kish',
    aliases: ['کیش', 'جزیره کیش', 'kish'],
  },
  {
    nameFa: 'قشم',
    jabamaSlug: 'city-qeshm',
    jajigaPath: '/s/qeshm',
    aliases: ['قشم', 'جزیره قشم', 'qeshm'],
  },
  {
    nameFa: 'رامسر',
    jabamaSlug: 'city-ramsar',
    jajigaPath: '/s/ramsar',
    aliases: ['رامسر', 'ramsar'],
  },
  {
    nameFa: 'ماسال',
    jabamaSlug: 'city-masal',
    jajigaPath: '/s/masal',
    aliases: ['ماسال', 'masal'],
  },
  {
    nameFa: 'شیراز',
    jabamaSlug: 'city-shiraz',
    jajigaPath: '/s/shiraz',
    aliases: ['شیراز', 'shiraz'],
  },
  {
    nameFa: 'اصفهان',
    jabamaSlug: 'city-isfahan',
    jajigaPath: '/s/isfahan',
    aliases: ['اصفهان', 'isfahan', 'esfahan'],
  },
  {
    nameFa: 'مشهد',
    jabamaSlug: 'city-mashhad',
    jajigaPath: '/s/mashhad',
    aliases: ['مشهد', 'mashhad'],
  },
  {
    nameFa: 'یزد',
    jabamaSlug: 'city-yazd',
    jajigaPath: '/s/yazd',
    aliases: ['یزد', 'yazd'],
  },
  {
    nameFa: 'تهران',
    jabamaSlug: 'city-tehran',
    jajigaPath: '/s/tehran',
    aliases: ['تهران', 'تهرون', 'tehran'],
  },
  {
    nameFa: 'رشت',
    jabamaSlug: 'city-rasht',
    jajigaPath: '/s/rasht',
    aliases: ['رشت', 'rasht'],
  },
  {
    nameFa: 'بندر انزلی',
    jabamaSlug: 'city-anzali',
    jajigaPath: '/s/bandaranzali',
    aliases: ['انزلی', 'بندر انزلی', 'بندرانزلی', 'anzali', 'bandar anzali'],
  },
  {
    nameFa: 'لاهیجان',
    jabamaSlug: 'city-lahijan',
    jajigaPath: '/s/lahijan',
    aliases: ['لاهیجان', 'lahijan'],
  },
  {
    nameFa: 'کردان',
    jabamaSlug: 'city-kordan',
    jajigaPath: '/s/kordan',
    aliases: ['کردان', 'kordan'],
  },
  {
    nameFa: 'کلاردشت',
    jabamaSlug: 'city-kelardasht',
    jajigaPath: '/s/kelardasht',
    aliases: ['کلاردشت', 'kelardasht'],
  },
  {
    nameFa: 'چالوس',
    jabamaSlug: 'city-chalus',
    jajigaPath: '/s/chalous',
    aliases: ['چالوس', 'chalus', 'chalous'],
  },
  {
    nameFa: 'نوشهر',
    jabamaSlug: 'city-nowshahr',
    jajigaPath: '/s/nowshahr',
    aliases: ['نوشهر', 'nowshahr'],
  },
  {
    nameFa: 'متل قو',
    jabamaSlug: 'city-salmanshahr',
    jajigaPath: '/s/motelghoo',
    aliases: ['متل قو', 'سلمانشهر', 'سلمان شهر', 'motelghoo', 'salmanshahr'],
  },
  {
    nameFa: 'محمودآباد',
    jabamaSlug: 'city-mahmoudabad',
    jajigaPath: '/s/mahmoodabad',
    aliases: ['محمودآباد', 'محمود آباد', 'mahmoodabad', 'mahmoudabad'],
  },
  {
    nameFa: 'بابلسر',
    jabamaSlug: 'city-babolsar',
    jajigaPath: '/s/babolsar',
    aliases: ['بابلسر', 'babolsar'],
  },
  {
    nameFa: 'نور',
    jabamaSlug: 'city-noor',
    jajigaPath: '/s/noor',
    aliases: ['نور', 'noor', 'nur'],
  },
  {
    nameFa: 'ساری',
    jabamaSlug: 'city-sari',
    jajigaPath: '/s/sari',
    aliases: ['ساری', 'sari'],
  },
  {
    nameFa: 'تنکابن',
    jabamaSlug: 'city-tonekabon',
    jajigaPath: '/s/tonekabon',
    aliases: ['تنکابن', 'شهسوار', 'tonekabon'],
  },
  {
    nameFa: 'فومن',
    jabamaSlug: 'city-fuman',
    jajigaPath: '/s/fuman',
    aliases: ['فومن', 'ماسوله', 'fuman'],
  },
  {
    nameFa: 'تبریز',
    jabamaSlug: 'city-tabriz',
    jajigaPath: '/s/tabriz',
    aliases: ['تبریز', 'tabriz'],
  },
  {
    nameFa: 'اردبیل',
    jabamaSlug: 'city-ardabil',
    jajigaPath: '/s/ardabil',
    aliases: ['اردبیل', 'ardabil'],
  },
  {
    nameFa: 'سرعین',
    jabamaSlug: 'city-sarein',
    jajigaPath: '/s/sarein',
    aliases: ['سرعین', 'sarein', 'sareyn'],
  },
  {
    nameFa: 'کاشان',
    jabamaSlug: 'city-kashan',
    jajigaPath: '/s/kashan',
    aliases: ['کاشان', 'kashan'],
  },
  {
    nameFa: 'همدان',
    jabamaSlug: 'city-hamadan',
    jajigaPath: '/s/hamedan',
    aliases: ['همدان', 'hamedan', 'hamadan'],
  },
  {
    nameFa: 'چابهار',
    jabamaSlug: 'city-chabahar',
    jajigaPath: '/s/chabahar',
    aliases: ['چابهار', 'chabahar'],
  },
  {
    nameFa: 'بندرعباس',
    jabamaSlug: 'city-bandarabbas',
    jajigaPath: '/s/bandarabbas',
    aliases: ['بندرعباس', 'بندر عباس', 'bandar abbas', 'bandarabbas'],
  },
  {
    nameFa: 'بوشهر',
    jabamaSlug: 'city-bushehr',
    jajigaPath: '/s/bushehr',
    aliases: ['بوشهر', 'bushehr'],
  },
  {
    nameFa: 'کرمان',
    jabamaSlug: 'city-kerman',
    jajigaPath: '/s/kerman',
    aliases: ['کرمان', 'kerman'],
  },
  {
    nameFa: 'اهواز',
    jabamaSlug: 'city-ahvaz',
    jajigaPath: '/s/ahvaz',
    aliases: ['اهواز', 'ahvaz', 'ahwaz'],
  },
  {
    nameFa: 'گرگان',
    jabamaSlug: 'city-gorgan',
    jajigaPath: '/s/gorgan',
    aliases: ['گرگان', 'gorgan'],
  },
  {
    nameFa: 'مازندران',
    jabamaSlug: 'province-mazandaran',
    jajigaPath: '/s/mazandaran',
    aliases: ['مازندران', 'شمال', 'mazandaran', 'north'],
  },
  {
    nameFa: 'گیلان',
    jabamaSlug: 'province-gilan',
    jajigaPath: '/s/gilan',
    aliases: ['گیلان', 'gilan', 'guilan'],
  },
];

interface JabamaItemRaw {
  id?: string;
  code?: number | string;
  name?: string;
  type?: string;
  image?: string;
  images?: string[];
  location?: { city?: string; province?: string };
  rate_review?: { score?: number; count?: number };
  capacity?: { base?: number; extra?: number };
  accommodationMetrics?: { bedroomsCount?: number };
  price?: {
    perNight?: number;
    discountedPrice?: number;
    mainPrice?: number;
    isDefaultDate?: boolean;
    text?: string;
  };
}

interface JajigaAutocompleteItem {
  id?: string;
  label?: string;
  sub_label?: string;
  type?: string;
  url?: string;
  rooms_count?: number;
}

interface JajigaRoomRaw {
  id?: number | string;
  title?: string;
  city_name?: string;
  province_name?: string;
  url?: string;
  room_number?: number;
  guest_number?: number;
  max_guest_number?: number;
  price?: number;
  rating?: { total?: number; count?: number };
  pictures?: { items?: { url?: string }[] };
}

/** Matches a typed city/region against the built-in Iranian tourism catalog. */
export function resolveTourismPlace(input: string): TourismPlace | null {
  const key = normalizeCityKey(input).replace(/^(شهر|استان|جزیره)\s+/, '');
  if (!key) return null;
  for (const place of IRAN_TOURISM_PLACES) {
    if (place.aliases.some((alias) => normalizeCityKey(alias) === key)) {
      return place;
    }
  }
  return null;
}

/** Converts YYYY-MM-DD to Jabama's numeric YYYYMMDD format. */
export function isoToJabamaDateNumber(iso?: string): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const n = Number(iso.replace(/-/g, ''));
  return Number.isInteger(n) ? n : null;
}

/**
 * Read-only Iranian tourism & accommodation search across Jabama (jabama.com) and Jajiga (jajiga.com).
 * No user login or booking mutations; returns villas, suites, eco-lodges and apartments with Toman prices
 * and direct booking links.
 */
@Injectable()
export class NocheStaysClient {
  private readonly logger = new Logger(NocheStaysClient.name);
  private readonly fetchFn: NocheFetchFn;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  async search(
    input: NocheStaysQuery,
    options?: { force?: boolean; maxAgeMs?: number },
  ): Promise<NocheStaysResult> {
    const cityRaw = input.city.trim();
    const sources: NocheStaySource[] = input.sources?.length
      ? ([...new Set(input.sources)] as NocheStaySource[])
      : [...NOCHE_STAY_SOURCES];
    const guests = Math.min(Math.max(input.guests ?? 2, 1), 20);
    const sort = input.sort ?? 'relevance';
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), 12);
    const checkIn = input.checkIn;
    const checkOut =
      input.checkOut && (!checkIn || input.checkOut > checkIn)
        ? input.checkOut
        : undefined;

    const normalizedQuery: NocheStaysQuery = {
      city: cityRaw,
      ...(checkIn ? { checkIn } : {}),
      ...(checkOut ? { checkOut } : {}),
      guests,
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

    const cacheKey = `stays:${JSON.stringify({
      city: normalizeCityKey(cityRaw),
      checkIn: checkIn ?? null,
      checkOut: checkOut ?? null,
      guests,
      min: input.minPriceToman ?? null,
      max: input.maxPriceToman ?? null,
      sources: [...sources].sort(),
      sort,
      limit,
    })}`;

    const { value, cached } = await this.cache.getOrFetch(
      cacheKey,
      STAYS_CACHE_TTL_MS,
      async () => this.fetchAll(normalizedQuery, sources, guests, sort, limit),
      {
        force: options?.force,
        maxAgeMs: options?.maxAgeMs,
        cacheIf: (res) => res.items.length > 0 || res.warnings.length === 0,
      },
    );

    return { ...value, cached };
  }

  private async fetchAll(
    query: NocheStaysQuery,
    sources: NocheStaySource[],
    guests: number,
    sort: 'relevance' | 'cheapest' | 'rating',
    limit: number,
  ): Promise<Omit<NocheStaysResult, 'cached'>> {
    const place = await this.resolvePlace(query.city);
    const checkInJalali = query.checkIn
      ? isoToJalaliSlug(query.checkIn)
      : undefined;
    const checkOutJalali = query.checkOut
      ? isoToJalaliSlug(query.checkOut)
      : undefined;

    if (!place) {
      return {
        query,
        cityName: query.city,
        checkInJalali,
        checkOutJalali,
        items: [],
        lowestPriceToman: null,
        warnings: [
          `مقصد «${query.city}» در جاباما و جاجیگا پیدا نشد؛ نام شهر را دقیق‌تر بنویس (مثلاً کیش، رامسر، ماسال یا شیراز).`,
        ],
        fetchedAt: new Date().toISOString(),
      };
    }

    const warnings: string[] = [];
    const perSource = Math.max(limit, 8);
    const jobs: {
      source: NocheStaySource;
      promise: Promise<NocheStayItem[]>;
    }[] = [];

    if (sources.includes('jabama')) {
      jobs.push({
        source: 'jabama',
        promise: this.fetchJabama(place, query, guests, sort, perSource),
      });
    }
    if (sources.includes('jajiga')) {
      jobs.push({
        source: 'jajiga',
        promise: this.fetchJajiga(place, query),
      });
    }

    const settled = await Promise.allSettled(jobs.map((j) => j.promise));
    const groups: NocheStayItem[][] = [];
    const failedSources: NocheStaySource[] = [];

    settled.forEach((res, idx) => {
      const src = jobs[idx].source;
      if (res.status === 'fulfilled') {
        groups.push(res.value);
      } else {
        const msg =
          res.reason instanceof Error ? res.reason.message : String(res.reason);
        this.logger.warn(`Noche stays (${src}) failed: ${msg}`);
        failedSources.push(src);
      }
    });

    const hasOtherSuccess = groups.length > 0;
    for (const src of failedSources) {
      const label = src === 'jabama' ? 'جاباما' : 'جاجیگا';
      warnings.push(
        hasOtherSuccess
          ? `دریافت اقامتگاه از ${label} موقتاً با اختلال مواجه شد؛ نتایج منبع دیگر نمایش داده می‌شود.`
          : `دریافت اقامتگاه از ${label} موقتاً با اختلال مواجه شد.`,
      );
    }

    const filterItem = (item: NocheStayItem): boolean => {
      if (item.pricePerNightToman <= 0) return false;
      if (
        query.minPriceToman !== undefined &&
        item.pricePerNightToman < query.minPriceToman
      )
        return false;
      if (
        query.maxPriceToman !== undefined &&
        item.pricePerNightToman > query.maxPriceToman
      )
        return false;
      if (item.guestsMax !== undefined && item.guestsMax < guests) return false;
      return true;
    };

    const filteredGroups = groups.map((group) => group.filter(filterItem));
    let items: NocheStayItem[];

    if (sort === 'cheapest') {
      items = filteredGroups
        .flat()
        .sort((a, b) => a.pricePerNightToman - b.pricePerNightToman);
    } else if (sort === 'rating') {
      items = filteredGroups
        .flat()
        .sort(
          (a, b) =>
            (b.rating ?? 0) - (a.rating ?? 0) ||
            a.pricePerNightToman - b.pricePerNightToman,
        );
    } else {
      // Interleave Jabama and Jajiga so both platforms are fairly represented.
      const maxLen = Math.max(0, ...filteredGroups.map((g) => g.length));
      items = [];
      for (let i = 0; i < maxLen; i++) {
        for (const group of filteredGroups) {
          if (group[i]) items.push(group[i]);
        }
      }
    }

    items = items.slice(0, limit);
    const lowestPriceToman = items.length
      ? Math.min(...items.map((i) => i.pricePerNightToman))
      : null;

    return {
      query: { ...query, city: place.nameFa },
      cityName: place.nameFa,
      checkInJalali,
      checkOutJalali,
      items,
      lowestPriceToman,
      warnings,
      fetchedAt: new Date().toISOString(),
    };
  }

  private async resolvePlace(rawCity: string): Promise<TourismPlace | null> {
    const known = resolveTourismPlace(rawCity);
    if (known) return known;

    const key = normalizeCityKey(rawCity);
    if (key.length < 2) return null;

    const { value } = await this.cache.getOrFetch<TourismPlace | null>(
      `stays:place:${key}`,
      PLACE_CACHE_TTL_MS,
      async () => {
        try {
          const url = `https://api.jajiga.com/api/autocomplete?phrase=${encodeURIComponent(rawCity.trim())}`;
          const resp = await this.fetchFn(url, {
            headers: JAJIGA_HEADERS,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
          if (!resp.ok) return null;
          const payload = (await parseJsonSafe(resp)) as {
            items?: JajigaAutocompleteItem[];
          };
          const list = Array.isArray(payload?.items) ? payload.items : [];
          const picked =
            list.find(
              (it) => it.type === 'city' && it.url?.startsWith('/s/'),
            ) ??
            list.find(
              (it) => it.type === 'province' && it.url?.startsWith('/s/'),
            ) ??
            list.find((it) => it.url?.startsWith('/s/'));
          if (!picked?.url) return null;
          const slug = picked.url.replace(/^\/s\//, '').split(/[/?#]/)[0];
          if (!slug) return null;
          const prefix = picked.type === 'province' ? 'province' : 'city';
          return {
            nameFa: picked.label?.trim() || rawCity.trim(),
            jabamaSlug: `${prefix}-${slug}`,
            jajigaPath: picked.url,
            aliases: [rawCity.trim()],
          };
        } catch (error) {
          this.logger.warn(
            `Noche stays place lookup failed for "${rawCity}": ${String(error)}`,
          );
          return null;
        }
      },
      { cacheIf: (p) => p !== null },
    );

    return value;
  }

  private async fetchJabama(
    place: TourismPlace,
    query: NocheStaysQuery,
    guests: number,
    sort: 'relevance' | 'cheapest' | 'rating',
    pageSize: number,
  ): Promise<NocheStayItem[]> {
    const startNum = isoToJabamaDateNumber(query.checkIn);
    const endNum = isoToJabamaDateNumber(query.checkOut);
    const body: Record<string, unknown> = {
      pageSize: Math.min(Math.max(pageSize, 8), 20),
      pageNumber: 1,
      capacity: guests,
    };
    if (startNum && endNum && endNum > startNum) {
      body['date'] = { start: startNum, end: endNum };
    }
    if (sort === 'cheapest') {
      body['sort'] = 'price';
      body['direction'] = 'asc';
    } else if (sort === 'rating') {
      body['sort'] = 'score';
      body['direction'] = 'desc';
    }

    const resp = await this.fetchFn(
      `https://gw.jabama.com/api/v4/keyword/${encodeURIComponent(place.jabamaSlug)}`,
      {
        method: 'POST',
        headers: JABAMA_HEADERS,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!resp.ok) {
      throw new Error(`Jabama HTTP ${resp.status}`);
    }
    const payload = (await parseJsonSafe(resp)) as {
      result?: { items?: JabamaItemRaw[] };
    };
    const items = Array.isArray(payload?.result?.items)
      ? payload.result.items
      : [];

    const urlParams = new URLSearchParams();
    if (query.checkIn) urlParams.set('checkIn', query.checkIn);
    if (query.checkOut) urlParams.set('checkOut', query.checkOut);
    if (guests > 1) urlParams.set('guests', String(guests));
    const qs = urlParams.toString();

    return items
      .map((item, idx): NocheStayItem | null => {
        const title = item.name?.trim();
        const rial =
          item.price?.perNight ??
          item.price?.discountedPrice ??
          item.price?.mainPrice ??
          0;
        const pricePerNightToman = Math.round(rial / 10);
        if (!title || pricePerNightToman <= 0) return null;
        const code = item.code ?? item.id;
        const kind = item.type?.trim() || 'villa';
        const baseUrl = code
          ? `https://www.jabama.com/stay/${encodeURIComponent(`${kind}-${code}`)}`
          : `https://www.jabama.com/${encodeURIComponent(place.jabamaSlug)}`;
        const dateSpecificPrice = item.price?.isDefaultDate === false;
        const guestsBase = item.capacity?.base;
        const guestsMax =
          typeof guestsBase === 'number'
            ? guestsBase + (item.capacity?.extra ?? 0)
            : undefined;
        const imageUrl = item.image || item.images?.[0];
        return {
          id: `jb-${code ?? idx}`,
          source: 'jabama',
          title,
          city: item.location?.city?.trim() || place.nameFa,
          province: item.location?.province?.trim() || undefined,
          pricePerNightToman,
          totalPriceText:
            dateSpecificPrice && item.price?.text
              ? item.price.text.trim()
              : undefined,
          dateSpecificPrice,
          rating:
            typeof item.rate_review?.score === 'number' &&
            item.rate_review.score > 0
              ? Math.round(item.rate_review.score * 10) / 10
              : undefined,
          reviewsCount:
            typeof item.rate_review?.count === 'number'
              ? item.rate_review.count
              : undefined,
          guestsBase: typeof guestsBase === 'number' ? guestsBase : undefined,
          guestsMax,
          bedrooms:
            typeof item.accommodationMetrics?.bedroomsCount === 'number'
              ? item.accommodationMetrics.bedroomsCount
              : undefined,
          imageUrl:
            imageUrl && imageUrl.startsWith('https://') ? imageUrl : undefined,
          url: qs ? `${baseUrl}?${qs}` : baseUrl,
        };
      })
      .filter((item): item is NocheStayItem => item !== null);
  }

  private async fetchJajiga(
    place: TourismPlace,
    query: NocheStaysQuery,
  ): Promise<NocheStayItem[]> {
    const params = new URLSearchParams({
      url: place.jajigaPath,
      page: '1',
    });
    const resp = await this.fetchFn(
      `https://api.jajiga.com/api/search?${params.toString()}`,
      {
        headers: JAJIGA_HEADERS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!resp.ok) {
      throw new Error(`Jajiga HTTP ${resp.status}`);
    }
    const payload = (await parseJsonSafe(resp)) as {
      rooms?: { items?: JajigaRoomRaw[] };
    };
    const rooms = Array.isArray(payload?.rooms?.items)
      ? payload.rooms.items
      : [];

    return rooms
      .map((room, idx): NocheStayItem | null => {
        const title = room.title?.trim();
        const pricePerNightToman = Math.round(room.price ?? 0);
        if (!title || pricePerNightToman <= 0) return null;
        const path = room.url?.startsWith('/')
          ? room.url
          : room.id
            ? `/room/${room.id}`
            : place.jajigaPath;
        const pic = room.pictures?.items?.[0]?.url;
        const imageUrl = pic
          ? pic.startsWith('https://')
            ? pic
            : `${JAJIGA_IMAGE_BASE}${pic.replace(/^\/+/, '')}`
          : undefined;
        return {
          id: `jj-${room.id ?? idx}`,
          source: 'jajiga',
          title,
          city: room.city_name?.trim() || place.nameFa,
          province: room.province_name?.trim() || undefined,
          pricePerNightToman,
          // Jajiga's public search lists base nightly prices; exact date pricing is checked on the room page.
          dateSpecificPrice: query.checkIn ? false : undefined,
          rating:
            typeof room.rating?.total === 'number' && room.rating.total > 0
              ? Math.round(room.rating.total * 10) / 10
              : undefined,
          reviewsCount:
            typeof room.rating?.count === 'number'
              ? room.rating.count
              : undefined,
          guestsBase:
            typeof room.guest_number === 'number'
              ? room.guest_number
              : undefined,
          guestsMax:
            typeof room.max_guest_number === 'number'
              ? room.max_guest_number
              : typeof room.guest_number === 'number'
                ? room.guest_number
                : undefined,
          bedrooms:
            typeof room.room_number === 'number' ? room.room_number : undefined,
          imageUrl,
          url: `https://www.jajiga.com${path}`,
        };
      })
      .filter((item): item is NocheStayItem => item !== null);
  }

  /**
   * Up to three one-line themes drawn from guest comments (PG-065).
   * Jabama: `reviews[].comment`. Jajiga: `items[].content`.
   * A missing or blocked page returns no lines; it never fails the search.
   */
  async reviewSnippets(item: NocheStayItem): Promise<string[]> {
    try {
      if (item.source === 'jabama') {
        const code = (item.id.match(/(\d{3,})$/) ??
          item.url.match(/(\d{3,})/))?.[1];
        if (!code) return [];
        const resp = await this.fetchFn(
          `https://gw.jabama.com/api/v1/reviews/place/${code}?page=1`,
          {
            headers: JABAMA_HEADERS,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          },
        );
        if (!resp.ok) return [];
        const payload = (await parseJsonSafe(resp)) as {
          result?: { reviews?: { comment?: string }[] };
        };
        return summarizeReviews(
          (payload.result?.reviews ?? []).map((review) => review.comment),
        );
      }
      const roomId = (item.id.match(/(\d{3,})$/) ??
        item.url.match(/\/room\/(\d+)/))?.[1];
      if (!roomId) return [];
      const resp = await this.fetchFn(
        `https://api.jajiga.com/api/room/${roomId}/reviews`,
        {
          headers: JAJIGA_HEADERS,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      if (!resp.ok) return [];
      const payload = (await parseJsonSafe(resp)) as {
        items?: { content?: string }[];
      };
      return summarizeReviews(
        (payload.items ?? []).map((review) => review.content),
      );
    } catch (error) {
      this.logger.warn(
        `Stay review snippets skipped for ${item.id}: ${
          error instanceof Error ? error.message : 'unknown'
        }`,
      );
      return [];
    }
  }
}

const REVIEW_THEMES: readonly { label: string; keys: readonly string[] }[] = [
  { label: 'تمیزی', keys: ['تمیز', 'نظافت'] },
  { label: 'منظره', keys: ['منظره', 'ویو', 'چشم‌انداز', 'چشم انداز'] },
  { label: 'میزبان', keys: ['میزبان', 'صاحب‌خانه', 'صاحب خانه'] },
  { label: 'موقعیت', keys: ['موقعیت', 'دسترسی'] },
  { label: 'آرامش', keys: ['آرام', 'ساکت'] },
  { label: 'قیمت', keys: ['قیمت', 'ارزان', 'به‌صرفه', 'به صرفه'] },
  { label: 'برخورد', keys: ['برخورد', 'مهمان‌نواز', 'مهمان نواز'] },
];

/** Short unique lines from guest comments. Never returns the raw comment. */
export function summarizeReviews(raw: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const comments: string[] = [];
  for (const value of raw) {
    const text = value?.replace(/\s+/g, ' ').trim();
    if (!text || text.length < 8 || seen.has(text)) continue;
    seen.add(text);
    comments.push(text);
    if (comments.length === 8) break;
  }
  if (comments.length === 0) return [];
  const ranked = REVIEW_THEMES.map((theme) => ({
    label: theme.label,
    count: comments.filter((comment) =>
      theme.keys.some((key) => comment.includes(key)),
    ).length,
  }))
    .filter((theme) => theme.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  if (ranked.length === 0) {
    const sentence = comments[0].split(/[.!؟]/)[0]?.trim() || comments[0];
    return [sentence.length > 48 ? `${sentence.slice(0, 45)}…` : sentence];
  }
  if (ranked.length === 1) return [`${ranked[0].label} بیشتر از همه آمده`];
  const lines = [
    `${ranked[0].label} و ${ranked[1].label} بیشترین تحسین را دارد`,
  ];
  if (ranked[2]) lines.push(`${ranked[2].label} هم چند بار آمده`);
  return lines;
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Upstream returned non-JSON response');
  }
}
