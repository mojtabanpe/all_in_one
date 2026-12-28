import { GatewayTimeoutException } from '@nestjs/common';
import type { AiGateway } from '@all-in-one/api/ai';
import { nochePreviewUrl } from '@all-in-one/shared/schemas';
import { ToolCollector } from '../tools/tool-collector';
import { nocheTools } from '../tools/noche-tools';
import { NocheAccessService } from './noche-access';
import { NocheBorderlessService } from './noche-borderless.service';
import { NocheCache } from './noche-cache';
import type { NocheDivarClient } from './noche-divar.client';
import type { NochePricesClient } from './noche-prices.client';
import type {
  NocheFetchFn,
  NocheShoppingClient,
} from './noche-shopping.client';
import {
  isoToJabamaDateNumber,
  NocheStaysClient,
  resolveTourismPlace,
  summarizeReviews,
} from './noche-stays.client';
import type { NocheTravelClient } from './noche-travel.client';
import { interpretUnderstanding } from './noche-understand.service';
import type { NocheWatchService } from './noche-watch.service';
import { describeWmoCode, NocheWeatherClient } from './noche-weather.client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('NocheStaysClient (Jabama + Jajiga)', () => {
  it('resolves built-in Iranian tourism destinations and converts Jabama dates', () => {
    expect(resolveTourismPlace('کیش')?.jabamaSlug).toBe('city-kish');
    expect(resolveTourismPlace('رامسر')?.jajigaPath).toBe('/s/ramsar');
    expect(resolveTourismPlace('شمال')?.jabamaSlug).toBe('province-mazandaran');
    expect(isoToJabamaDateNumber('2026-12-17')).toBe(20261217);
    expect(isoToJabamaDateNumber('invalid')).toBeNull();
  });

  it('turns long repeated comments into a short theme line', () => {
    const raw =
      'همه چیز عالی و یکی از بهترین تجربه هامون بود. تمیز و منظره فوق‌العاده بود و دوباره تمیز و منظره را تحسین می‌کنیم.';
    const lines = summarizeReviews([raw, raw, 'میزبان خیلی خوب برخورد کرد.']);
    expect(lines.join(' ')).toContain('تمیزی و منظره');
    expect(lines.join(' ')).not.toContain('بهترین تجربه');
    expect(lines.some((line) => line.length > 80)).toBe(false);
    expect(summarizeReviews(['میزبان عالی بود و دسترسی خوب است.'])).toEqual([
      'میزبان و موقعیت بیشترین تحسین را دارد',
    ]);
  });

  it('merges Jabama (Rial -> Toman, exact date payload) and Jajiga (Toman, CDN image) and caches', async () => {
    let jabamaBody: Record<string, unknown> | null = null;
    const calls: string[] = [];

    const fetchFn: NocheFetchFn = async (url, init) => {
      calls.push(url);
      if (url.startsWith('https://gw.jabama.com/api/v4/keyword/city-kish')) {
        jabamaBody = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          result: {
            items: [
              {
                code: 676340,
                name: 'آپارتمان دوخوابه صدف',
                type: 'apartment',
                image: 'https://cdn.jabama.com/image/a.jpg',
                location: { city: 'کیش', province: 'هرمزگان' },
                rate_review: { score: 4.6, count: 19 },
                capacity: { base: 4, extra: 2 },
                accommodationMetrics: { bedroomsCount: 2 },
                price: {
                  perNight: 25_000_000,
                  isDefaultDate: false,
                  text: 'جمع ۲ شب: ۵٬۰۰۰٬۰۰۰ تومان',
                },
              },
            ],
          },
        });
      }
      if (url.startsWith('https://api.jajiga.com/api/search')) {
        return jsonResponse({
          rooms: {
            items: [
              {
                id: 3257566,
                title: 'سوئیت ساحلی کیش',
                city_name: 'کیش',
                province_name: 'هرمزگان',
                url: '/room/3257566',
                room_number: 1,
                guest_number: 2,
                max_guest_number: 4,
                price: 1_900_000,
                rating: { total: 4.9, count: 42 },
                pictures: {
                  items: [{ url: '2026/02/14/room.jpg' }],
                },
              },
            ],
          },
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new NocheStaysClient(new NocheCache(), fetchFn);
    const first = await client.search({
      city: 'کیش',
      checkIn: '2026-12-17',
      checkOut: '2026-12-19',
      guests: 2,
      sort: 'cheapest',
    });

    expect(jabamaBody).toMatchObject({
      capacity: 2,
      date: { start: 20261217, end: 20261219 },
      sort: 'price',
      direction: 'asc',
    });
    expect(first.cached).toBe(false);
    expect(first.cityName).toBe('کیش');
    expect(first.items).toHaveLength(2);
    expect(first.items[0]).toMatchObject({
      source: 'jajiga',
      title: 'سوئیت ساحلی کیش',
      pricePerNightToman: 1_900_000,
      dateSpecificPrice: false,
      imageUrl:
        'https://storage.jajiga.com/public/pictures/medium/2026/02/14/room.jpg',
      url: 'https://www.jajiga.com/room/3257566',
    });
    expect(first.items[1]).toMatchObject({
      source: 'jabama',
      title: 'آپارتمان دوخوابه صدف',
      pricePerNightToman: 2_500_000,
      dateSpecificPrice: true,
      totalPriceText: 'جمع ۲ شب: ۵٬۰۰۰٬۰۰۰ تومان',
      bedrooms: 2,
    });
    expect(first.items[1].url).toContain(
      'https://www.jabama.com/stay/apartment-676340',
    );
    expect(first.lowestPriceToman).toBe(1_900_000);

    const second = await client.search({
      city: 'کیش',
      checkIn: '2026-12-17',
      checkOut: '2026-12-19',
      guests: 2,
      sort: 'cheapest',
    });
    expect(second.cached).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('degrades gracefully when one stay source fails and resolves unknown cities via Jajiga autocomplete', async () => {
    const fetchFn: NocheFetchFn = async (url) => {
      if (url.startsWith('https://api.jajiga.com/api/autocomplete')) {
        return jsonResponse({
          items: [
            {
              id: '555',
              label: 'تالش',
              type: 'city',
              url: '/s/talesh',
              rooms_count: 88,
            },
          ],
        });
      }
      if (url.includes('gw.jabama.com')) {
        return jsonResponse({ error: 'down' }, 503);
      }
      if (url.includes('api.jajiga.com/api/search')) {
        return jsonResponse({
          rooms: {
            items: [
              {
                id: 9001,
                title: 'کلبه جنگلی تالش',
                city_name: 'تالش',
                url: '/room/9001',
                price: 2_200_000,
                max_guest_number: 5,
              },
            ],
          },
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new NocheStaysClient(new NocheCache(), fetchFn);
    const result = await client.search({ city: 'تالش', guests: 3 });

    expect(result.cityName).toBe('تالش');
    expect(result.items).toHaveLength(1);
    expect(result.items[0].source).toBe('jajiga');
    expect(result.warnings.some((w) => w.includes('جاباما'))).toBe(true);
    expect(result.warnings[0]).toContain('منبع دیگر');
  });

  it('does not claim another source is shown when the sole selected stay source fails', async () => {
    const fetchFn: NocheFetchFn = async () =>
      jsonResponse({ error: 'down' }, 503);
    const client = new NocheStaysClient(new NocheCache(), fetchFn);
    const result = await client.search({ city: 'کیش', sources: ['jabama'] });

    expect(result.items).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('جاباما');
    expect(result.warnings[0]).not.toContain('منبع دیگر');
  });
});

describe('NocheWeatherClient (Open-Meteo)', () => {
  it('maps WMO codes to Persian descriptions', () => {
    expect(describeWmoCode(0)).toEqual({
      conditionFa: 'آفتابی و صاف',
      conditionKind: 'sunny',
    });
    expect(describeWmoCode(63).conditionKind).toBe('rain');
    expect(describeWmoCode(73).conditionKind).toBe('snow');
    expect(describeWmoCode(95).conditionKind).toBe('storm');
  });

  it('uses built-in Kish coordinates (avoiding Kishk mismatch) and returns Persian forecast days', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: NocheFetchFn = async (url) => {
      requestedUrls.push(url);
      return jsonResponse({
        daily: {
          time: ['2026-12-17', '2026-12-18'],
          weather_code: [0, 61],
          temperature_2m_min: [18.4, 17.2],
          temperature_2m_max: [25.6, 23.1],
          precipitation_probability_max: [5, 65],
          wind_speed_10m_max: [14.3, 21.8],
        },
      });
    };

    const client = new NocheWeatherClient(new NocheCache(), fetchFn);
    const now = new Date('2026-12-12T10:00:00Z');
    const result = await client.forecast(
      { city: 'کیش', dateFrom: '2026-12-17', dateTo: '2026-12-18' },
      now,
    );

    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('latitude=26.5578');
    expect(requestedUrls[0]).toContain('longitude=54.0194');
    expect(result.cityName).toBe('کیش');
    expect(result.days).toHaveLength(2);
    expect(result.days[0]).toMatchObject({
      date: '2026-12-17',
      tempMinC: 18,
      tempMaxC: 26,
      conditionFa: 'آفتابی و صاف',
      conditionKind: 'sunny',
      precipitationProbPercent: 5,
    });
    expect(result.days[1]).toMatchObject({
      date: '2026-12-18',
      conditionKind: 'rain',
      precipitationProbPercent: 65,
    });
  });

  it('warns honestly when requested dates exceed the 16-day forecast horizon', async () => {
    const fetchFn: NocheFetchFn = vi.fn();
    const client = new NocheWeatherClient(new NocheCache(), fetchFn);
    const now = new Date('2026-12-12T10:00:00Z');
    const result = await client.forecast(
      { city: 'شیراز', dateFrom: '2027-01-20', dateTo: '2027-01-22' },
      now,
    );
    expect(result.days).toEqual([]);
    expect(result.warnings[0]).toContain('۱۶ روز');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('does not leak 16-day truncation warnings from cache to valid requests with the same end date', async () => {
    const fetchFn: NocheFetchFn = vi.fn(async () =>
      jsonResponse({
        daily: {
          time: ['2026-12-26', '2026-12-27'],
          weather_code: [0, 1],
          temperature_2m_min: [10, 11],
          temperature_2m_max: [18, 19],
          precipitation_probability_max: [0, 5],
          wind_speed_10m_max: [10, 12],
        },
      }),
    );

    const client = new NocheWeatherClient(new NocheCache(), fetchFn);
    const now = new Date('2026-12-12T10:00:00Z'); // maxIso = 2026-12-27

    const truncated = await client.forecast(
      { city: 'شیراز', dateFrom: '2026-12-26', dateTo: '2026-12-30' },
      now,
    );
    expect(truncated.cached).toBe(false);
    expect(truncated.warnings.some((w) => w.includes('۱۶ روز'))).toBe(true);

    const valid = await client.forecast(
      { city: 'شیراز', dateFrom: '2026-12-26', dateTo: '2026-12-27' },
      now,
    );
    expect(valid.cached).toBe(true);
    expect(valid.warnings).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('degrades gracefully with a Persian warning when Open-Meteo fails', async () => {
    const fetchFn: NocheFetchFn = vi.fn(async () =>
      jsonResponse({ error: 'unavailable' }, 503),
    );
    const client = new NocheWeatherClient(new NocheCache(), fetchFn);
    const now = new Date('2026-12-12T10:00:00Z');

    const result = await client.forecast(
      { city: 'کیش', dateFrom: '2026-12-17', dateTo: '2026-12-18' },
      now,
    );
    expect(result.days).toEqual([]);
    expect(result.cached).toBe(false);
    expect(result.warnings.some((w) => w.includes('اختلال'))).toBe(true);
  });
});

describe('NocheBorderlessService («بدون مرز»)', () => {
  it('asks instead of guessing when a trip prompt leaves out destination, transport or party size', async () => {
    const gateway = {
      chat: vi.fn(),
      requireChatAccess: vi.fn(),
    } as unknown as AiGateway;
    const travel = { search: vi.fn() } as unknown as NocheTravelClient;
    const service = new NocheBorderlessService(
      gateway,
      {} as NocheShoppingClient,
      travel,
      { search: vi.fn() } as unknown as NocheStaysClient,
      { forecast: vi.fn() } as unknown as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );
    const res = await service.run(
      'admin-1',
      {
        prompt:
          'آخر هفته می‌خوام برم مسافرت پروازها و چند تا جا و آب‌وهوا رو بگو',
      },
      new Date('2026-12-12T10:00:00Z'),
    );
    expect(gateway.chat).not.toHaveBeenCalled();
    expect(travel.search).not.toHaveBeenCalled();
    expect(res.kind).toBe('clarify');
    expect(res.clarification?.missing).toEqual(
      expect.arrayContaining(['destination', 'origin', 'party']),
    );
    expect(res.clarification?.missing).not.toContain('dates');
    expect(res.plans).toBeUndefined();
  });

  it('builds three priced trip cards once destination, transport, origin and party are known', async () => {
    let step = 0;
    const gateway = {
      requireChatAccess: vi.fn(),
      chat: vi.fn(async () => {
        step++;
        if (step === 1) {
          return {
            content: null,
            toolCalls: [
              {
                id: 'tc-1',
                type: 'function' as const,
                function: {
                  name: 'search_travel',
                  arguments: JSON.stringify({
                    mode: 'flight',
                    origin: 'تهران',
                    destination: 'کیش',
                    date: '2026-12-17',
                  }),
                },
              },
              {
                id: 'tc-2',
                type: 'function' as const,
                function: {
                  name: 'search_stays',
                  arguments: JSON.stringify({
                    city: 'کیش',
                    checkIn: '2026-12-17',
                    checkOut: '2026-12-19',
                    guests: 2,
                  }),
                },
              },
              {
                id: 'tc-3',
                type: 'function' as const,
                function: {
                  name: 'search_weather',
                  arguments: JSON.stringify({
                    city: 'کیش',
                    dateFrom: '2026-12-17',
                    dateTo: '2026-12-19',
                  }),
                },
              },
            ],
          };
        }
        return {
          content:
            'برای آخر هفته کیش گزینهٔ عالی است: هوا آفتابی (۲۵ درجه)، پرواز تهران به کیش از ۳٫۲ میلیون تومان و اقامتگاه از ۱٫۹ میلیون تومان شروع می‌شود.',
          toolCalls: [],
        };
      }),
    } as unknown as AiGateway;

    const travel = {
      search: vi.fn(async () => ({
        query: {
          mode: 'flight' as const,
          origin: 'تهران',
          destination: 'کیش',
          date: '2026-12-17',
          passengers: 1,
        },
        originName: 'تهران',
        destinationName: 'کیش',
        jalaliDate: '1405-09-26',
        items: [
          {
            id: 'fl-1',
            provider: 'alibaba' as const,
            mode: 'flight' as const,
            title: 'پرواز ماهان',
            carrier: 'ماهان',
            origin: 'تهران',
            destination: 'کیش',
            departureTime: '08:30',
            priceToman: 3_200_000,
            seatsLeft: 5,
            url: 'https://www.alibaba.ir/flights/THR-KIH',
          },
        ],
        lowestPriceToman: 3_200_000,
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-12T10:00:00.000Z',
      })),
      searchRange: vi.fn(),
    } as unknown as NocheTravelClient;

    const stays = {
      reviewSnippets: vi.fn(async () => ['تمیز بود و دقیقاً مثل عکس‌ها.']),
      search: vi.fn(async () => ({
        query: { city: 'کیش', checkIn: '2026-12-17', checkOut: '2026-12-19' },
        cityName: 'کیش',
        checkInJalali: '1405-09-26',
        checkOutJalali: '1405-09-28',
        items: [
          {
            id: 'jj-1',
            source: 'jajiga' as const,
            title: 'سوئیت صدف کیش',
            city: 'کیش',
            pricePerNightToman: 1_900_000,
            imageUrl: 'https://storage.jajiga.com/a.jpg',
            url: 'https://www.jajiga.com/room/1',
          },
          {
            id: 'jj-2',
            source: 'jajiga' as const,
            title: 'ویلای متوسط کیش',
            city: 'کیش',
            pricePerNightToman: 3_000_000,
            url: 'https://www.jajiga.com/room/2',
          },
          {
            id: 'jj-3',
            source: 'jajiga' as const,
            title: 'ویلای ساحلی راحت',
            city: 'کیش',
            pricePerNightToman: 5_000_000,
            url: 'https://www.jajiga.com/room/3',
          },
        ],
        lowestPriceToman: 1_900_000,
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-12T10:00:00.000Z',
      })),
    } as unknown as NocheStaysClient;

    const weather = {
      forecast: vi.fn(async () => ({
        query: { city: 'کیش', dateFrom: '2026-12-17', dateTo: '2026-12-19' },
        cityName: 'کیش',
        days: [
          {
            date: '2026-12-17',
            jalaliDate: 'پنجشنبه ۲۶ آذر',
            tempMinC: 18,
            tempMaxC: 25,
            conditionFa: 'آفتابی و صاف',
            conditionKind: 'sunny' as const,
            precipitationProbPercent: 0,
          },
        ],
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-12T10:00:00.000Z',
      })),
    } as unknown as NocheWeatherClient;

    const service = new NocheBorderlessService(
      gateway,
      {} as NocheShoppingClient,
      travel,
      stays,
      weather,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );

    const res = await service.run(
      'admin-1',
      {
        prompt: 'آخر هفته از تهران با پرواز برم کیش، ۲ نفر',
      },
      new Date('2026-12-12T10:00:00Z'),
    );

    expect(gateway.chat).not.toHaveBeenCalled();
    expect(res.kind).toBe('trip');
    expect(res.plans?.map((plan) => plan.label)).toEqual([
      'ارزان',
      'متعادل',
      'راحت',
    ]);
    expect(res.plans?.[0].costToman).toBe(1_900_000 * 2 + 3_200_000 * 2);
    expect(res.plans?.[0].weatherSummary).toContain('آفتابی');
    expect(res.plans?.[0].weatherSummary).toContain('۱۸');
    expect(res.plans?.[0].weatherSummary).not.toContain('18');
    expect(res.plans?.[0].stays[0].item.imageUrl).toContain('jajiga.com');
    expect(res.plans?.[2].stays[0].reviewSnippets[0]).toContain('تمیز');
    expect(res.answer).toContain('کیش');
    expect(res.answer).not.toContain('فرض شد');
  });

  it('states the defaults when the user skips the clarifying question', async () => {
    const stays = {
      reviewSnippets: vi.fn(async () => []),
      search: vi.fn(async () => ({
        query: { city: 'کیش' },
        cityName: 'کیش',
        items: [
          {
            id: 'jj-1',
            source: 'jajiga' as const,
            title: 'سوئیت',
            city: 'کیش',
            pricePerNightToman: 1_000_000,
            url: 'https://www.jajiga.com/room/1',
          },
        ],
        lowestPriceToman: 1_000_000,
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-12T10:00:00.000Z',
      })),
    } as unknown as NocheStaysClient;
    const service = new NocheBorderlessService(
      { chat: vi.fn(), requireChatAccess: vi.fn() } as unknown as AiGateway,
      {} as NocheShoppingClient,
      {
        search: vi.fn(async () => ({ items: [], warnings: [] })),
        searchRange: vi.fn(),
      } as unknown as NocheTravelClient,
      stays,
      {
        forecast: vi.fn(async () => ({
          days: [],
          warnings: [],
          cityName: 'کیش',
        })),
      } as unknown as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );
    const res = await service.run(
      'admin-1',
      {
        prompt: 'خودت با پیش‌فرض بهینه جواب بده',
        history: [
          { role: 'user', content: 'آخر هفته سفر می‌خوام' },
          {
            role: 'assistant',
            content: 'قبل از پیشنهاد باید این‌ها روشن باشد: مقصد کجاست؟',
          },
        ],
      },
      new Date('2026-12-12T10:00:00Z'),
    );
    expect(res.kind).toBe('trip');
    expect(res.answer).toContain(
      'فرض شد مقصد کیش و پرواز و مبدأ تهران و ۲ نفر',
    );
    expect(res.answer).toContain('برای تغییر بگو');
  });

  it('searches a pure product with its budget and does not call shopping for a mixed prompt', async () => {
    const search = vi.fn(async () => ({
      query: { query: 'گوشی', sort: 'cheapest' as const },
      items: [],
      lowestPriceToman: null,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00.000Z',
    }));
    const gateway = {
      requireChatAccess: vi.fn(),
      chat: vi.fn(async () => ({ content: 'نرخ دلار.', toolCalls: [] })),
    };
    const service = new NocheBorderlessService(
      gateway as unknown as AiGateway,
      { search } as unknown as NocheShoppingClient,
      {} as NocheTravelClient,
      {} as NocheStaysClient,
      {} as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );
    const shop = await service.run(
      'admin-1',
      { prompt: 'یه گوشی تا ۳۰ میلیون از دیجی‌کالا' },
      new Date('2026-12-12T10:00:00Z'),
    );
    expect(shop.kind).toBe('shopping');
    expect(shop.answer).not.toContain('بودجه را نگفتی');
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'گوشی', maxPriceToman: 30_000_000 }),
    );
    expect(gateway.chat).not.toHaveBeenCalled();

    const mixed = await service.run(
      'admin-1',
      {
        prompt:
          'یه گوشی تا ۳۰ میلیون تو دیجی‌کالا و دیوار تهران ببین و قیمت دلار امروز رو هم بگو.',
      },
      new Date('2026-12-12T10:00:00Z'),
    );
    expect(mixed.kind).toBe('other');
    expect(search).toHaveBeenCalledTimes(1);
    expect(gateway.chat).toHaveBeenCalled();
  });

  it('passes minPriceToman, maxPriceToman and gaming attributes to shopping search (PG-087)', async () => {
    const search = vi.fn(async () => ({
      query: {
        query: 'لپ تاپ گیمینگ',
        minPriceToman: 150_000_000,
        maxPriceToman: 250_000_000,
        sort: 'cheapest' as const,
      },
      items: [
        {
          id: 'dk-victus',
          source: 'digikala' as const,
          title: 'لپ‌تاپ اچ‌پی Victus 15 RTX3050 6GB',
          priceToman: 243_266_600,
          url: 'https://www.digikala.com/product/dkp-1/',
          inStock: true,
        },
      ],
      lowestPriceToman: 243_266_600,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-24T10:00:00.000Z',
    }));
    const gateway = { chat: vi.fn(), requireChatAccess: vi.fn() };
    const service = new NocheBorderlessService(
      gateway as unknown as AiGateway,
      { search } as unknown as NocheShoppingClient,
      {} as NocheTravelClient,
      {} as NocheStaysClient,
      {} as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );

    const res = await service.run(
      'admin-1',
      {
        prompt:
          'ی لپتاپ میخوام تا سقف ۲۵۰ میلیون ک بتونم باهاش بازی هم انجام بدم و کف قیمت ۱۵۰ میلیون',
      },
      new Date('2026-12-24T10:00:00Z'),
    );

    expect(res.kind).toBe('shopping');
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        minPriceToman: 150_000_000,
        maxPriceToman: 250_000_000,
        query: expect.stringContaining('گیمینگ'),
      }),
      {
        attributes: {
          category: 'laptop',
          gaming: true,
          discreteGpu: true,
        },
      },
    );
    expect(res.answer).toContain('۱۵۰ میلیون تومان تا ۲۵۰ میلیون تومان');
    expect(res.answer).toContain('گیمینگ با گرافیک مجزا');
    expect(gateway.chat).not.toHaveBeenCalled();
  });

  it('isolates tool failures without crashing the rest of the borderless turn', async () => {
    let step = 0;
    const gateway = {
      requireChatAccess: vi.fn(),
      chat: vi.fn(async () => {
        step++;
        if (step === 1) {
          return {
            content: null,
            toolCalls: [
              {
                id: 'tc-1',
                type: 'function' as const,
                function: {
                  name: 'search_stays',
                  arguments: JSON.stringify({ city: 'رامسر' }),
                },
              },
              {
                id: 'tc-2',
                type: 'function' as const,
                function: {
                  name: 'search_weather',
                  arguments: JSON.stringify({ city: 'رامسر' }),
                },
              },
            ],
          };
        }
        return {
          content: 'آب‌وهوای رامسر دریافت شد اما سرویس اقامتگاه خطا داد.',
          toolCalls: [],
        };
      }),
    } as unknown as AiGateway;

    const stays = {
      search: vi.fn(async () => {
        throw new Error('upstream 503');
      }),
    } as unknown as NocheStaysClient;

    const weather = {
      forecast: vi.fn(async () => ({
        query: { city: 'رامسر' },
        cityName: 'رامسر',
        days: [
          {
            date: '2026-12-17',
            jalaliDate: 'پنجشنبه ۲۶ آذر',
            tempMinC: 9,
            tempMaxC: 15,
            conditionFa: 'بارانی',
            conditionKind: 'rain' as const,
          },
        ],
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-12T10:00:00.000Z',
      })),
    } as unknown as NocheWeatherClient;

    const service = new NocheBorderlessService(
      gateway,
      {} as NocheShoppingClient,
      {} as NocheTravelClient,
      stays,
      weather,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );

    const res = await service.run('admin-1', { prompt: 'قیمت سکه امروز چنده' });
    expect(res.calls[0].status).toBe('error');
    expect(res.calls[1].status).toBe('ok');
    expect(res.weather).toHaveLength(1);
    expect(res.answer).toContain('رامسر');
  });
});

describe('NocheUnderstandService & preview allowlist & admin tools (PG-063)', () => {
  it('routes stays and borderless requests cleanly', () => {
    const staysRes = interpretUnderstanding(
      {
        kind: 'stays',
        summary: 'اقامتگاه در رامسر',
        city: 'رامسر',
        guests: 4,
        maxPriceToman: 5_000_000,
        sources: ['jabama', 'jajiga'],
        sort: 'cheapest',
      },
      '2026-12-12',
      'stays',
      'ویلا تو رامسر آخر هفته برای ۴ نفر',
    );
    expect(staysRes.kind).toBe('stays');
    if (staysRes.kind === 'stays') {
      expect(staysRes.stays.city).toBe('رامسر');
      expect(staysRes.stays.checkIn).toBe('2026-12-17');
      expect(staysRes.stays.checkOut).toBe('2026-12-18');
      expect(staysRes.stays.guests).toBe(4);
    }

    const borderlessRes = interpretUnderstanding(
      { kind: 'borderless', summary: 'پیشنهاد سفر آخر هفته' },
      '2026-12-12',
      'shopping',
      'آخر هفته می‌خوام برم مسافرت پروازها و چند تا جا و آب‌وهوا رو بگو',
    );
    expect(borderlessRes).toEqual({
      kind: 'borderless',
      summary: 'پیشنهاد سفر آخر هفته',
      prompt:
        'آخر هفته می‌خوام برم مسافرت پروازها و چند تا جا و آب‌وهوا رو بگو',
    });
  });

  it('allowlists jabama.com and jajiga.com for safe HTTPS preview', () => {
    expect(
      nochePreviewUrl('https://www.jabama.com/stay/apartment-676340'),
    ).toBe('https://www.jabama.com/stay/apartment-676340');
    expect(nochePreviewUrl('https://www.jajiga.com/room/3257566')).toBe(
      'https://www.jajiga.com/room/3257566',
    );
    expect(nochePreviewUrl('http://www.jajiga.com/room/3257566')).toBeNull();
  });

  it('registers noche_search_stays and noche_search_weather for ADMIN users', () => {
    const access = new NocheAccessService(
      { get: () => 'admin_only' } as never,
      { user: { findUnique: vi.fn() } } as never,
    );
    const collector = new ToolCollector('admin-1', 'ADMIN');
    nocheTools(collector, {
      access,
      shopping: {} as NocheShoppingClient,
      travel: {} as NocheTravelClient,
      watches: {} as NocheWatchService,
      divar: {} as NocheDivarClient,
      prices: {} as NochePricesClient,
      stays: {} as NocheStaysClient,
      weather: {} as NocheWeatherClient,
    });
    const names = collector.definitions().map((d) => d.function.name);
    expect(names).toContain('noche_search_stays');
    expect(names).toContain('noche_search_weather');
  });

  it('throws GatewayTimeoutException when total deadline is exhausted before any tool call', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValueOnce(1_000).mockReturnValue(100_000);
    const gateway = { chat: vi.fn(), requireChatAccess: vi.fn() };
    const service = new NocheBorderlessService(
      gateway as unknown as AiGateway,
      {} as NocheShoppingClient,
      {} as NocheTravelClient,
      {} as NocheStaysClient,
      {} as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );

    try {
      await expect(
        service.run('user-1', { prompt: 'سوال کلی بدون قالب ثابت' }),
      ).rejects.toThrow(GatewayTimeoutException);
      expect(gateway.chat).not.toHaveBeenCalled();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('returns gathered tool results with a warning when a follow-up AI step fails', async () => {
    const weatherResult = {
      city: 'tehran',
      cityName: 'تهران',
      dateFrom: '2026-12-25',
      dateTo: '2026-12-25',
      days: [],
      warnings: [],
      cached: false,
      fetchedAt: '2026-12-24T09:00:00.000Z',
    };
    const gateway = {
      requireChatAccess: vi.fn(),
      chat: vi
        .fn()
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-1',
              type: 'function',
              function: {
                name: 'search_weather',
                arguments: JSON.stringify({ city: 'تهران' }),
              },
            },
          ],
        })
        .mockRejectedValueOnce(new Error('upstream timeout')),
    };
    const weather = {
      forecast: vi.fn(async () => weatherResult),
    };
    const service = new NocheBorderlessService(
      gateway as unknown as AiGateway,
      {} as NocheShoppingClient,
      {} as NocheTravelClient,
      {} as NocheStaysClient,
      weather as unknown as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );

    const res = await service.run('user-1', {
      prompt: 'بررسی آزاد و ترکیبی هوا و برنامه',
    });

    expect(res.calls).toHaveLength(1);
    expect(res.weather).toEqual([weatherResult]);
    expect(res.warnings).toContain(
      'جمع‌بندی هوش مصنوعی کامل نشد؛ نتایج زندهٔ گرفته‌شده را ببین.',
    );
    expect(gateway.chat.mock.calls[0]?.[2]?.timeout).toBeLessThanOrEqual(
      60_000,
    );
  });

  it('uses Wednesday departure, 3-day stay and live flight price for the owner Kish prompt (PG-088)', async () => {
    const staysSearch = vi.fn(async (query) => ({
      query,
      cityName: 'کیش',
      checkInJalali: '1405-10-09',
      checkOutJalali: '1405-10-11',
      items: [
        {
          id: 's1',
          source: 'jabama' as const,
          title: 'سوئیت اقتصادی',
          city: 'کیش',
          pricePerNightToman: 2_000_000,
          url: 'https://www.jabama.com/stay/s1',
        },
        {
          id: 's2',
          source: 'jajiga' as const,
          title: 'آپارتمان متعادل',
          city: 'کیش',
          pricePerNightToman: 3_500_000,
          url: 'https://www.jajiga.com/room/s2',
        },
        {
          id: 's3',
          source: 'jabama' as const,
          title: 'ویلای راحت',
          city: 'کیش',
          pricePerNightToman: 5_000_000,
          url: 'https://www.jabama.com/stay/s3',
        },
      ],
      lowestPriceToman: 2_000_000,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-24T16:30:00.000Z',
    }));
    const travelSearch = vi.fn(async (query) => ({
      query,
      originName: 'تهران',
      destinationName: 'کیش',
      jalaliDate: '1405-10-09',
      items: [
        {
          id: 'fl-1',
          provider: 'alibaba' as const,
          mode: 'flight' as const,
          title: 'پرواز مهر',
          carrier: 'هواپیمایی مهر',
          origin: 'تهران',
          destination: 'کیش',
          departureTime: '06:00',
          priceToman: 10_500_000,
          url: 'https://www.alibaba.ir/flights/THR-KIH',
        },
      ],
      lowestPriceToman: 10_500_000,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-24T16:30:00.000Z',
    }));
    const weatherForecast = vi.fn(async () => ({
      cityName: 'کیش',
      days: [],
      warnings: [],
    }));
    const service = new NocheBorderlessService(
      { chat: vi.fn(), requireChatAccess: vi.fn() } as unknown as AiGateway,
      {} as NocheShoppingClient,
      {
        search: travelSearch,
        searchRange: vi.fn(),
      } as unknown as NocheTravelClient,
      {
        search: staysSearch,
        reviewSnippets: vi.fn(async () => []),
      } as unknown as NocheStaysClient,
      { forecast: weatherForecast } as unknown as NocheWeatherClient,
      {} as NocheDivarClient,
      {} as NochePricesClient,
    );

    const res = await service.run(
      'user-1',
      {
        prompt: 'خودت انتخاب کن',
        history: [
          {
            role: 'user',
            content: 'چهارشنبه تهران به کیش رو با پرواز میخوام برم سه روزه',
          },
          {
            role: 'assistant',
            content: 'قبل از پیشنهاد باید این‌ها روشن باشد: چند نفر هستید؟',
          },
        ],
      },
      new Date('2026-12-24T16:30:00Z'),
    );

    expect(res.kind).toBe('trip');
    expect(travelSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'flight',
        origin: 'تهران',
        destination: 'کیش',
        date: '2026-12-30',
        passengers: 2,
      }),
    );
    expect(staysSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        city: 'کیش',
        checkIn: '2026-12-30',
        checkOut: '2027-01-01',
        guests: 2,
      }),
    );
    expect(res.plans).toHaveLength(3);
    expect(res.plans.every((plan) => plan.nights === 2)).toBe(true);
    expect(res.plans.every((plan) => plan.costToman !== null)).toBe(true);
    expect(res.plans[0]?.costToman).toBe(2 * 2_000_000 + 2 * 10_500_000);
    expect(res.answer).toContain('چهارشنبه');
    expect(res.answer).toContain('۲ شب');
    expect(res.answer).not.toContain('آخر هفته');
  });
});
