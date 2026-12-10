import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type {
  NocheTravelItem,
  NocheTravelQuery,
  NocheTravelResult,
} from '@all-in-one/shared/schemas';
import { type IranCity, isoToJalaliSlug, resolveIranCity } from './iran-cities';
import { NocheCache } from './noche-cache';
import { NOCHE_FETCH, type NocheFetchFn } from './noche-shopping.client';

const TRAVEL_CACHE_TTL_MS = 15 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_LIMIT = 8;
const POLL_DELAY_MS = 900;
const MAX_POLLS = 3;

const ALIBABA_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Content-Type': 'application/json',
  Origin: 'https://www.alibaba.ir',
  Referer: 'https://www.alibaba.ir/',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

interface AlibabaFlightRaw {
  flightId?: string;
  uniqueKey?: string;
  airlineName?: string;
  airlineCode?: string;
  flightNumber?: string;
  leaveDateTime?: string;
  arrivalDateTime?: string;
  priceAdult?: number;
  seat?: number;
  classTypeName?: string;
  isCharter?: boolean;
  isAllowedToBuy?: boolean;
}

interface AlibabaTrainRaw {
  trainNumber?: number | string;
  wagonName?: string;
  corporationName?: string;
  moveDateTime?: string;
  exitDateTime?: string;
  arrivalDateTime?: string;
  cost?: number;
  fullPrice?: number;
  seat?: number;
  counting?: number;
  isCompartment?: boolean;
}

interface AlibabaBusRaw {
  id?: string | number;
  proposalId?: string;
  companyPersianName?: string;
  companyName?: string;
  busType?: string;
  departureDateTime?: string;
  price?: number;
  availableSeats?: number;
}

@Injectable()
export class NocheTravelClient {
  private readonly logger = new Logger(NocheTravelClient.name);
  private readonly fetchFn: NocheFetchFn;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  async search(
    input: NocheTravelQuery,
    options?: { force?: boolean },
  ): Promise<NocheTravelResult> {
    const passengers = Math.min(Math.max(input.passengers ?? 1, 1), 9);
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), 10);
    const jalaliDate = isoToJalaliSlug(input.date);

    const originCity = resolveIranCity(input.origin);
    const destCity = resolveIranCity(input.destination);
    if (!originCity || !destCity) {
      const missing = !originCity ? input.origin : input.destination;
      return {
        query: { ...input, passengers, limit },
        originName: originCity?.nameFa ?? input.origin,
        destinationName: destCity?.nameFa ?? input.destination,
        jalaliDate,
        items: [],
        lowestPriceToman: null,
        cached: false,
        warnings: [
          `شهر «${missing}» در فهرست شهرهای پشتیبانی‌شده پیدا نشد. نام شهر را به فارسی یا انگلیسی وارد کنید (مثلاً تهران، کرمان، مشهد).`,
        ],
        fetchedAt: new Date().toISOString(),
      };
    }

    if (originCity.slug === destCity.slug) {
      return {
        query: { ...input, passengers, limit },
        originName: originCity.nameFa,
        destinationName: destCity.nameFa,
        jalaliDate,
        items: [],
        lowestPriceToman: null,
        cached: false,
        warnings: ['مبدا و مقصد نمی‌توانند یکسان باشند.'],
        fetchedAt: new Date().toISOString(),
      };
    }

    const normalizedQuery: NocheTravelQuery = {
      mode: input.mode,
      origin: originCity.nameFa,
      destination: destCity.nameFa,
      date: input.date,
      passengers,
      ...(input.maxPriceToman !== undefined
        ? { maxPriceToman: input.maxPriceToman }
        : {}),
      limit,
    };

    const cacheKey = `travel:${JSON.stringify({
      mode: normalizedQuery.mode,
      origin: originCity.slug,
      dest: destCity.slug,
      date: normalizedQuery.date,
      passengers,
      max: normalizedQuery.maxPriceToman ?? null,
      limit,
    })}`;

    const { value, cached } = await this.cache.getOrFetch(
      cacheKey,
      TRAVEL_CACHE_TTL_MS,
      async () =>
        this.fetchRoute(
          normalizedQuery,
          originCity,
          destCity,
          jalaliDate,
          passengers,
          limit,
        ),
      {
        force: options?.force,
        cacheIf: (res) => res.items.length > 0 || res.warnings.length === 0,
      },
    );

    return { ...value, cached };
  }

  private async fetchRoute(
    query: NocheTravelQuery,
    origin: IranCity,
    dest: IranCity,
    jalaliDate: string,
    passengers: number,
    limit: number,
  ): Promise<Omit<NocheTravelResult, 'cached'>> {
    const warnings: string[] = [];
    let rawItems: NocheTravelItem[] = [];

    try {
      if (query.mode === 'flight') {
        rawItems = await this.fetchFlights(
          origin,
          dest,
          query.date,
          jalaliDate,
          passengers,
        );
      } else if (query.mode === 'train') {
        rawItems = await this.fetchTrains(
          origin,
          dest,
          query.date,
          jalaliDate,
          passengers,
        );
      } else {
        rawItems = await this.fetchBuses(
          origin,
          dest,
          query.date,
          jalaliDate,
          passengers,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Noche travel (${query.mode}) failed: ${msg}`);
      warnings.push(
        msg.startsWith('NOCHE_USER:')
          ? msg.slice('NOCHE_USER:'.length)
          : 'دریافت بلیط از سرویس سفر موقتاً با اختلال مواجه شد؛ کمی بعد دوباره تلاش کنید.',
      );
    }

    const filtered = rawItems
      .filter((item) => {
        if (item.priceToman <= 0) return false;
        if (item.seatsLeft !== undefined && item.seatsLeft <= 0) return false;
        if (
          query.maxPriceToman !== undefined &&
          item.priceToman > query.maxPriceToman
        )
          return false;
        return true;
      })
      .sort((a, b) => a.priceToman - b.priceToman)
      .slice(0, limit);

    const lowestPriceToman = filtered.length
      ? Math.min(...filtered.map((i) => i.priceToman))
      : null;

    return {
      query,
      originName: origin.nameFa,
      destinationName: dest.nameFa,
      jalaliDate,
      items: filtered,
      lowestPriceToman,
      warnings,
      fetchedAt: new Date().toISOString(),
    };
  }

  private async fetchFlights(
    origin: IranCity,
    dest: IranCity,
    isoDate: string,
    jalaliDate: string,
    passengers: number,
  ): Promise<NocheTravelItem[]> {
    if (!origin.iata || !dest.iata) {
      throw new Error(
        'NOCHE_USER:برای یکی از شهرهای انتخابی فرودگاه داخلی ثبت نشده است.',
      );
    }

    const bookingUrl = `https://www.alibaba.ir/flights/${origin.iata}-${dest.iata}?adult=${passengers}&child=0&infant=0&departing=${jalaliDate}`;

    const createResp = await this.fetchFn(
      'https://ws.alibaba.ir/api/v1/flights/domestic/available',
      {
        method: 'POST',
        headers: ALIBABA_HEADERS,
        body: JSON.stringify({
          origin: origin.iata,
          destination: dest.iata,
          departureDate: isoDate,
          adult: passengers,
          child: 0,
          infant: 0,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!createResp.ok) {
      throw new Error(`Alibaba flight create HTTP ${createResp.status}`);
    }
    const created = (await parseJsonSafe(createResp)) as {
      success?: boolean;
      result?: { requestId?: string };
    };
    const requestId = created?.result?.requestId;
    if (!requestId) {
      throw new Error('Alibaba flight missing requestId');
    }

    let departing: AlibabaFlightRaw[] = [];
    for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
      const pollResp = await this.fetchFn(
        `https://ws.alibaba.ir/api/v1/flights/domestic/available/${encodeURIComponent(requestId)}`,
        {
          headers: ALIBABA_HEADERS,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      if (!pollResp.ok) {
        throw new Error(`Alibaba flight poll HTTP ${pollResp.status}`);
      }
      const polled = (await parseJsonSafe(pollResp)) as {
        result?: { isCompleted?: boolean; departing?: AlibabaFlightRaw[] };
      };
      departing = Array.isArray(polled?.result?.departing)
        ? polled.result.departing
        : [];
      if (departing.length > 0 || polled?.result?.isCompleted) break;
      if (attempt < MAX_POLLS - 1) await sleep(POLL_DELAY_MS);
    }

    return departing
      .filter((f) => f.isAllowedToBuy !== false && (f.priceAdult ?? 0) > 0)
      .map((f, idx) => {
        const carrier = f.airlineName?.trim() || f.airlineCode || 'ایرلاین';
        const time = extractTime(f.leaveDateTime);
        return {
          id: `fl-${f.uniqueKey || f.flightId || idx}`,
          provider: 'alibaba' as const,
          mode: 'flight' as const,
          title: `پرواز ${carrier} ${f.flightNumber ?? ''}`.trim(),
          carrier,
          origin: origin.nameFa,
          destination: dest.nameFa,
          departureTime: time,
          arrivalTime: extractTime(f.arrivalDateTime) || undefined,
          priceToman: Math.round((f.priceAdult ?? 0) / 10),
          seatsLeft: typeof f.seat === 'number' ? f.seat : undefined,
          className: f.classTypeName?.trim() || undefined,
          isCharter: Boolean(f.isCharter),
          url: bookingUrl,
        };
      });
  }

  private async fetchTrains(
    origin: IranCity,
    dest: IranCity,
    isoDate: string,
    jalaliDate: string,
    passengers: number,
  ): Promise<NocheTravelItem[]> {
    if (!origin.trainCode || !dest.trainCode) {
      throw new Error(
        'NOCHE_USER:برای یکی از این شهرها ایستگاه قطار پشتیبانی نشده است.',
      );
    }

    const bookingUrl = `https://www.alibaba.ir/train/${origin.slug}-${dest.slug}?adult=${passengers}&departing=${jalaliDate}`;

    const createResp = await this.fetchFn(
      'https://ws.alibaba.ir/api/v2/train/available',
      {
        method: 'POST',
        headers: ALIBABA_HEADERS,
        body: JSON.stringify({
          origin: origin.trainCode,
          destination: dest.trainCode,
          departureDate: isoDate,
          passengerCount: passengers,
          ticketType: 'Family',
          isExclusiveCompartment: false,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!createResp.ok) {
      throw new Error(`Alibaba train create HTTP ${createResp.status}`);
    }
    const created = (await parseJsonSafe(createResp)) as {
      result?: { requestId?: string };
    };
    const requestId = created?.result?.requestId;
    if (!requestId) {
      throw new Error('Alibaba train missing requestId');
    }

    const pollResp = await this.fetchFn(
      `https://ws.alibaba.ir/api/v1/train/available/${encodeURIComponent(requestId)}`,
      {
        headers: ALIBABA_HEADERS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!pollResp.ok) {
      throw new Error(`Alibaba train poll HTTP ${pollResp.status}`);
    }
    const polled = (await parseJsonSafe(pollResp)) as {
      success?: boolean;
      error?: { message?: string };
      result?: { departing?: AlibabaTrainRaw[] };
    };
    if (polled?.success === false) {
      throw new Error(
        'NOCHE_USER:سرویس ریلی در حال حاضر پاسخ‌گو نیست؛ کمی بعد دوباره تلاش کنید.',
      );
    }
    const departing = Array.isArray(polled?.result?.departing)
      ? polled.result.departing
      : [];

    return departing
      .filter((t) => (t.cost ?? t.fullPrice ?? 0) > 0)
      .map((t, idx) => {
        const carrier = t.corporationName?.trim() || 'قطار';
        const wagon = t.wagonName?.trim() || '';
        const rial = t.cost ?? t.fullPrice ?? 0;
        const seats = t.seat ?? t.counting;
        return {
          id: `tr-${t.trainNumber ?? idx}-${idx}`,
          provider: 'alibaba' as const,
          mode: 'train' as const,
          title: `قطار ${wagon || carrier}`.trim(),
          carrier,
          origin: origin.nameFa,
          destination: dest.nameFa,
          departureTime: extractTime(t.moveDateTime ?? t.exitDateTime),
          arrivalTime: extractTime(t.arrivalDateTime) || undefined,
          priceToman: Math.round(rial / 10),
          seatsLeft: typeof seats === 'number' ? seats : undefined,
          className: wagon || undefined,
          url: bookingUrl,
        };
      });
  }

  private async fetchBuses(
    origin: IranCity,
    dest: IranCity,
    isoDate: string,
    jalaliDate: string,
    passengers: number,
  ): Promise<NocheTravelItem[]> {
    if (!origin.busCode || !dest.busCode) {
      throw new Error(
        'NOCHE_USER:برای یکی از این شهرها پایانه اتوبوس پشتیبانی نشده است.',
      );
    }

    const bookingUrl = `https://www.alibaba.ir/bus/${origin.slug}-${dest.slug}?departing=${jalaliDate}`;
    const params = new URLSearchParams({
      orginCityCode: origin.busCode,
      destinationCityCode: dest.busCode,
      requestDate: isoDate,
      passengerCount: String(passengers),
    });

    const resp = await this.fetchFn(
      `https://ws.alibaba.ir/api/v2/bus/available?${params.toString()}`,
      {
        headers: ALIBABA_HEADERS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!resp.ok) {
      throw new Error(`Alibaba bus HTTP ${resp.status}`);
    }
    const payload = (await parseJsonSafe(resp)) as {
      result?: { availableList?: AlibabaBusRaw[] };
    };
    const list = Array.isArray(payload?.result?.availableList)
      ? payload.result.availableList
      : [];

    return list
      .filter((b) => (b.price ?? 0) > 0)
      .map((b, idx) => {
        const carrier =
          b.companyPersianName?.trim() || b.companyName?.trim() || 'اتوبوس';
        return {
          id: `bs-${b.proposalId || b.id || idx}`,
          provider: 'alibaba' as const,
          mode: 'bus' as const,
          title: `اتوبوس ${carrier} ${b.busType ?? ''}`.trim(),
          carrier,
          origin: origin.nameFa,
          destination: dest.nameFa,
          departureTime: extractTime(b.departureDateTime),
          priceToman: Math.round((b.price ?? 0) / 10),
          seatsLeft:
            typeof b.availableSeats === 'number' ? b.availableSeats : undefined,
          className: b.busType?.trim() || undefined,
          url: bookingUrl,
        };
      });
  }
}

function extractTime(dateTime?: string): string {
  if (!dateTime) return '';
  const match = dateTime.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : dateTime.slice(0, 5);
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Upstream returned non-JSON response');
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
