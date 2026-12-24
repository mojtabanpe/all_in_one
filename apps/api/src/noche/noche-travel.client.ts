import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { isoDateIn } from '@all-in-one/applets/planner/contracts';
import {
  MAX_NOCHE_TRAVEL_RANGE_DAYS,
  type NocheTravelItem,
  type NocheTravelQuery,
  type NocheTravelRangeQuery,
  type NocheTravelRangeResult,
  type NocheTravelResult,
} from '@all-in-one/shared/schemas';
import { isoToJalaliSlug } from './iran-cities';
import { NocheCache } from './noche-cache';
import { checkTravelRange, daysBetween } from './noche-dates';
import {
  NocheLocationsService,
  placeMessage,
  type TravelPlace,
} from './noche-locations';
import { NOCHE_FETCH, type NocheFetchFn } from './noche-shopping.client';

const TRAVEL_CACHE_TTL_MS = 15 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_LIMIT = 8;
const POLL_DELAY_MS = 900;
const MAX_POLLS = 3;
/** Days searched at the same time in a range search, to stay polite to Alibaba. */
const RANGE_CONCURRENCY = 2;
/** Furthest departure day a range may reach. */
const MAX_TRAVEL_DAYS = 365;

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
  companyName?: string;
  departureDateTime?: string;
  /** "09:50:00" */
  timeOfArrival?: string;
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
  private readonly locations: NocheLocationsService;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
    @Optional() locations?: NocheLocationsService,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
    this.locations = locations ?? new NocheLocationsService(cache, fetchFn);
  }

  async search(
    input: NocheTravelQuery,
    options?: { force?: boolean; maxAgeMs?: number },
  ): Promise<NocheTravelResult> {
    const passengers = Math.min(Math.max(input.passengers ?? 1, 1), 9);
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), 10);
    const jalaliDate = isoToJalaliSlug(input.date);

    const [originLookup, destLookup] = await Promise.all([
      this.locations.resolve(input.origin, input.mode),
      this.locations.resolve(input.destination, input.mode),
    ]);
    const empty = (warning: string): NocheTravelResult => ({
      query: { ...input, passengers, limit },
      originName:
        originLookup.status === 'ok' ? originLookup.place.nameFa : input.origin,
      destinationName:
        destLookup.status === 'ok'
          ? destLookup.place.nameFa
          : input.destination,
      jalaliDate,
      items: [],
      lowestPriceToman: null,
      cached: false,
      warnings: [warning],
      fetchedAt: new Date().toISOString(),
    });
    if (originLookup.status !== 'ok')
      return empty(placeMessage(originLookup, input.origin, input.mode));
    if (destLookup.status !== 'ok')
      return empty(placeMessage(destLookup, input.destination, input.mode));
    const originCity = originLookup.place;
    const destCity = destLookup.place;

    if (originCity.routeCode === destCity.routeCode)
      return empty('مبدا و مقصد نمی‌توانند یکسان باشند.');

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
      origin: originCity.searchCode,
      dest: destCity.searchCode,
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
        maxAgeMs: options?.maxAgeMs,
        cacheIf: (res) => res.items.length > 0 || res.warnings.length === 0,
      },
    );

    return { ...value, cached };
  }

  /**
   * One search per day from `date` to `dateTo` (PG-049), at most MAX_NOCHE_TRAVEL_RANGE_DAYS days,
   * two at a time; each day uses the normal per-day cache.
   */
  async searchRange(
    input: NocheTravelRangeQuery,
    now = new Date(),
  ): Promise<NocheTravelRangeResult> {
    const today = isoDateIn(now);
    const checked = checkTravelRange(
      input.date,
      input.dateTo,
      today,
      MAX_TRAVEL_DAYS,
    );
    if (!checked)
      throw new BadRequestException(
        'این بازهٔ تاریخ قابل جست‌وجو نیست؛ روزهای گذشته یا دورتر از یک سال را نمی‌شود گشت.',
      );
    const lastDay = checked.dateTo ?? checked.date;
    const dates = daysBetween(checked.date, lastDay);
    const { dateTo: _ignored, ...single } = input;

    const days: NocheTravelResult[] = new Array(dates.length);
    let next = 0;
    const worker = async () => {
      while (next < dates.length) {
        const i = next++;
        days[i] = await this.search({ ...single, date: dates[i] });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(RANGE_CONCURRENCY, dates.length) }, worker),
    );

    let lowestPriceToman: number | null = null;
    let cheapestDate: string | null = null;
    for (const day of days) {
      if (
        day.lowestPriceToman !== null &&
        (lowestPriceToman === null || day.lowestPriceToman < lowestPriceToman)
      ) {
        lowestPriceToman = day.lowestPriceToman;
        cheapestDate = day.query.date;
      }
    }
    const first = days[0];
    return {
      query: {
        ...(first?.query ?? single),
        date: checked.date,
        dateTo: lastDay,
      },
      originName: first?.originName ?? input.origin,
      destinationName: first?.destinationName ?? input.destination,
      days,
      lowestPriceToman,
      cheapestDate,
      capped: checked.capped,
      warnings: checked.capped
        ? [
            `بازه بیشتر از ${MAX_NOCHE_TRAVEL_RANGE_DAYS.toLocaleString('fa-IR')} روز بود؛ فقط ${MAX_NOCHE_TRAVEL_RANGE_DAYS.toLocaleString('fa-IR')} روز اول جست‌وجو شد.`,
          ]
        : [],
      fetchedAt: new Date().toISOString(),
    };
  }

  private async fetchRoute(
    query: NocheTravelQuery,
    origin: TravelPlace,
    dest: TravelPlace,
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

    if (filtered.length === 0 && warnings.length === 0) {
      this.logger.warn(
        `Noche travel (${query.mode}) empty: ${origin.routeCode}->${dest.routeCode} on ${query.date} (raw=${rawItems.length}, maxPriceSet=${query.maxPriceToman !== undefined})`,
      );
    }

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
    origin: TravelPlace,
    dest: TravelPlace,
    isoDate: string,
    jalaliDate: string,
    passengers: number,
  ): Promise<NocheTravelItem[]> {
    const bookingUrl = `https://www.alibaba.ir/flights/${origin.routeCode}-${dest.routeCode}?adult=${passengers}&child=0&infant=0&departing=${jalaliDate}`;

    const createResp = await this.fetchFn(
      'https://ws.alibaba.ir/api/v1/flights/domestic/available',
      {
        method: 'POST',
        headers: ALIBABA_HEADERS,
        body: JSON.stringify({
          origin: origin.searchCode,
          destination: dest.searchCode,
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
    origin: TravelPlace,
    dest: TravelPlace,
    isoDate: string,
    jalaliDate: string,
    passengers: number,
  ): Promise<NocheTravelItem[]> {
    const bookingUrl = `https://www.alibaba.ir/train/${origin.routeCode}-${dest.routeCode}?adult=${passengers}&child=0&infant=0&departing=${jalaliDate}`;

    const createResp = await this.fetchFn(
      'https://ws.alibaba.ir/api/v2/train/available',
      {
        method: 'POST',
        headers: ALIBABA_HEADERS,
        body: JSON.stringify({
          origin: Number(origin.searchCode),
          destination: Number(dest.searchCode),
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
    // This endpoint answers without the usual { result } wrapper; accept both shapes.
    const polled = (await parseJsonSafe(pollResp)) as {
      success?: boolean;
      error?: { message?: string };
      departing?: AlibabaTrainRaw[];
      result?: { departing?: AlibabaTrainRaw[] };
    };
    if (polled?.success === false) {
      throw new Error(
        'NOCHE_USER:سرویس ریلی در حال حاضر پاسخ‌گو نیست؛ کمی بعد دوباره تلاش کنید.',
      );
    }
    const departing = Array.isArray(polled?.departing)
      ? polled.departing
      : Array.isArray(polled?.result?.departing)
        ? polled.result.departing
        : [];

    return departing
      .filter((t) => (t.cost ?? t.fullPrice ?? 0) > 0)
      .map((t, idx) => {
        const carrier =
          t.companyName?.trim() || t.corporationName?.trim() || 'قطار';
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
          departureTime: extractTime(
            t.departureDateTime ?? t.exitDateTime ?? t.moveDateTime,
          ),
          arrivalTime:
            extractTime(t.arrivalDateTime) ||
            t.timeOfArrival?.slice(0, 5) ||
            undefined,
          priceToman: Math.round(rial / 10),
          seatsLeft: typeof seats === 'number' ? seats : undefined,
          className: wagon || undefined,
          url: bookingUrl,
        };
      });
  }

  private async fetchBuses(
    origin: TravelPlace,
    dest: TravelPlace,
    isoDate: string,
    jalaliDate: string,
    passengers: number,
  ): Promise<NocheTravelItem[]> {
    const bookingUrl = `https://www.alibaba.ir/bus/${origin.routeCode}-${dest.routeCode}?departing=${jalaliDate}`;
    const params = new URLSearchParams({
      orginCityCode: origin.searchCode,
      destinationCityCode: dest.searchCode,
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
