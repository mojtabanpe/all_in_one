import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { addDays, isoDateIn } from '@all-in-one/applets/planner/contracts';
import type {
  NocheWeatherDay,
  NocheWeatherKind,
  NocheWeatherQuery,
  NocheWeatherResult,
} from '@all-in-one/shared/schemas';
import { normalizeCityKey, resolveIranCity } from './iran-cities';
import { NocheCache } from './noche-cache';
import { NOCHE_FETCH, type NocheFetchFn } from './noche-shopping.client';

const WEATHER_CACHE_TTL_MS = 30 * 60_000;
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
/** Open-Meteo provides daily forecasts up to 16 days ahead (today + 15 days). */
const MAX_FORECAST_OFFSET_DAYS = 15;

const JALALI_DAY = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  timeZone: 'Asia/Tehran',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

interface CityCoord {
  nameFa: string;
  lat: number;
  lon: number;
  aliases: readonly string[];
}

/**
 * Built-in coordinates for popular Iranian cities and tourist destinations.
 * Prevents geocoder mismatches (e.g. Arabic/Persian `کیش` matching a village named «کیشک»).
 */
const IRAN_CITY_COORDS: readonly CityCoord[] = [
  {
    nameFa: 'تهران',
    lat: 35.6892,
    lon: 51.389,
    aliases: ['تهران', 'تهرون', 'tehran'],
  },
  {
    nameFa: 'کیش',
    lat: 26.5578,
    lon: 54.0194,
    aliases: ['کیش', 'جزیره کیش', 'kish'],
  },
  {
    nameFa: 'قشم',
    lat: 26.9492,
    lon: 56.2691,
    aliases: ['قشم', 'جزیره قشم', 'qeshm'],
  },
  { nameFa: 'رامسر', lat: 36.918, lon: 50.648, aliases: ['رامسر', 'ramsar'] },
  { nameFa: 'ماسال', lat: 37.3632, lon: 49.1329, aliases: ['ماسال', 'masal'] },
  { nameFa: 'شیراز', lat: 29.5918, lon: 52.5837, aliases: ['شیراز', 'shiraz'] },
  {
    nameFa: 'اصفهان',
    lat: 32.6546,
    lon: 51.668,
    aliases: ['اصفهان', 'isfahan', 'esfahan'],
  },
  { nameFa: 'مشهد', lat: 36.2605, lon: 59.6168, aliases: ['مشهد', 'mashhad'] },
  { nameFa: 'تبریز', lat: 38.0962, lon: 46.2738, aliases: ['تبریز', 'tabriz'] },
  { nameFa: 'یزد', lat: 31.8974, lon: 54.3569, aliases: ['یزد', 'yazd'] },
  { nameFa: 'رشت', lat: 37.2808, lon: 49.5832, aliases: ['رشت', 'rasht'] },
  {
    nameFa: 'بندر انزلی',
    lat: 37.4727,
    lon: 49.4622,
    aliases: ['انزلی', 'بندر انزلی', 'بندرانزلی', 'anzali'],
  },
  {
    nameFa: 'لاهیجان',
    lat: 37.2071,
    lon: 50.0039,
    aliases: ['لاهیجان', 'lahijan'],
  },
  {
    nameFa: 'چالوس',
    lat: 36.655,
    lon: 51.4204,
    aliases: ['چالوس', 'chalus', 'chalous'],
  },
  {
    nameFa: 'نوشهر',
    lat: 36.6489,
    lon: 51.4962,
    aliases: ['نوشهر', 'nowshahr'],
  },
  {
    nameFa: 'متل قو',
    lat: 36.7052,
    lon: 51.1986,
    aliases: ['متل قو', 'سلمانشهر', 'سلمان شهر', 'motelghoo'],
  },
  {
    nameFa: 'کلاردشت',
    lat: 36.4945,
    lon: 51.1583,
    aliases: ['کلاردشت', 'kelardasht'],
  },
  { nameFa: 'کردان', lat: 35.9544, lon: 50.8384, aliases: ['کردان', 'kordan'] },
  { nameFa: 'ساری', lat: 36.5633, lon: 53.0601, aliases: ['ساری', 'sari'] },
  {
    nameFa: 'بابلسر',
    lat: 36.7025,
    lon: 52.6576,
    aliases: ['بابلسر', 'babolsar'],
  },
  {
    nameFa: 'محمودآباد',
    lat: 36.6319,
    lon: 52.2629,
    aliases: ['محمودآباد', 'محمود آباد', 'mahmoodabad'],
  },
  {
    nameFa: 'تنکابن',
    lat: 36.8163,
    lon: 50.8738,
    aliases: ['تنکابن', 'شهسوار', 'tonekabon'],
  },
  { nameFa: 'نور', lat: 36.5735, lon: 52.0138, aliases: ['نور', 'noor'] },
  {
    nameFa: 'فومن',
    lat: 37.224,
    lon: 49.3125,
    aliases: ['فومن', 'ماسوله', 'fuman'],
  },
  { nameFa: 'گرگان', lat: 36.8427, lon: 54.4439, aliases: ['گرگان', 'gorgan'] },
  {
    nameFa: 'چابهار',
    lat: 25.2919,
    lon: 60.643,
    aliases: ['چابهار', 'chabahar'],
  },
  {
    nameFa: 'بندرعباس',
    lat: 27.1865,
    lon: 56.2808,
    aliases: ['بندرعباس', 'بندر عباس', 'bandar abbas'],
  },
  {
    nameFa: 'بوشهر',
    lat: 28.9234,
    lon: 50.8203,
    aliases: ['بوشهر', 'bushehr'],
  },
  { nameFa: 'کرمان', lat: 30.2839, lon: 57.0834, aliases: ['کرمان', 'kerman'] },
  {
    nameFa: 'اهواز',
    lat: 31.3183,
    lon: 48.6706,
    aliases: ['اهواز', 'ahvaz', 'ahwaz'],
  },
  { nameFa: 'کاشان', lat: 33.985, lon: 51.41, aliases: ['کاشان', 'kashan'] },
  {
    nameFa: 'همدان',
    lat: 34.7992,
    lon: 48.5146,
    aliases: ['همدان', 'hamedan', 'hamadan'],
  },
  {
    nameFa: 'اردبیل',
    lat: 38.2498,
    lon: 48.2933,
    aliases: ['اردبیل', 'ardabil'],
  },
  {
    nameFa: 'سرعین',
    lat: 38.1514,
    lon: 48.0708,
    aliases: ['سرعین', 'sarein', 'sareyn'],
  },
  {
    nameFa: 'ارومیه',
    lat: 37.5527,
    lon: 45.0761,
    aliases: ['ارومیه', 'urmia'],
  },
  {
    nameFa: 'کرمانشاه',
    lat: 34.3142,
    lon: 47.065,
    aliases: ['کرمانشاه', 'kermanshah'],
  },
  {
    nameFa: 'سنندج',
    lat: 35.3144,
    lon: 46.9923,
    aliases: ['سنندج', 'sanandaj'],
  },
  { nameFa: 'قم', lat: 34.6416, lon: 50.8746, aliases: ['قم', 'qom'] },
  { nameFa: 'زنجان', lat: 36.6769, lon: 48.4963, aliases: ['زنجان', 'zanjan'] },
  { nameFa: 'قزوین', lat: 36.2688, lon: 50.0041, aliases: ['قزوین', 'qazvin'] },
  {
    nameFa: 'زاهدان',
    lat: 29.4963,
    lon: 60.8629,
    aliases: ['زاهدان', 'zahedan'],
  },
  {
    nameFa: 'بیرجند',
    lat: 32.8663,
    lon: 59.2211,
    aliases: ['بیرجند', 'birjand'],
  },
  {
    nameFa: 'آبادان',
    lat: 30.3392,
    lon: 48.3043,
    aliases: ['آبادان', 'ابادان', 'abadan'],
  },
  {
    nameFa: 'مازندران',
    lat: 36.5633,
    lon: 53.0601,
    aliases: ['مازندران', 'شمال', 'mazandaran'],
  },
  { nameFa: 'گیلان', lat: 37.2808, lon: 49.5832, aliases: ['گیلان', 'gilan'] },
];

/** Maps WMO weather interpretation codes to Persian text and icon kind. */
export function describeWmoCode(code: number): {
  conditionFa: string;
  conditionKind: NocheWeatherKind;
} {
  if (code === 0)
    return { conditionFa: 'آفتابی و صاف', conditionKind: 'sunny' };
  if (code === 1) return { conditionFa: 'تقریباً صاف', conditionKind: 'sunny' };
  if (code === 2)
    return { conditionFa: 'نیمه‌ابری', conditionKind: 'partly_cloudy' };
  if (code === 3) return { conditionFa: 'ابری', conditionKind: 'cloudy' };
  if (code === 45 || code === 48)
    return { conditionFa: 'مه‌آلود', conditionKind: 'fog' };
  if (code === 51 || code === 53 || code === 55 || code === 56 || code === 57)
    return { conditionFa: 'نم‌نم باران', conditionKind: 'rain' };
  if (code === 61 || code === 63 || code === 65 || code === 66 || code === 67)
    return { conditionFa: 'بارانی', conditionKind: 'rain' };
  if (
    code === 71 ||
    code === 73 ||
    code === 75 ||
    code === 77 ||
    code === 85 ||
    code === 86
  )
    return { conditionFa: 'برفی', conditionKind: 'snow' };
  if (code === 80 || code === 81 || code === 82)
    return { conditionFa: 'رگبار باران', conditionKind: 'rain' };
  if (code === 95 || code === 96 || code === 99)
    return { conditionFa: 'رعدوبرق', conditionKind: 'storm' };
  return { conditionFa: 'نیمه‌ابری', conditionKind: 'partly_cloudy' };
}

interface GeocodeRaw {
  name?: string;
  latitude?: number;
  longitude?: number;
  country_code?: string;
}

interface ForecastRaw {
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
  };
}

/**
 * Weather forecast for Iranian cities via Open-Meteo (free, no API key, 16-day horizon).
 */
@Injectable()
export class NocheWeatherClient {
  private readonly logger = new Logger(NocheWeatherClient.name);
  private readonly fetchFn: NocheFetchFn;

  constructor(
    private readonly cache: NocheCache,
    @Optional() @Inject(NOCHE_FETCH) fetchFn?: NocheFetchFn,
  ) {
    this.fetchFn = fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  async forecast(
    input: NocheWeatherQuery,
    now = new Date(),
  ): Promise<NocheWeatherResult> {
    const today = isoDateIn(now);
    const maxIso = addDays(today, MAX_FORECAST_OFFSET_DAYS);
    const rawFrom = input.dateFrom ?? today;
    const rawTo = input.dateTo ?? addDays(rawFrom, 2);
    const [orderedFrom, orderedTo] =
      rawFrom <= rawTo ? [rawFrom, rawTo] : [rawTo, rawFrom];

    const normalizedQuery: NocheWeatherQuery = {
      city: input.city.trim(),
      dateFrom: orderedFrom,
      dateTo: orderedTo,
    };

    const warnings: string[] = [];
    if (orderedFrom > maxIso) {
      return {
        query: normalizedQuery,
        cityName: normalizedQuery.city,
        days: [],
        cached: false,
        warnings: [
          'پیش‌بینی دقیق آب‌وهوا فقط تا ۱۶ روز آینده در دسترس است؛ برای این تاریخ هنوز پیش‌بینی ثبت نشده.',
        ],
        fetchedAt: now.toISOString(),
      };
    }

    const startDate = orderedFrom < today ? today : orderedFrom;
    const endDate = orderedTo > maxIso ? maxIso : orderedTo;
    if (orderedTo > maxIso) {
      warnings.push('پیش‌بینی آب‌وهوا فقط تا ۱۶ روز آینده نمایش داده شد.');
    }

    const coords = await this.resolveCoordinates(normalizedQuery.city);
    if (!coords) {
      return {
        query: normalizedQuery,
        cityName: normalizedQuery.city,
        days: [],
        cached: false,
        warnings: [
          `مختصات شهر «${normalizedQuery.city}» برای دریافت آب‌وهوا پیدا نشد.`,
        ],
        fetchedAt: now.toISOString(),
      };
    }

    const cacheKey = `weather:${coords.lat.toFixed(2)},${coords.lon.toFixed(2)}:${startDate}:${endDate}`;
    try {
      const { value, cached } = await this.cache.getOrFetch(
        cacheKey,
        WEATHER_CACHE_TTL_MS,
        async () => {
          const params = new URLSearchParams({
            latitude: String(coords.lat),
            longitude: String(coords.lon),
            daily:
              'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max',
            timezone: 'Asia/Tehran',
            start_date: startDate,
            end_date: endDate,
          });
          const resp = await this.fetchFn(
            `https://api.open-meteo.com/v1/forecast?${params.toString()}`,
            {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            },
          );
          if (!resp.ok) {
            throw new Error(`Open-Meteo HTTP ${resp.status}`);
          }
          const payload = (await parseJsonSafe(resp)) as ForecastRaw;
          const times = payload.daily?.time ?? [];
          const codes = payload.daily?.weather_code ?? [];
          const maxs = payload.daily?.temperature_2m_max ?? [];
          const mins = payload.daily?.temperature_2m_min ?? [];
          const rains = payload.daily?.precipitation_probability_max ?? [];
          const winds = payload.daily?.wind_speed_10m_max ?? [];

          const days: NocheWeatherDay[] = times.map((date, i) => {
            const { conditionFa, conditionKind } = describeWmoCode(
              codes[i] ?? 2,
            );
            const rain = rains[i];
            const wind = winds[i];
            return {
              date,
              jalaliDate: JALALI_DAY.format(new Date(`${date}T12:00:00+03:30`)),
              tempMinC: Math.round(mins[i] ?? 0),
              tempMaxC: Math.round(maxs[i] ?? 0),
              conditionFa,
              conditionKind,
              precipitationProbPercent:
                typeof rain === 'number' && Number.isFinite(rain)
                  ? Math.round(rain)
                  : undefined,
              windSpeedKmh:
                typeof wind === 'number' && Number.isFinite(wind)
                  ? Math.round(wind)
                  : undefined,
            };
          });

          return {
            cityName: coords.nameFa,
            latitude: coords.lat,
            longitude: coords.lon,
            days,
            fetchedAt: now.toISOString(),
          };
        },
        { cacheIf: (res) => res.days.length > 0 },
      );

      return {
        query: { ...normalizedQuery, city: coords.nameFa },
        ...value,
        warnings,
        cached,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Noche weather forecast failed for "${coords.nameFa}": ${msg}`,
      );
      return {
        query: { ...normalizedQuery, city: coords.nameFa },
        cityName: coords.nameFa,
        latitude: coords.lat,
        longitude: coords.lon,
        days: [],
        cached: false,
        warnings: [
          ...warnings,
          'دریافت پیش‌بینی آب‌وهوا موقتاً با اختلال مواجه شد؛ چند لحظه بعد دوباره امتحان کن.',
        ],
        fetchedAt: now.toISOString(),
      };
    }
  }

  private async resolveCoordinates(
    rawCity: string,
  ): Promise<{ nameFa: string; lat: number; lon: number } | null> {
    const key = normalizeCityKey(rawCity).replace(/^(شهر|استان|جزیره)\s+/, '');
    if (!key) return null;

    for (const entry of IRAN_CITY_COORDS) {
      if (entry.aliases.some((alias) => normalizeCityKey(alias) === key)) {
        return { nameFa: entry.nameFa, lat: entry.lat, lon: entry.lon };
      }
    }

    const known = resolveIranCity(key);
    const searchTerm = known?.nameEn ?? rawCity.trim();

    const { value } = await this.cache.getOrFetch<{
      nameFa: string;
      lat: number;
      lon: number;
    } | null>(
      `weather:geo:${key}`,
      GEOCODE_CACHE_TTL_MS,
      async () => {
        try {
          const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(searchTerm)}&count=6&language=fa&format=json&countryCode=IR`;
          const resp = await this.fetchFn(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
          if (!resp.ok) return null;
          const payload = (await parseJsonSafe(resp)) as {
            results?: GeocodeRaw[];
          };
          const results = Array.isArray(payload?.results)
            ? payload.results.filter(
                (r) =>
                  typeof r.latitude === 'number' &&
                  typeof r.longitude === 'number',
              )
            : [];
          if (!results.length) return null;
          const exact = results.find(
            (r) => r.name && normalizeCityKey(r.name) === key,
          );
          const picked = exact ?? results[0];
          return {
            nameFa: known?.nameFa ?? rawCity.trim(),
            lat: picked.latitude as number,
            lon: picked.longitude as number,
          };
        } catch (error) {
          this.logger.warn(
            `Noche weather geocode failed for "${rawCity}": ${String(error)}`,
          );
          return null;
        }
      },
      { cacheIf: (c) => c !== null },
    );

    return value;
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
