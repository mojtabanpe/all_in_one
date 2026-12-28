import {
  BadRequestException,
  ForbiddenException,
  Logger,
  type ExecutionContext,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AiGateway } from '@all-in-one/api/ai';
import type { PrismaService } from '@all-in-one/api/db';
import {
  createNocheWatchSchema,
  updateNocheWatchSchema,
} from '@all-in-one/shared/schemas';
import type { PushService } from '../push/push.service';
import { ToolCollector } from '../tools/tool-collector';
import { nocheTools } from '../tools/noche-tools';
import { isoToJalaliSlug, resolveIranCity } from './iran-cities';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheCache } from './noche-cache';
import { checkTravelRange, daysBetween, parseTravelDates } from './noche-dates';
import {
  NocheShoppingClient,
  type NocheFetchFn,
} from './noche-shopping.client';
import { ALIBABA_TRAIN_STATIONS } from './alibaba-train-stations';
import { NocheLocationsService, pickPlace } from './noche-locations';
import { NocheTravelClient } from './noche-travel.client';
import {
  DIVAR_PERSONAL_UNSUPPORTED_WARNING,
  findPersonalFilterKey,
  matchDivarCity,
  NocheDivarClient,
  parseTomanText,
} from './noche-divar.client';
import { NochePricesClient, parseTgju } from './noche-prices.client';
import {
  interpretUnderstanding,
  NOCHE_ASK_WHAT,
  NocheUnderstandService,
} from './noche-understand.service';
import {
  evaluateWatchAlert,
  NocheWatchService,
  type NocheAlertSender,
} from './noche-watch.service';

function mockConfig(
  values: Record<string, string | undefined> = {},
): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function mockExecutionContext(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

/** Digikala discovery search payload (PG-046 shape). */
function digikalaDiscovery(products: unknown[]): unknown {
  return {
    status: 200,
    data: {
      widgets: [
        {
          type: 'vertical_product_listing',
          data: {
            total_hits: products.length,
            widgets: products.map((data) => ({ type: 'product', data })),
          },
        },
      ],
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Test copies of Alibaba's location answers (airports list and bus terminal search). */
const AIRPORTS = [
  ['تهران', 'THR', 'Tehran'],
  ['کرمان', 'KER', 'Kerman'],
  ['سیرجان', 'SYJ', 'Sirjan'],
  ['کیش', 'KIH', 'Kish'],
  ['گناباد', 'MDN', 'Gonabad'],
  ['گناباد', 'GND', 'Gonabad'],
] as const;
const BUS_CITIES = [
  ['تهران', '11320000', 'استان تهران'],
  ['کرمان', '45310000', 'استان کرمان'],
  ['سیرجان', '45390000', 'استان کرمان'],
  ['کرمانشاه', '71310000', 'استان کرمانشاه'],
  // Test-only pair: one town name in two provinces.
  ['آبادی نمونه', '93990001', 'استان یزد'],
  ['آبادی نمونه (فارس )', '41990002', 'استان فارس'],
] as const;

function alibabaLocationsFetch(
  route?: (url: string, init?: RequestInit) => Response | undefined,
) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const routed = route?.(url, init);
    if (routed) return routed;
    if (url.endsWith('/basic-info/airports/domestic')) {
      return jsonResponse({
        success: true,
        result: AIRPORTS.map(([name, domainCode, en]) => ({
          name,
          domainCode,
          displayName: [
            { language: 'en-US', value: en },
            { language: 'fa-IR', value: name },
          ],
          isPopular: false,
        })),
      });
    }
    if (url.includes('/bus/stations?filter=')) {
      const filter = decodeURIComponent(url.split('filter=')[1]);
      const term = /ct:'([^']*)'/.exec(filter)?.[1] ?? '';
      const items = BUS_CITIES.filter(([name]) => name.includes(term)).map(
        ([name, domainCode, province], id) => ({
          id,
          parentId: null,
          domainCode,
          name,
          province: { name: province },
          country: { domainCode: 'IRN' },
          displayNames: [{ language: 'fa-IR', value: name }],
        }),
      );
      return jsonResponse({
        success: true,
        result: { items, totalRecordCount: items.length },
      });
    }
    return jsonResponse({}, 404);
  });
}

describe('NocheAccessService & NocheAccessGuard', () => {
  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'admin-1'
          ? { id: 'admin-1', role: 'ADMIN' }
          : { id: where.id, role: 'CUSTOMER' },
      ),
    },
  } as unknown as PrismaService;

  it('allows signed-in customers by default', async () => {
    const access = new NocheAccessService(mockConfig(), prisma);
    expect(access.mode()).toBe('public');
    await expect(
      access.assertCanAccessUserId('cust-1'),
    ).resolves.toBeUndefined();
  });

  it('blocks customers with 403 when the admin-only switch is configured', async () => {
    const access = new NocheAccessService(
      mockConfig({ NOCHE_ACCESS_MODE: 'admin_only' }),
      prisma,
    );
    const guard = new NocheAccessGuard(access);

    expect(access.mode()).toBe('admin_only');
    expect(
      guard.canActivate(mockExecutionContext({ id: 'admin-1', role: 'ADMIN' })),
    ).toBe(true);
    expect(() =>
      guard.canActivate(
        mockExecutionContext({ id: 'cust-1', role: 'CUSTOMER' }),
      ),
    ).toThrow(ForbiddenException);
    expect(() => guard.canActivate(mockExecutionContext(undefined))).toThrow(
      ForbiddenException,
    );

    await expect(
      access.assertCanAccessUserId('admin-1'),
    ).resolves.toBeUndefined();
    await expect(access.assertCanAccessUserId('cust-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('keeps the beta allowlist and explicit public mode available', () => {
    const betaAccess = new NocheAccessService(
      mockConfig({
        NOCHE_ACCESS_MODE: 'beta',
        NOCHE_BETA_USER_IDS: 'beta-user-1, beta-user-2',
      }),
      prisma,
    );
    expect(betaAccess.canAccessUser({ id: 'admin-1', role: 'ADMIN' })).toBe(
      true,
    );
    expect(
      betaAccess.canAccessUser({ id: 'beta-user-1', role: 'CUSTOMER' }),
    ).toBe(true);
    expect(betaAccess.canAccessUser({ id: 'cust-9', role: 'CUSTOMER' })).toBe(
      false,
    );

    const publicAccess = new NocheAccessService(
      mockConfig({ NOCHE_ACCESS_MODE: 'public' }),
      prisma,
    );
    expect(publicAccess.canAccessUser({ id: 'cust-9', role: 'CUSTOMER' })).toBe(
      true,
    );
  });

  it('keeps assistant tools restricted in admin-only mode', async () => {
    const access = new NocheAccessService(
      mockConfig({ NOCHE_ACCESS_MODE: 'admin_only' }),
      prisma,
    );
    const cache = new NocheCache();
    const shopping = new NocheShoppingClient(
      cache,
      vi.fn() as unknown as NocheFetchFn,
    );
    const travel = new NocheTravelClient(
      cache,
      vi.fn() as unknown as NocheFetchFn,
    );
    const watches = {} as unknown as NocheWatchService;
    const divar = {} as unknown as NocheDivarClient;
    const prices = {} as unknown as NochePricesClient;

    const customerCollector = new ToolCollector('cust-1', 'CUSTOMER');
    if (access.canAccessUser({ id: 'cust-1', role: 'CUSTOMER' })) {
      nocheTools(customerCollector, {
        access,
        shopping,
        travel,
        watches,
        divar,
        prices,
      });
    }
    expect(customerCollector.names).toEqual([]);
    expect(customerCollector.availableGroups()).not.toContain('noche');

    const adminCollector = new ToolCollector('admin-1', 'ADMIN');
    if (access.canAccessUser({ id: 'admin-1', role: 'ADMIN' })) {
      nocheTools(adminCollector, {
        access,
        shopping,
        travel,
        watches,
        divar,
        prices,
      });
    }
    expect(adminCollector.names).toContain('noche_search_shopping');
    expect(adminCollector.names).toContain('noche_search_travel');
    expect(adminCollector.names).toContain('noche_pin_watch');
    expect(adminCollector.names).toContain('noche_search_divar');
    expect(adminCollector.names).toContain('noche_prices');

    // Defense-in-depth: even if tools were registered on a customer sink, calling rejects
    const forcedCustomer = new ToolCollector('cust-1', 'CUSTOMER');
    nocheTools(forcedCustomer, {
      access,
      shopping,
      travel,
      watches,
      divar,
      prices,
    });
    const res = await forcedCustomer.call(
      'noche_search_shopping',
      JSON.stringify({ query: 'گوشی' }),
    );
    expect(res.ok).toBe(false);
    expect(res.text).toContain('موقتاً در دسترس نیست');
    for (const [name, args] of [
      ['noche_search_divar', { query: 'یخچال', city: 'تهران' }],
      ['noche_prices', {}],
    ] as const) {
      const blocked = await forcedCustomer.call(name, JSON.stringify(args));
      expect(blocked.ok).toBe(false);
      expect(blocked.text).toContain('موقتاً در دسترس نیست');
    }
  });
});

describe('NocheShoppingClient', () => {
  it('merges Digikala (Rial->Toman) and Torob (Toman), filters by budget, and caches', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.digikala.com')) {
        return jsonResponse(
          digikalaDiscovery([
            {
              id: 101,
              title_fa: 'گوشی سامسونگ A55',
              status: 'marketable',
              url: { uri: '/product/dkp-101/' },
              rating: { rate: 88 },
              default_variant: { price: { selling_price: 250_000_000 } }, // 25M Toman
            },
            {
              id: 102,
              title_fa: 'گوشی گران خارج از بودجه',
              status: 'marketable',
              url: { uri: '/product/dkp-102/' },
              default_variant: { price: { selling_price: 1_500_000_000 } }, // 150M Toman
            },
          ]),
        );
      }
      return jsonResponse({
        results: [
          {
            random_key: 'abc123',
            name1: 'گوشی سامسونگ A55 256GB',
            price: 23_500_000, // 23.5M Toman
            shop_text: 'در ۱۸ فروشگاه',
            web_client_absolute_url: '/p/abc123/',
          },
        ],
      });
    });

    const client = new NocheShoppingClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );

    const first = await client.search({
      query: 'گوشی سامسونگ',
      maxPriceToman: 100_000_000,
      sort: 'cheapest',
    });
    expect(first.cached).toBe(false);
    expect(first.warnings).toEqual([]);
    expect(first.items).toHaveLength(2);
    expect(first.items[0].source).toBe('torob');
    expect(first.items[0].priceToman).toBe(23_500_000);
    expect(first.items[0].url).toBe('https://torob.com/p/abc123/');
    expect(first.items[1].source).toBe('digikala');
    expect(first.items[1].priceToman).toBe(25_000_000);
    expect(first.items[1].url).toBe(
      'https://www.digikala.com/product/dkp-101/',
    );
    expect(first.lowestPriceToman).toBe(23_500_000);

    // Repeat identical query hits shared cache
    const second = await client.search({
      query: 'گوشی سامسونگ',
      maxPriceToman: 100_000_000,
      sort: 'cheapest',
    });
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 Digikala + 1 Torob total
  });

  it('degrades gracefully when one source returns HTML/error or times out', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.digikala.com')) {
        return new Response('<html>Blocked</html>', { status: 403 });
      }
      return jsonResponse({
        results: [
          {
            random_key: 'ok1',
            name1: 'ایرپاد اپل',
            price: 9_800_000,
            web_client_absolute_url: '/p/ok1/',
          },
        ],
      });
    });

    const client = new NocheShoppingClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.search({ query: 'ایرپاد' });
    expect(res.items).toHaveLength(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('دیجی‌کالا');
    expect(res.warnings[0]).toContain('403');
  });

  describe('Digikala edge cookie redirect and discovery endpoint (PG-046)', () => {
    const product = {
      id: 201,
      title_fa: 'هدفون بی‌سیم',
      status: 'marketable',
      url: { uri: '/product/dkp-201/' },
      images: {
        main: { url: ['https://dkstatics-public.digikala.com/a.jpg'] },
      },
      default_variant: { price: { selling_price: 30_000_000 } },
    };
    const torobEmpty = () => jsonResponse({ results: [] });

    it('replays the DigiCDN cookie after a 307 to the same URL and reuses it', async () => {
      const digikalaCalls: {
        url: string;
        cookie: string | null;
        redirect?: string;
      }[] = [];
      const fetchMock = vi.fn(
        async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          if (!url.includes('api.digikala.com')) return torobEmpty();
          const cookie = new Headers(init?.headers).get('cookie');
          digikalaCalls.push({ url, cookie, redirect: init?.redirect });
          if (!cookie?.includes('digicdn_cookie=abc')) {
            return new Response(null, {
              status: 307,
              headers: {
                location: url,
                'set-cookie':
                  'digicdn_cookie=abc; Path=/; Domain=.digikala.com; HttpOnly; Secure',
              },
            });
          }
          return jsonResponse(digikalaDiscovery([product]));
        },
      );
      const client = new NocheShoppingClient(
        new NocheCache(),
        fetchMock as unknown as NocheFetchFn,
      );

      const res = await client.search({ query: 'هدفون', sort: 'cheapest' });
      expect(res.warnings).toEqual([]);
      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toMatchObject({
        source: 'digikala',
        priceToman: 3_000_000,
        url: 'https://www.digikala.com/product/dkp-201/',
        imageUrl: 'https://dkstatics-public.digikala.com/a.jpg',
      });
      expect(digikalaCalls).toHaveLength(2);
      expect(digikalaCalls[0].cookie).toBeNull();
      expect(digikalaCalls[0].redirect).toBe('manual');
      const searchUrl = new URL(digikalaCalls[1].url);
      expect(searchUrl.pathname).toBe('/discovery/api/v2/search');
      expect(searchUrl.searchParams.get('q')).toBe('هدفون');
      expect(searchUrl.searchParams.get('sort')).toBe('20');

      // A second, different search sends the saved cookie straight away.
      await client.search({ query: 'کیبورد' });
      expect(digikalaCalls).toHaveLength(3);
      expect(digikalaCalls[2].cookie).toContain('digicdn_cookie=abc');
    });

    it('stops an endless edge redirect with a clear log reason and a warning', async () => {
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (!url.includes('api.digikala.com')) return torobEmpty();
        return new Response(null, { status: 307, headers: { location: url } });
      });
      const client = new NocheShoppingClient(
        new NocheCache(),
        fetchMock as unknown as NocheFetchFn,
      );
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);

      const res = await client.search({ query: 'هدفون' });
      expect(res.items).toEqual([]);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).toContain('دیجی‌کالا');
      // 1 first request + 3 followed redirects, then give up (no infinite loop).
      expect(
        fetchMock.mock.calls.filter(([u]) => String(u).includes('digikala')),
      ).toHaveLength(4);
      expect(String(warn.mock.calls[0]?.[0])).toContain('redirect loop');
      warn.mockRestore();
    });

    it('logs the hidden fetch cause and reports a 404 from a retired endpoint', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const failing = new NocheShoppingClient(
        new NocheCache(),
        vi.fn(async () => {
          throw new TypeError('fetch failed', {
            cause: new Error('redirect count exceeded'),
          });
        }) as unknown as NocheFetchFn,
      );
      const res = await failing.search({
        query: 'هدفون',
        sources: ['digikala'],
      });
      expect(res.warnings).toHaveLength(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain(
        'fetch failed [cause: Error: redirect count exceeded]',
      );

      const notFound = new NocheShoppingClient(
        new NocheCache(),
        vi.fn(async () =>
          jsonResponse({ status: 404 }, 404),
        ) as unknown as NocheFetchFn,
      );
      const res404 = await notFound.search({
        query: 'هدفون',
        sources: ['digikala'],
      });
      expect(res404.warnings[0]).toContain('404');
      warn.mockRestore();
    });

    it('still reads the legacy data.products shape', async () => {
      const client = new NocheShoppingClient(
        new NocheCache(),
        vi.fn(async () =>
          jsonResponse({ data: { products: [product] } }),
        ) as unknown as NocheFetchFn,
      );
      const res = await client.search({
        query: 'هدفون',
        sources: ['digikala'],
      });
      expect(res.warnings).toEqual([]);
      expect(res.items.map((i) => i.id)).toEqual(['dk-201']);
    });
  });
});

describe('NocheTravelClient & Iran cities', () => {
  it('resolves Persian/English cities and formats Jalali booking date', () => {
    expect(resolveIranCity('تهران')?.iata).toBe('THR');
    expect(resolveIranCity('Kerman')?.iata).toBe('KER');
    expect(isoToJalaliSlug('2026-12-15')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('fetches Alibaba domestic flights, converts Rial->Toman, filters sold-out seats, and caches', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/flights/domestic/available')) {
        return jsonResponse({
          success: true,
          result: { requestId: 'REQ-123' },
        });
      }
      if (url.includes('/flights/domestic/available/REQ-123')) {
        return jsonResponse({
          success: true,
          result: {
            isCompleted: true,
            departing: [
              {
                uniqueKey: 'fl-1',
                airlineName: 'ماهان',
                flightNumber: '1053',
                leaveDateTime: '2026-12-15T23:00:00',
                arrivalDateTime: '2026-12-16T00:30:00',
                priceAdult: 131_890_000, // 13,189,000 Toman
                seat: 8,
                classTypeName: 'اکونومی',
                isAllowedToBuy: true,
              },
              {
                uniqueKey: 'fl-soldout',
                airlineName: 'ایران‌ایر',
                flightNumber: '200',
                leaveDateTime: '2026-12-15T10:00:00',
                priceAdult: 90_000_000,
                seat: 0,
                isAllowedToBuy: true,
              },
            ],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const client = new NocheTravelClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.search({
      mode: 'flight',
      origin: 'تهران',
      destination: 'کرمان',
      date: '2026-12-15',
      passengers: 1,
    });
    expect(res.cached).toBe(false);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].carrier).toBe('ماهان');
    expect(res.items[0].priceToman).toBe(13_189_000);
    expect(res.items[0].departureTime).toBe('23:00');
    expect(res.items[0].url).toContain(
      'https://www.alibaba.ir/flights/THR-KER',
    );

    const cached = await client.search({
      mode: 'flight',
      origin: 'تهران',
      destination: 'کرمان',
      date: '2026-12-15',
      passengers: 1,
    });
    expect(cached.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('NocheWatchService opt-in alert rule', () => {
  it('evaluateWatchAlert NEVER fires when notifyOnChange is false', () => {
    const decision = evaluateWatchAlert(
      {
        notifyOnChange: false,
        targetPriceToman: 50_000_000,
        lowestPriceToman: 60_000_000,
        resultCount: 0,
        lastCheckedAt: new Date('2026-12-10T10:00:00Z'),
        lastNotifiedAt: null,
        lastNotifiedPriceToman: null,
      },
      40_000_000,
      3,
      new Date('2026-12-10T14:00:00Z'),
    );
    expect(decision.send).toBe(false);
  });

  it('evaluateWatchAlert fires on price drop or availability opening when notifyOnChange is true', () => {
    const priceDrop = evaluateWatchAlert(
      {
        notifyOnChange: true,
        targetPriceToman: null,
        lowestPriceToman: 60_000_000,
        resultCount: 3,
        lastCheckedAt: new Date('2026-12-10T10:00:00Z'),
        lastNotifiedAt: null,
        lastNotifiedPriceToman: null,
      },
      54_000_000,
      3,
      new Date('2026-12-10T14:00:00Z'),
    );
    expect(priceDrop).toEqual({ send: true, reason: 'price_drop' });

    const opened = evaluateWatchAlert(
      {
        notifyOnChange: true,
        targetPriceToman: null,
        lowestPriceToman: null,
        resultCount: 0,
        lastCheckedAt: new Date('2026-12-10T10:00:00Z'),
        lastNotifiedAt: null,
        lastNotifiedPriceToman: null,
      },
      12_000_000,
      2,
      new Date('2026-12-10T14:00:00Z'),
    );
    expect(opened).toEqual({ send: true, reason: 'availability_opened' });
  });

  it('defaults notifyOnChange to false on pin and sends alert only when explicitly opted in', async () => {
    let storedWatch: Record<string, unknown> | null = null;
    const prisma = {
      nocheWatch: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          storedWatch = {
            id: 'watch-1',
            userId: data['userId'],
            domain: data['domain'],
            title: data['title'],
            queryJson: data['queryJson'],
            notifyOnChange: data['notifyOnChange'],
            targetPriceToman: data['targetPriceToman'] ?? null,
            refreshIntervalHours: data['refreshIntervalHours'] ?? 4,
            refreshIntervalMinutes: data['refreshIntervalMinutes'] ?? 240,
            paused: false,
            lowestPriceToman: null,
            previousLowestPriceToman: null,
            resultCount: 0,
            previousResultCount: null,
            topItemsJson: [],
            lastStatus: 'idle',
            lastError: null,
            lastCheckedAt: null,
            lastNotifiedAt: null,
            lastNotifiedPriceToman: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          return storedWatch;
        }),
        findFirst: vi.fn(async () => storedWatch),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          storedWatch = { ...storedWatch, ...data, updatedAt: new Date() };
          return storedWatch;
        }),
      },
    } as unknown as PrismaService;

    let currentPrice = 50_000_000;
    const shopping = {
      search: vi.fn(async (q: unknown) => ({
        query: q,
        items: [
          {
            id: 'tr-1',
            source: 'torob',
            title: 'گوشی تست',
            priceToman: currentPrice,
            url: 'https://torob.com/p/1/',
            inStock: true,
          },
        ],
        lowestPriceToman: currentPrice,
        cached: false,
        warnings: [],
        fetchedAt: new Date().toISOString(),
      })),
    } as unknown as NocheShoppingClient;

    const alertSender: NocheAlertSender = {
      send: vi.fn().mockResolvedValue(true),
    };

    const service = new NocheWatchService(
      prisma,
      shopping,
      {} as unknown as NocheTravelClient,
      {} as unknown as PushService,
      {} as unknown as NocheDivarClient,
      mockConfig(),
      alertSender,
    );

    // 1. Pin without notifyOnChange -> defaults to false
    const pinned = await service.create('admin-1', {
      domain: 'shopping',
      shopping: { query: 'گوشی تست' },
    });
    expect(pinned.notifyOnChange).toBe(false);
    expect(pinned.lowestPriceToman).toBe(50_000_000);
    expect(alertSender.send).not.toHaveBeenCalled();

    // 2. Price drops while notifyOnChange is false -> STILL NO ALERT
    currentPrice = 45_000_000;
    const refreshedSilent = await service.refreshOne('admin-1', 'watch-1', {
      force: true,
      triggerAlert: true,
    });
    expect(refreshedSilent.lowestPriceToman).toBe(45_000_000);
    expect(alertSender.send).not.toHaveBeenCalled();

    // 3. User explicitly opts in ("خبرم کن"), then price drops -> ALERT SENT!
    await service.update('admin-1', 'watch-1', { notifyOnChange: true });
    currentPrice = 42_000_000;
    const refreshedAlerted = await service.refreshOne('admin-1', 'watch-1', {
      force: true,
      triggerAlert: true,
    });
    expect(refreshedAlerted.lowestPriceToman).toBe(42_000_000);
    expect(alertSender.send).toHaveBeenCalledTimes(1);
  });
});

describe('NocheUnderstandService (PG-044 AI query step)', () => {
  const today = '2026-12-10';
  const now = new Date('2026-12-10T08:00:00Z');

  function serviceReplying(content: string | null) {
    const chat = vi.fn(async () => ({ content, toolCalls: [] }));
    return {
      chat,
      service: new NocheUnderstandService(
        { chat } as unknown as AiGateway,
        new NocheLocationsService(new NocheCache(), alibabaLocationsFetch()),
        {} as unknown as NocheDivarClient,
      ),
    };
  }

  it('turns a chatty shopping message into a clean query with budget and never forwards raw text', async () => {
    const { chat, service } = serviceReplying(
      '```json\n{"kind":"shopping","summary":"گوشی سامسونگ A55 تا ۲۰ میلیون","query":"گوشی سامسونگ Galaxy A55","maxPriceToman":20000000,"sort":"cheapest"}\n```',
    );
    const result = await service.understand(
      'admin-1',
      { text: 'سلام یه گوشی سامسونگ ای ۵۵ میخوام ارزون باشه تا ۲۰ میلیون' },
      now,
    );
    expect(result).toEqual({
      kind: 'shopping',
      summary: 'گوشی سامسونگ A55 تا ۲۰ میلیون',
      shopping: {
        query: 'گوشی سامسونگ Galaxy A55',
        maxPriceToman: 20_000_000,
        sort: 'cheapest',
      },
    });
    const [userId, messages, options] = chat.mock.calls[0] as unknown as [
      string,
      { role: string; content: string }[],
      { temperature: number },
    ];
    expect(userId).toBe('admin-1');
    expect(options.temperature).toBeLessThanOrEqual(0.2);
    expect(messages[0].content).toContain('2026-12-10 = 1405/09/19');
    expect(messages[0].content).toContain('2026-12-11 = 1405/09/20');
  });

  it('asks one short question for vague or nonsense text instead of searching', async () => {
    const { service } = serviceReplying(
      '{"kind":"clarify","domain":null,"question":"دنبال چه کالا یا بلیطی هستی؟"}',
    );
    await expect(
      service.understand('admin-1', { text: 'بیین چی چرت و پرت فرستاده' }, now),
    ).resolves.toEqual({
      kind: 'clarify',
      question: 'دنبال چه کالا یا بلیطی هستی؟',
      domain: undefined,
    });
  });

  it('falls back to the clarifying question when the model reply has no JSON', async () => {
    const { service } = serviceReplying('نمی‌دونم');
    await expect(
      service.understand(
        'admin-1',
        { text: 'یه چیزی', domain: 'shopping' },
        now,
      ),
    ).resolves.toEqual({
      kind: 'clarify',
      question: NOCHE_ASK_WHAT,
      domain: 'shopping',
    });
  });

  it('validates travel: resolves cities, keeps the calendar date, and asks for anything missing', () => {
    expect(
      interpretUnderstanding(
        {
          kind: 'travel',
          summary: 'پرواز تهران به مشهد فردا',
          mode: 'flight',
          origin: 'تهرون',
          destination: 'mashhad',
          date: '2026-12-11',
          passengers: 2,
        },
        today,
      ),
    ).toEqual({
      kind: 'travel',
      summary: 'پرواز تهران به مشهد فردا',
      travel: {
        mode: 'flight',
        origin: 'تهران',
        destination: 'مشهد',
        date: '2026-12-11',
        passengers: 2,
      },
    });
    const base = {
      kind: 'travel',
      mode: 'train',
      origin: 'تهران',
      destination: 'مشهد',
      date: '2026-12-11',
    };
    for (const destination of ['', 'تهرون']) {
      expect(
        interpretUnderstanding({ ...base, destination }, today),
      ).toMatchObject({
        kind: 'clarify',
        domain: 'travel',
        question: 'از کدوم شهر به کدوم شهر؟',
      });
    }
    // Cities outside the old fixed list are kept for the Alibaba lookup.
    expect(
      interpretUnderstanding({ ...base, origin: 'سیرجان' }, today),
    ).toMatchObject({ kind: 'travel', travel: { origin: 'سیرجان' } });
    expect(
      interpretUnderstanding({ ...base, date: '2026-12-01' }, today),
    ).toMatchObject({ kind: 'clarify', question: 'برای چه روزی؟' });
    expect(
      interpretUnderstanding({ ...base, mode: 'ship' }, today),
    ).toMatchObject({
      kind: 'clarify',
      question: 'با هواپیما، قطار یا اتوبوس؟',
    });
  });

  it('rejects empty or overlong shopping queries and drops an inverted price range', () => {
    expect(
      interpretUnderstanding({ kind: 'shopping', query: '  ' }, today),
    ).toMatchObject({ kind: 'clarify', domain: 'shopping' });
    expect(
      interpretUnderstanding(
        {
          kind: 'shopping',
          query: 'هدفون بی‌سیم',
          minPriceToman: 5_000_000,
          maxPriceToman: 1_000_000,
        },
        today,
      ),
    ).toEqual({
      kind: 'shopping',
      summary: 'جستجوی «هدفون بی‌سیم»',
      shopping: {
        query: 'هدفون بی‌سیم',
        maxPriceToman: 1_000_000,
        sort: 'relevance',
      },
    });
    expect(
      interpretUnderstanding({ kind: 'unsupported' }, today),
    ).toMatchObject({ kind: 'unsupported' });
  });
});

describe('NocheLocationsService (PG-045: any city Alibaba serves)', () => {
  const locations = () =>
    new NocheLocationsService(
      new NocheCache(),
      alibabaLocationsFetch() as unknown as NocheFetchFn,
    );

  it('finds a city outside the old fixed list (Sirjan) for every travel mode', async () => {
    expect(resolveIranCity('سیرجان')).toBeNull();
    const service = locations();
    await expect(service.resolve('سیرجان', 'flight')).resolves.toEqual({
      status: 'ok',
      place: { nameFa: 'سیرجان', searchCode: 'SYJ', routeCode: 'SYJ' },
    });
    await expect(service.resolve('Sirjan', 'flight')).resolves.toMatchObject({
      status: 'ok',
      place: { searchCode: 'SYJ' },
    });
    await expect(service.resolve('سیرجان', 'train')).resolves.toEqual({
      status: 'ok',
      place: { nameFa: 'سیرجان', searchCode: '125', routeCode: 'SYJ' },
    });
    await expect(service.resolve('سيرجان', 'bus')).resolves.toEqual({
      status: 'ok',
      place: {
        nameFa: 'سیرجان',
        searchCode: '45390000',
        routeCode: '45390000',
      },
    });
    // The province the user adds is understood, not treated as a second city.
    await expect(service.resolve('سیرجان کرمان', 'bus')).resolves.toMatchObject(
      { status: 'ok', place: { nameFa: 'سیرجان' } },
    );
    await expect(
      service.resolve('سیرجان کرمان', 'flight'),
    ).resolves.toMatchObject({ status: 'ok', place: { routeCode: 'SYJ' } });
  });

  it('asks which one when a name fits several cities, and accepts the answer with its province', async () => {
    const service = locations();
    await expect(service.resolve('آبادی نمونه', 'bus')).resolves.toEqual({
      status: 'ambiguous',
      options: ['آبادی نمونه یزد', 'آبادی نمونه فارس'],
    });
    await expect(
      service.resolve('آبادی نمونه فارس', 'bus'),
    ).resolves.toMatchObject({
      status: 'ok',
      place: { searchCode: '41990002' },
    });
    // Two airports of one city are one choice; an exact name beats a longer one.
    await expect(service.resolve('گناباد', 'flight')).resolves.toMatchObject({
      status: 'ok',
    });
    await expect(service.resolve('کرمان', 'bus')).resolves.toMatchObject({
      status: 'ok',
      place: { searchCode: '45310000' },
    });
    expect(
      pickPlace('کرمانش', [
        {
          name: 'کرمانشاه',
          names: ['کرمانشاه'],
          place: { nameFa: 'کرمانشاه', searchCode: '1', routeCode: 'K' },
        },
      ]),
    ).toMatchObject({ status: 'ok', place: { nameFa: 'کرمانشاه' } });
  });

  it('says per mode when Alibaba has the city but not that kind of ticket, and when it has no such city', async () => {
    const service = locations();
    await expect(service.resolve('کیش', 'train')).resolves.toEqual({
      status: 'no_service',
      nameFa: 'کیش',
    });
    await expect(service.resolve('ناکجاآباد', 'bus')).resolves.toEqual({
      status: 'not_found',
    });

    const client = new NocheTravelClient(
      new NocheCache(),
      alibabaLocationsFetch() as unknown as NocheFetchFn,
    );
    const noTrain = await client.search({
      mode: 'train',
      origin: 'تهران',
      destination: 'کیش',
      date: '2026-12-15',
    });
    expect(noTrain.items).toEqual([]);
    expect(noTrain.warnings).toEqual([
      'علی‌بابا برای «کیش» قطار ندارد؛ پرواز یا اتوبوس را امتحان کن.',
    ]);
    const unknown = await client.search({
      mode: 'bus',
      origin: 'ناکجاآباد',
      destination: 'تهران',
      date: '2026-12-15',
    });
    expect(unknown.warnings[0]).toContain('در علی‌بابا پیدا نکردم');
    expect(unknown.warnings[0]).not.toContain('فهرست');
  });

  it('searches Sirjan to Tehran by bus and train with Alibaba codes and correct booking links', async () => {
    const calls: string[] = [];
    const fetchMock = alibabaLocationsFetch((url, init) => {
      if (url.includes('/api/v2/bus/available')) {
        calls.push(url);
        return jsonResponse({
          result: {
            availableList: [
              {
                proposalId: 'bus-1',
                companyName: 'تعاونی ۱۶',
                busType: 'VIP',
                departureDateTime: '2026-12-15T10:30:00',
                price: 16_800_000,
                availableSeats: 21,
              },
            ],
          },
        });
      }
      if (url.endsWith('/api/v2/train/available')) {
        calls.push(String(init?.body));
        return jsonResponse({ success: true, result: { requestId: 'TR-1' } });
      }
      if (url.includes('/api/v1/train/available/TR-1')) {
        // Alibaba answers this one without the usual { result } wrapper.
        return jsonResponse({
          departing: [
            {
              trainNumber: 720,
              wagonName: '4 ستاره',
              companyName: 'جوپار',
              moveDatetime: '2026-12-15T00:00:00',
              departureDateTime: '2026-12-15T20:00:00',
              timeOfArrival: '09:50:00',
              cost: 21_150_000,
              seat: 3,
            },
          ],
        });
      }
      return undefined;
    });
    const client = new NocheTravelClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );

    const bus = await client.search({
      mode: 'bus',
      origin: 'سیرجان',
      destination: 'تهران',
      date: '2026-12-15',
    });
    expect(bus.warnings).toEqual([]);
    expect(bus.originName).toBe('سیرجان');
    expect(bus.items).toHaveLength(1);
    expect(bus.items[0].priceToman).toBe(1_680_000);
    expect(calls[0]).toContain('orginCityCode=45390000');
    expect(calls[0]).toContain('destinationCityCode=11320000');
    expect(bus.items[0].url).toMatch(
      /^https:\/\/www\.alibaba\.ir\/bus\/45390000-11320000\?departing=\d{4}-\d{2}-\d{2}$/,
    );

    const train = await client.search({
      mode: 'train',
      origin: 'سیرجان',
      destination: 'Tehran',
      date: '2026-12-15',
    });
    expect(train.warnings).toEqual([]);
    expect(JSON.parse(calls[1])).toMatchObject({ origin: 125, destination: 1 });
    expect(train.items).toHaveLength(1);
    expect(train.items[0]).toMatchObject({
      carrier: 'جوپار',
      departureTime: '20:00',
      arrivalTime: '09:50',
      priceToman: 2_115_000,
    });
    expect(train.items[0].url).toContain(
      'https://www.alibaba.ir/train/SYJ-THR?adult=1',
    );
  });

  it('keeps the train station snapshot usable: unique codes, big cities and Sirjan present', () => {
    const codes = ALIBABA_TRAIN_STATIONS.map(([, , code]) => code);
    expect(new Set(codes).size).toBe(codes.length);
    const byName = new Map(
      ALIBABA_TRAIN_STATIONS.map(([name, route, code]) => [
        name,
        [route, code],
      ]),
    );
    expect(byName.get('تهران')).toEqual(['THR', 1]);
    expect(byName.get('مشهد')).toEqual(['MHD', 191]);
    expect(byName.get('سیرجان')).toEqual(['SYJ', 125]);
  });
});

describe('NocheUnderstandService city check (PG-045)', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  function serviceFor(reply: Record<string, unknown>) {
    const chat = vi.fn(async () => ({
      content: JSON.stringify(reply),
      toolCalls: [],
    }));
    return new NocheUnderstandService(
      { chat } as unknown as AiGateway,
      new NocheLocationsService(
        new NocheCache(),
        alibabaLocationsFetch() as unknown as NocheFetchFn,
      ),
      {} as unknown as NocheDivarClient,
    );
  }
  const travel = {
    kind: 'travel',
    summary: 'اتوبوس سیرجان به تهران',
    mode: 'bus',
    origin: 'سیرجان',
    destination: 'تهرون',
    date: '2026-12-11',
    passengers: 1,
  };

  it('accepts Sirjan and returns the names Alibaba uses', async () => {
    await expect(
      serviceFor(travel).understand('admin-1', { text: 'x' }, now),
    ).resolves.toEqual({
      kind: 'travel',
      summary: 'اتوبوس سیرجان به تهران',
      travel: {
        mode: 'bus',
        origin: 'سیرجان',
        destination: 'تهران',
        date: '2026-12-11',
        passengers: 1,
      },
    });
  });

  it('asks one short question for an ambiguous, unserved or unknown city', async () => {
    await expect(
      serviceFor({ ...travel, origin: 'آبادی نمونه' }).understand(
        'admin-1',
        { text: 'x' },
        now,
      ),
    ).resolves.toEqual({
      kind: 'clarify',
      domain: 'travel',
      question: 'منظورت کدام است: آبادی نمونه یزد، آبادی نمونه فارس؟',
    });
    await expect(
      serviceFor({ ...travel, mode: 'train', origin: 'کیش' }).understand(
        'admin-1',
        { text: 'x' },
        now,
      ),
    ).resolves.toMatchObject({
      kind: 'clarify',
      question: 'علی‌بابا برای «کیش» قطار ندارد؛ پرواز یا اتوبوس را امتحان کن.',
    });
    await expect(
      serviceFor({ ...travel, destination: 'ناکجاآباد' }).understand(
        'admin-1',
        { text: 'x' },
        now,
      ),
    ).resolves.toMatchObject({
      kind: 'clarify',
      question: expect.stringContaining('ناکجاآباد'),
    });
  });
});

/** Test copies of Divar answers (PG-047), shaped like api.divar.ir. */
const DIVAR_CITIES = {
  cities: [
    { id: 1, name: 'تهران', slug: 'tehran' },
    { id: 818, name: 'سیرجان', slug: 'sirjan' },
    { id: 3, name: 'مشهد', slug: 'mashhad' },
    { id: 900, name: 'آباده', slug: 'abadeh' },
    { id: 901, name: 'آبادان', slug: 'abadan' },
  ],
};

function divarRow(
  token: string,
  title: string,
  middle?: string,
  top?: string,
  bottom = '۳ ساعت پیش در ونک',
) {
  return {
    widget_type: 'POST_ROW',
    data: {
      title,
      token,
      image_url: `https://s100.divarcdn.com/static/photo/${token}.webp`,
      ...(top ? { top_description_text: top } : {}),
      ...(middle ? { middle_description_text: middle } : {}),
      bottom_description_text: bottom,
    },
  };
}

function divarFetch(
  search: (body: Record<string, unknown>) => Response | Promise<Response>,
) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/v8/places/cities')) return jsonResponse(DIVAR_CITIES);
    if (url.includes('/v8/postlist/w/search'))
      return search(JSON.parse(String(init?.body ?? '{}')));
    return new Response('not found', { status: 404 });
  });
}

describe('NocheDivarClient (PG-047)', () => {
  it('searches one city with category and price range, and parses sale, rental and negotiable ads', async () => {
    const fetchMock = divarFetch(() =>
      jsonResponse({
        list_widgets: [
          divarRow(
            'AAA1',
            'پژو ۲۰۷ مدل ۱۴۰۲',
            '۲,۶۴۵,۰۰۰,۰۰۰ تومان',
            '۱۲,۹۰۰ کیلومتر',
          ),
          divarRow(
            'BBB2',
            'آپارتمان ۷۰ متری',
            'اجاره: ۱۵,۰۰۰,۰۰۰ تومان',
            'ودیعه: ۵۰۰,۰۰۰,۰۰۰ تومان',
          ),
          divarRow('CCC3', 'یخچال سالم', 'توافقی'),
          { widget_type: 'POST_LIST_SUGGESTION_CARD', data: {} },
        ],
      }),
    );
    const client = new NocheDivarClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.search({
      query: 'پژو ۲۰۷',
      city: 'سيرجان',
      category: 'cars',
      maxPriceToman: 3_000_000_000,
    });

    const [, init] = fetchMock.mock.calls.find(([u]) =>
      String(u).includes('postlist'),
    ) as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      city_ids: ['818'],
      search_data: {
        form_data: {
          data: {
            category: { str: { value: 'cars' } },
            price: { number_range: { maximum: '3000000000' } },
          },
        },
        query: 'پژو ۲۰۷',
      },
    });
    expect(res.cityName).toBe('سیرجان');
    expect(res.warnings).toEqual([]);
    expect(res.items).toHaveLength(3);
    expect(res.items[0]).toMatchObject({
      id: 'AAA1',
      priceToman: 2_645_000_000,
      detail: '۱۲,۹۰۰ کیلومتر',
      placeText: '۳ ساعت پیش در ونک',
      url: 'https://divar.ir/v/AAA1',
    });
    expect(res.items[1]).toMatchObject({
      priceToman: 500_000_000,
      priceText: 'ودیعه: ۵۰۰,۰۰۰,۰۰۰ تومان · اجاره: ۱۵,۰۰۰,۰۰۰ تومان',
    });
    expect(res.items[1].detail).toBeUndefined();
    expect(res.items[2].priceToman).toBeUndefined();
    expect(res.items[2].priceText).toBe('توافقی');
    expect(res.lowestPriceToman).toBe(500_000_000);
    // No phone numbers or contact data leave Divar's card.
    expect(JSON.stringify(res)).not.toMatch(/phone|تماس/);

    const again = await client.search({
      query: 'پژو ۲۰۷',
      city: 'سیرجان',
      category: 'cars',
      maxPriceToman: 3_000_000_000,
    });
    expect(again.cached).toBe(true);
  });

  it('matches cities: exact, slug, ambiguous and unknown', () => {
    const cities = DIVAR_CITIES.cities;
    expect(matchDivarCity(cities, 'mashhad')).toMatchObject({
      status: 'ok',
      city: { id: 3 },
    });
    expect(matchDivarCity(cities, 'آباد')).toMatchObject({
      status: 'ambiguous',
    });
    expect(matchDivarCity(cities, 'ناکجاآباد').status).toBe('unknown');
    expect(parseTomanText('۱۰,۰۰۰ تومان')).toBe(10_000);
    expect(parseTomanText('رهن کامل')).toBeUndefined();
  });

  it('answers a clear message when Divar blocks us, the city is unknown, or the city list is down', async () => {
    const blocked = new NocheDivarClient(
      new NocheCache(),
      divarFetch(
        () => new Response('busy', { status: 429 }),
      ) as unknown as NocheFetchFn,
    );
    const res = await blocked.search({ query: 'مبل', city: 'تهران' });
    expect(res.items).toEqual([]);
    expect(res.warnings[0]).toContain('دیوار');
    expect(res.warnings[0]).toContain('429');
    // A failure is not cached: the next search asks Divar again.
    expect((await blocked.search({ query: 'مبل', city: 'تهران' })).cached).toBe(
      false,
    );

    const unknown = await blocked.search({ query: 'مبل', city: 'ناکجاآباد' });
    expect(unknown.warnings[0]).toContain('ناکجاآباد');

    const noCities = new NocheDivarClient(
      new NocheCache(),
      vi.fn(
        async () => new Response('down', { status: 502 }),
      ) as unknown as NocheFetchFn,
    );
    const down = await noCities.search({ query: 'مبل', city: 'تهران' });
    expect(down.warnings[0]).toContain('شهرهای دیوار');
  });
});

/** Divar's filter form for one category, as api.divar.ir returns it (PG-062). */
function divarFilterForm(key?: string) {
  return {
    widget_list: [
      {
        widget_type: 'I_TOGGLE_ROW',
        data: { field: { key: 'has-photo', type: 'boolean' } },
      },
      ...(key
        ? [
            {
              widget_type: 'I_MULTI_SELECT_V2_ROW',
              data: {
                field: { key, type: 'repeated_string' },
                options: [
                  { key: 'car-business', title: 'نمایشگاه' },
                  { key: 'personal', title: 'شخصی' },
                ],
                filter_page_title: 'آگهی‌دهنده',
              },
            },
          ]
        : []),
    ],
  };
}

function divarSearchAnswer(
  rows: unknown[],
  category?: string,
  extra: Record<string, unknown> = {},
  crumbs: string[] = [],
) {
  return {
    list_widgets: rows,
    search_data: {
      form_data: {
        data: {
          ...(category ? { category: { str: { value: category } } } : {}),
          ...extra,
        },
      },
    },
    seo_details: {
      bread_crumb: crumbs.map((c) => ({
        search_data: {
          form_data: { data: { category: { str: { value: c } } } },
        },
      })),
    },
  };
}

type FormData = Record<string, { str?: { value?: string } }>;

/** Fake Divar that narrows «پژو» to `light`, which has the advertiser filter. */
function personalDivar(filters: Record<string, string | undefined>) {
  const searches: FormData[] = [];
  const fetchMock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (url.includes('/v8/places/cities')) return jsonResponse(DIVAR_CITIES);
      if (url.includes('/v8/postlist/w/filters')) {
        const c = body.data.form_data.data.category.str.value as string;
        return jsonResponse(divarFilterForm(filters[c]));
      }
      if (url.includes('/v8/postlist/w/search')) {
        const data = body.search_data.form_data.data as FormData;
        searches.push(data);
        const sent = data['category']?.str?.value;
        const effective = sent === 'jobs' || sent === 'cars' ? sent : 'light';
        const personal = data['business-type'];
        return jsonResponse(
          divarSearchAnswer(
            personal
              ? [divarRow('P1', 'پژو شخصی', '۴۰۰,۰۰۰,۰۰۰ تومان')]
              : [
                  divarRow('S1', 'پژو نمایشگاه', '۳۹۰,۰۰۰,۰۰۰ تومان'),
                  divarRow('P1', 'پژو شخصی', '۴۰۰,۰۰۰,۰۰۰ تومان'),
                ],
            effective,
            personal ? { 'business-type': personal } : {},
            effective === 'jobs' ? ['jobs'] : ['vehicles', 'cars', effective],
          ),
        );
      }
      return new Response('not found', { status: 404 });
    },
  );
  return { fetchMock, searches };
}

describe('Divar personal-only filter (PG-062)', () => {
  it("uses Divar's own «آگهی‌دهنده: شخصی» filter in the category Divar searched", async () => {
    const { fetchMock, searches } = personalDivar({ light: 'business-type' });
    const client = new NocheDivarClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.search({
      query: 'پژو ۲۰۶',
      city: 'تهران',
      personalOnly: true,
    });
    expect(res.personalFilter).toEqual({
      status: 'applied',
      category: 'light',
    });
    expect(res.warnings).toEqual([]);
    expect(res.items.map((i) => i.id)).toEqual(['P1']);
    expect(searches.at(-1)).toEqual({
      category: { str: { value: 'light' } },
      'business-type': { repeated_string: { value: ['personal'] } },
    });

    // Switch off: the same search, unchanged and cached on its own.
    const off = await client.search({ query: 'پژو ۲۰۶', city: 'تهران' });
    expect(off.personalFilter).toBeUndefined();
    expect(off.items.map((i) => i.id)).toEqual(['S1', 'P1']);
    expect(off.cached).toBe(false);
    expect(
      (
        await client.search({
          query: 'پژو ۲۰۶',
          city: 'تهران',
          personalOnly: true,
        })
      ).cached,
    ).toBe(true);
  });

  it('moves down to the narrower category Divar picks, only under the chosen one', async () => {
    const { fetchMock, searches } = personalDivar({ light: 'business-type' });
    const client = new NocheDivarClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    // Divar keeps `cars` (no advertiser filter) but files «پژو ۲۰۶» under `light`.
    const res = await client.search({
      query: 'پژو ۲۰۶',
      city: 'تهران',
      category: 'cars',
      personalOnly: true,
    });
    expect(res.personalFilter).toEqual({
      status: 'applied',
      category: 'light',
    });
    expect(searches.at(-1)?.['category']).toEqual({ str: { value: 'light' } });
  });

  it('says so and keeps the results unfiltered when Divar has no advertiser filter', async () => {
    const { fetchMock } = personalDivar({});
    const client = new NocheDivarClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.search({
      query: 'برنامه نویس',
      city: 'تهران',
      category: 'jobs',
      personalOnly: true,
    });
    expect(res.personalFilter).toEqual({
      status: 'unsupported',
      category: 'jobs',
    });
    expect(res.items).toHaveLength(2);
    expect(res.warnings).toEqual([DIVAR_PERSONAL_UNSUPPORTED_WARNING]);
    // A stable «not supported» answer is cached like a normal one.
    expect(
      (
        await client.search({
          query: 'برنامه نویس',
          city: 'تهران',
          category: 'jobs',
          personalOnly: true,
        })
      ).cached,
    ).toBe(true);
  });

  it('marks the filter unavailable when Divar fails', async () => {
    const client = new NocheDivarClient(
      new NocheCache(),
      divarFetch(
        () => new Response('busy', { status: 429 }),
      ) as unknown as NocheFetchFn,
    );
    const res = await client.search({
      query: 'مبل',
      city: 'تهران',
      personalOnly: true,
    });
    expect(res.personalFilter).toEqual({ status: 'unavailable' });
    expect(res.items).toEqual([]);
  });

  it('finds the advertiser field only when it offers «شخصی»', () => {
    expect(findPersonalFilterKey(divarFilterForm('goods-business-type'))).toBe(
      'goods-business-type',
    );
    expect(findPersonalFilterKey(divarFilterForm())).toBeNull();
    expect(
      findPersonalFilterKey({
        data: {
          field: { key: 'business-type', type: 'repeated_string' },
          options: [{ key: 'real-estate-business', title: 'مشاور املاک' }],
        },
      }),
    ).toBeNull();
  });
});

/** Test copy of TGJU's feed: Rial strings with commas, Tehran times. */
const TGJU_CURRENT = {
  current: {
    price_dollar_rl: {
      p: '2,910,000',
      d: '15,000',
      dp: 0.52,
      dt: 'high',
      ts: '2026-12-10 14:30:00',
    },
    sekee: {
      p: '2,633,200,000',
      d: '0',
      dp: 0,
      dt: '',
      ts: '2026-12-10 14:30:00',
    },
    geram18: {
      p: '263,392,000',
      d: '1,000,000',
      dp: 0.38,
      dt: 'low',
      ts: '2026-12-10 14:30:00',
    },
    ons: {
      p: '3,686.50',
      d: '13.11',
      dp: 0.36,
      dt: 'low',
      ts: '2026-12-11 01:00:47',
    },
  },
};

describe('NochePricesClient (PG-047)', () => {
  it('reads dollar, coin, 18k gold and ounce from TGJU in Toman with change and time', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(TGJU_CURRENT));
    const client = new NochePricesClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.latest();
    expect(res.source).toBe('tgju.org');
    expect(res.stale).toBe(false);
    expect(res.warnings).toEqual([]);
    const byId = Object.fromEntries(res.items.map((i) => [i.id, i]));
    expect(byId['usd']).toMatchObject({
      value: 291_000,
      unit: 'toman',
      change: 1_500,
      direction: 'up',
      updatedAt: '2026-12-10T11:00:00.000Z',
    });
    expect(byId['coin_emami']).toMatchObject({
      value: 263_320_000,
      direction: 'flat',
    });
    expect(byId['gold_18k']).toMatchObject({
      value: 26_339_200,
      change: -100_000,
      changePercent: -0.38,
      direction: 'down',
    });
    expect(byId['gold_ounce']).toMatchObject({ value: 3686.5, unit: 'usd' });
    // Display order follows the definitions: dollar first.
    expect(res.items[0].id).toBe('usd');

    await client.latest();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to priceto.day for the dollar and says so when TGJU fails', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).includes('tgju')
        ? new Response('blocked', { status: 403 })
        : jsonResponse({
            success: true,
            price: 2_910_000,
            time: '2026-12-10T13:29:58.000Z',
          }),
    );
    const res = await new NochePricesClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    ).latest();
    expect(res.source).toBe('priceto.day');
    expect(res.items).toEqual([
      expect.objectContaining({ id: 'usd', value: 291_000 }),
    ]);
    expect(res.warnings.join(' ')).toContain('tgju.org');
    expect(res.warnings.join(' ')).toContain('403');
    expect(res.warnings.join(' ')).toContain('پشتیبان');
  });

  it('shows the last good numbers with their time when every source fails, and an empty honest answer before that', async () => {
    let up = true;
    const fetchMock = vi.fn(async () =>
      up ? jsonResponse(TGJU_CURRENT) : new Response('down', { status: 502 }),
    );
    const client = new NochePricesClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
    );
    const first = await client.latest();
    up = false;
    const stale = await client.latest({ force: true });
    expect(stale.stale).toBe(true);
    expect(stale.fetchedAt).toBe(first.fetchedAt);
    expect(stale.items.length).toBe(first.items.length);
    expect(stale.warnings[0]).toContain('آخرین قیمت');

    const never = await new NochePricesClient(
      new NocheCache(),
      vi.fn(
        async () => new Response('down', { status: 502 }),
      ) as unknown as NocheFetchFn,
    ).latest();
    expect(never.items).toEqual([]);
    expect(never.stale).toBe(false);
    expect(never.warnings[0]).toContain('هیچ منبعی');
  });

  it('skips entries without a usable number', () => {
    expect(
      parseTgju({ price_dollar_rl: { p: '' }, sekee: { p: 'abc' } }),
    ).toEqual([]);
  });
});

describe('Noocheh AI step for Divar and prices (PG-047)', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  function serviceFor(reply: Record<string, unknown>) {
    const chat = vi.fn(async () => ({
      content: JSON.stringify(reply),
      toolCalls: [],
    }));
    const divar = new NocheDivarClient(
      new NocheCache(),
      divarFetch(() =>
        jsonResponse({ list_widgets: [] }),
      ) as unknown as NocheFetchFn,
    );
    return new NocheUnderstandService(
      { chat } as unknown as AiGateway,
      {} as unknown as NocheLocationsService,
      divar,
    );
  }

  it("builds a Divar query with Divar's own city name and big prices", async () => {
    await expect(
      serviceFor({
        kind: 'divar',
        summary: 'پژو ۲۰۷ در سیرجان تا ۳ میلیارد',
        query: 'پژو ۲۰۷',
        city: 'sirjan',
        category: 'cars',
        maxPriceToman: 3_000_000_000,
      }).understand('admin-1', { text: 'x' }, now),
    ).resolves.toEqual({
      kind: 'divar',
      summary: 'پژو ۲۰۷ در سیرجان تا ۳ میلیارد',
      divar: {
        query: 'پژو ۲۰۷',
        city: 'سیرجان',
        category: 'cars',
        maxPriceToman: 3_000_000_000,
      },
    });
  });

  it('asks for the city when missing or ambiguous, and drops an unknown category', async () => {
    await expect(
      serviceFor({ kind: 'divar', query: 'مبل', city: null }).understand(
        'admin-1',
        { text: 'x' },
        now,
      ),
    ).resolves.toMatchObject({ kind: 'clarify', domain: 'divar' });
    const ambiguous = await serviceFor({
      kind: 'divar',
      query: 'مبل',
      city: 'آباد',
    }).understand('admin-1', { text: 'x' }, now);
    expect(ambiguous).toMatchObject({ kind: 'clarify', domain: 'divar' });
    expect(ambiguous.kind === 'clarify' && ambiguous.question).toContain(
      'آبادان',
    );
    const loose = interpretUnderstanding(
      { kind: 'divar', query: 'مبل', city: 'تهران', category: 'sofas' },
      '2026-12-10',
    );
    expect(loose).toEqual({
      kind: 'divar',
      summary: 'دیوار: «مبل» در تهران',
      divar: { query: 'مبل', city: 'تهران' },
    });
  });

  it('turns a price question into a prices answer with only known ids', () => {
    expect(
      interpretUnderstanding(
        {
          kind: 'prices',
          summary: 'قیمت دلار و سکه',
          ids: ['usd', 'coin_emami', 'btc'],
        },
        '2026-12-10',
      ),
    ).toEqual({
      kind: 'prices',
      summary: 'قیمت دلار و سکه',
      ids: ['usd', 'coin_emami'],
    });
    expect(interpretUnderstanding({ kind: 'prices' }, '2026-12-10')).toEqual({
      kind: 'prices',
      summary: 'قیمت روز طلا، سکه و ارز',
    });
  });
});

describe('NocheWatchService Divar cards (PG-047)', () => {
  it('pins a Divar search with alerts off, and keeps prices above the column limit out of the number field', async () => {
    let row: Record<string, unknown> | null = null;
    const prisma = {
      nocheWatch: {
        count: vi.fn(async () => 0),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          row = {
            id: 'w-divar',
            previousLowestPriceToman: null,
            lowestPriceToman: null,
            resultCount: 0,
            previousResultCount: null,
            topItemsJson: null,
            lastStatus: 'idle',
            lastError: null,
            lastCheckedAt: null,
            lastNotifiedAt: null,
            lastNotifiedPriceToman: null,
            targetPriceToman: null,
            refreshIntervalHours: 4,
            refreshIntervalMinutes: 240,
            paused: false,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          };
          return row;
        }),
        findFirst: vi.fn(async () => row),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          row = { ...row, ...data };
          return row;
        }),
      },
    } as unknown as PrismaService;
    const divar = {
      search: vi.fn(async () => ({
        query: { query: 'خانه', city: 'تهران' },
        cityName: 'تهران',
        items: [
          {
            id: 'T1',
            title: 'آپارتمان ۱۰۰ متری',
            priceToman: 9_000_000_000,
            placeText: 'در ونک',
            url: 'https://divar.ir/v/T1',
          },
          {
            id: 'T2',
            title: 'آپارتمان ۸۰ متری',
            priceText: 'توافقی',
            url: 'https://divar.ir/v/T2',
          },
        ],
        lowestPriceToman: 9_000_000_000,
        cached: false,
        warnings: [],
        fetchedAt: new Date().toISOString(),
      })),
    } as unknown as NocheDivarClient;
    const sender: NocheAlertSender = { send: vi.fn(async () => true) };
    const service = new NocheWatchService(
      prisma,
      {} as unknown as NocheShoppingClient,
      {} as unknown as NocheTravelClient,
      {} as unknown as PushService,
      divar,
      mockConfig(),
      sender,
    );
    const pinned = await service.create('admin-1', {
      domain: 'divar',
      divar: { query: 'خانه', city: 'تهران' },
    });
    expect(pinned.notifyOnChange).toBe(false);
    expect(pinned.title).toBe('دیوار: خانه در تهران');
    expect(pinned.lastStatus).toBe('ok');
    expect(pinned.resultCount).toBe(2);
    expect(pinned.lowestPriceToman).toBeNull();
    expect(pinned.topItems[0]).toMatchObject({
      source: 'دیوار',
      priceToman: 9_000_000_000,
    });
    expect(pinned.topItems[1].meta).toBe('توافقی');
    expect(sender.send).not.toHaveBeenCalled();

    await expect(
      service.create('admin-1', { domain: 'divar' }),
    ).rejects.toThrow('دیوار');
  });
});

describe('NocheController admin lock covers Divar and prices (PG-047)', () => {
  it('guards the whole controller, including the new routes', async () => {
    const { NocheController } = await import('./noche.controller');
    const guards = Reflect.getMetadata('__guards__', NocheController) as
      unknown[] | undefined;
    expect(guards).toContain(NocheAccessGuard);
    const proto = NocheController.prototype as unknown as Record<
      string,
      unknown
    >;
    expect(Reflect.getMetadata('path', proto['searchDivar'] as object)).toBe(
      'search/divar',
    );
    expect(Reflect.getMetadata('path', proto['latestPrices'] as object)).toBe(
      'prices',
    );
  });
});

describe('Noocheh travel date ranges (PG-049)', () => {
  // 2026-12-10 is a Thursday in Tehran.
  const today = '2026-12-10';
  const now = new Date('2026-12-10T08:00:00Z');
  const owner =
    'من میخوام از تهران برم سیرجون با هواپیما از امروز تا ۴ روز دیگه رو چک کن';

  it('reads the owner sentence as five days, today to four days later', () => {
    expect(parseTravelDates(owner, today)).toEqual({
      date: '2026-12-10',
      dateTo: '2026-12-14',
    });
  });

  it.each([
    ['فردا پرواز مشهد', { date: '2026-12-11' }],
    ['پس‌فردا', { date: '2026-12-12' }],
    ['پس فردا', { date: '2026-12-12' }],
    ['۳ تا ۵ روز دیگه', { date: '2026-12-13', dateTo: '2026-12-15' }],
    ['سه تا پنج روز دیگر', { date: '2026-12-13', dateTo: '2026-12-15' }],
    ['تا 3 روز آینده', { date: '2026-12-10', dateTo: '2026-12-13' }],
    ['از فردا تا ۴ روز دیگه', { date: '2026-12-11', dateTo: '2026-12-14' }],
    ['از امروز تا پس‌فردا', { date: '2026-12-10', dateTo: '2026-12-12' }],
    ['آخر هفته', { date: '2026-12-10', dateTo: '2026-12-11' }],
    ['آخر هفته آینده', { date: '2026-12-17', dateTo: '2026-12-18' }],
    ['هفته‌ی آینده', { date: '2026-12-12', dateTo: '2026-12-18' }],
    ['هفتهٔ بعد', { date: '2026-12-12', dateTo: '2026-12-18' }],
    ['این هفته', { date: '2026-12-10', dateTo: '2026-12-11' }],
    ['۴ روز آینده', { date: '2026-12-10', dateTo: '2026-12-13' }],
    ['۴ روز دیگه', { date: '2026-12-14' }],
  ])('parses «%s»', (text, expected) => {
    expect(parseTravelDates(text, today)).toEqual(expected);
  });

  it('leaves texts without a known phrase to the model', () => {
    expect(parseTravelDates('پرواز تهران مشهد ۲۵ آذر', today)).toBeNull();
    expect(parseTravelDates('قطار اصفهان برای ۲ نفر', today)).toBeNull();
  });

  it('checks ranges: past refused, order fixed, long ranges cut to seven days', () => {
    expect(checkTravelRange('2026-12-09', undefined, today, 365)).toBeNull();
    expect(checkTravelRange('2026-12-09', '2026-12-12', today, 365)).toBeNull();
    expect(checkTravelRange('2026-12-14', '2026-12-10', today, 365)).toEqual({
      date: '2026-12-10',
      dateTo: '2026-12-14',
      capped: false,
    });
    expect(checkTravelRange('2026-12-10', '2026-12-30', today, 365)).toEqual({
      date: '2026-12-10',
      dateTo: '2026-12-16',
      capped: true,
    });
    expect(checkTravelRange('2026-12-12', '2026-12-12', today, 365)).toEqual({
      date: '2026-12-12',
      capped: false,
    });
    expect(checkTravelRange('2028-01-01', undefined, today, 365)).toBeNull();
    expect(checkTravelRange('bad', undefined, today, 365)).toBeNull();
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  const flight = {
    kind: 'travel',
    summary: 'پرواز تهران به سیرجان',
    mode: 'flight',
    origin: 'تهران',
    destination: 'سیرجان',
    date: '2026-12-10',
    dateTo: null,
    passengers: 1,
  };

  it('uses the range from the text even when the model gave one day', () => {
    expect(interpretUnderstanding(flight, today, undefined, owner)).toEqual({
      kind: 'travel',
      summary: 'پرواز تهران به سیرجان',
      travel: {
        mode: 'flight',
        origin: 'تهران',
        destination: 'سیرجان',
        date: '2026-12-10',
        passengers: 1,
      },
      dateTo: '2026-12-14',
    });
  });

  it('keeps a model range, cuts a long one with a note, and asks about past dates', () => {
    expect(
      interpretUnderstanding(
        { ...flight, date: '2026-12-12', dateTo: '2026-12-15' },
        today,
        undefined,
        'از شنبه تا سه‌شنبه',
      ),
    ).toMatchObject({ travel: { date: '2026-12-12' }, dateTo: '2026-12-15' });
    const long = interpretUnderstanding(
      { ...flight, dateTo: '2026-12-31' },
      today,
      undefined,
      'تا آخر ماه',
    );
    expect(long).toMatchObject({ dateTo: '2026-12-16' });
    expect((long as { note?: string }).note).toContain('۷ روز');
    expect(
      interpretUnderstanding(
        { ...flight, date: '2026-12-01' },
        today,
        undefined,
        'اول آذر',
      ),
    ).toEqual({ kind: 'clarify', question: 'برای چه روزی؟', domain: 'travel' });
    // A single day stays a single day.
    expect(
      interpretUnderstanding(flight, today, undefined, 'امروز'),
    ).not.toHaveProperty('dateTo');
  });

  it('turns the owner sentence into Tehran to Sirjan flights for five days', async () => {
    const chat = vi.fn(async () => ({
      content: JSON.stringify(flight),
      toolCalls: [],
    }));
    const service = new NocheUnderstandService(
      { chat } as unknown as AiGateway,
      new NocheLocationsService(
        new NocheCache(),
        alibabaLocationsFetch() as unknown as NocheFetchFn,
      ),
      {} as unknown as NocheDivarClient,
    );
    await expect(
      service.understand('admin-1', { text: owner }, now),
    ).resolves.toMatchObject({
      kind: 'travel',
      travel: {
        mode: 'flight',
        origin: 'تهران',
        destination: 'سیرجان',
        date: '2026-12-10',
      },
      dateTo: '2026-12-14',
    });
    const [, messages] = chat.mock.calls[0] as unknown as [
      string,
      { content: string }[],
    ];
    expect(messages[0].content).toContain('"dateTo"');
  });

  function rangeFetch() {
    let inFlight = 0;
    let maxInFlight = 0;
    const flightsFor: Record<string, number> = {};
    const base = alibabaLocationsFetch((url, init) => {
      if (url.endsWith('/flights/domestic/available')) {
        const body = JSON.parse(String(init?.body)) as {
          departureDate: string;
          origin: string;
          destination: string;
        };
        flightsFor[body.departureDate] =
          (flightsFor[body.departureDate] ?? 0) + 1;
        return jsonResponse({
          success: true,
          result: { requestId: `REQ-${body.departureDate}` },
        });
      }
      const poll = /available\/REQ-(\d{4}-\d{2}-\d{2})$/.exec(url);
      if (poll) {
        const day = Number(poll[1].slice(-2));
        return jsonResponse({
          success: true,
          result: {
            isCompleted: true,
            departing:
              poll[1] === '2026-12-12'
                ? []
                : [
                    {
                      uniqueKey: `fl-${poll[1]}`,
                      airlineName: 'ماهان',
                      flightNumber: '10',
                      leaveDateTime: `${poll[1]}T08:00:00`,
                      // Rial; the 13th is cheapest.
                      priceAdult: (40 + Math.abs(day - 13) * 5) * 1_000_000,
                      seat: 5,
                      isAllowedToBuy: true,
                    },
                  ],
          },
        });
      }
      return undefined;
    });
    const fetchFn = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        try {
          return await base(input, init);
        } finally {
          inFlight--;
        }
      },
    );
    return { fetchFn, flightsFor, maxInFlight: () => maxInFlight };
  }

  it('searches every day of the range, two at a time, and marks the cheapest day', async () => {
    const { fetchFn, flightsFor } = rangeFetch();
    const client = new NocheTravelClient(
      new NocheCache(),
      fetchFn as unknown as NocheFetchFn,
    );
    const query = {
      mode: 'flight' as const,
      origin: 'تهران',
      destination: 'سیرجان',
      date: '2026-12-10',
      dateTo: '2026-12-14',
      passengers: 1,
    };
    const res = await client.searchRange(query, now);
    expect(res.days.map((d) => d.query.date)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
    ]);
    expect(res.originName).toBe('تهران');
    expect(res.destinationName).toBe('سیرجان');
    expect(res.days[2].items).toEqual([]);
    expect(res.cheapestDate).toBe('2026-12-13');
    expect(res.lowestPriceToman).toBe(4_000_000);
    expect(res.capped).toBe(false);
    expect(res.warnings).toEqual([]);
    expect(res.query).toMatchObject({
      date: '2026-12-10',
      dateTo: '2026-12-14',
    });
    expect(Object.keys(flightsFor)).toHaveLength(5);

    // Every day comes from the per-day cache the second time.
    const again = await client.searchRange(query, now);
    expect(again.days.every((d) => d.cached)).toBe(true);
    expect(Object.values(flightsFor)).toEqual([1, 1, 1, 1, 1]);
  });

  it('never runs more than two Alibaba searches at once', async () => {
    const { fetchFn, maxInFlight } = rangeFetch();
    const client = new NocheTravelClient(
      new NocheCache(),
      fetchFn as unknown as NocheFetchFn,
    );
    await client.searchRange(
      {
        mode: 'flight',
        origin: 'تهران',
        destination: 'سیرجان',
        date: '2026-12-10',
        dateTo: '2026-12-16',
      },
      now,
    );
    // Two day-workers; each has at most one request open.
    expect(maxInFlight()).toBeLessThanOrEqual(2);
  });

  it('cuts a long range to seven days with a note and refuses past ranges', async () => {
    const { fetchFn } = rangeFetch();
    const client = new NocheTravelClient(
      new NocheCache(),
      fetchFn as unknown as NocheFetchFn,
    );
    const res = await client.searchRange(
      {
        mode: 'flight',
        origin: 'تهران',
        destination: 'سیرجان',
        date: '2026-12-10',
        dateTo: '2026-12-31',
      },
      now,
    );
    expect(res.days).toHaveLength(7);
    expect(res.capped).toBe(true);
    expect(res.query.dateTo).toBe('2026-12-16');
    expect(res.warnings[0]).toContain('۷ روز');
    await expect(
      client.searchRange(
        {
          mode: 'flight',
          origin: 'تهران',
          destination: 'سیرجان',
          date: '2026-12-01',
          dateTo: '2026-12-05',
        },
        now,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('keeps the range route behind the admin lock', async () => {
    const { NocheController } = await import('./noche.controller');
    expect(Reflect.getMetadata('__guards__', NocheController)).toContain(
      NocheAccessGuard,
    );
    const proto = NocheController.prototype as unknown as Record<
      string,
      unknown
    >;
    expect(
      Reflect.getMetadata('path', proto['searchTravelRange'] as object),
    ).toBe('search/travel/range');
  });
});

describe('Noche watch refresh interval in minutes (PG-054)', () => {
  it('validates refreshIntervalMinutes in schemas with minimum 5 and maximum 1440', () => {
    expect(
      createNocheWatchSchema.safeParse({
        domain: 'shopping',
        shopping: { query: 'گوشی' },
        refreshIntervalMinutes: 5,
      }).success,
    ).toBe(true);
    expect(
      createNocheWatchSchema.safeParse({
        domain: 'shopping',
        shopping: { query: 'گوشی' },
        refreshIntervalMinutes: 1440,
      }).success,
    ).toBe(true);
    expect(
      createNocheWatchSchema.safeParse({
        domain: 'shopping',
        shopping: { query: 'گوشی' },
        refreshIntervalMinutes: 4,
      }).success,
    ).toBe(false);
    expect(
      updateNocheWatchSchema.safeParse({ refreshIntervalMinutes: 4 }).success,
    ).toBe(false);
    expect(
      updateNocheWatchSchema.safeParse({ refreshIntervalMinutes: 1441 })
        .success,
    ).toBe(false);
    expect(
      updateNocheWatchSchema.safeParse({ refreshIntervalMinutes: 5.5 }).success,
    ).toBe(false);
    expect(
      updateNocheWatchSchema.safeParse({ refreshIntervalMinutes: 15 }).success,
    ).toBe(true);
  });

  it('NocheCache.getOrFetch honors maxAgeMs so short watch intervals bypass stale cache', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
      const cache = new NocheCache();
      let calls = 0;
      const fetcher = async () => ++calls;

      const first = await cache.getOrFetch('k', 30 * 60_000, fetcher);
      expect(first).toEqual({ value: 1, cached: false });

      // 3 minutes later: younger than 4.5-minute maxAge -> cached
      vi.advanceTimersByTime(3 * 60_000);
      const second = await cache.getOrFetch('k', 30 * 60_000, fetcher, {
        maxAgeMs: 4.5 * 60_000,
      });
      expect(second).toEqual({ value: 1, cached: true });

      // 2 more minutes later (5 minutes total): older than 4.5-minute maxAge -> refetches
      vi.advanceTimersByTime(2 * 60_000);
      const third = await cache.getOrFetch('k', 30 * 60_000, fetcher, {
        maxAgeMs: 4.5 * 60_000,
      });
      expect(third).toEqual({ value: 2, cached: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('sweeps due watches on per-card refreshIntervalMinutes (5 min) and passes maxAgeMs', async () => {
    const t0 = new Date('2026-12-11T10:00:00Z');
    let stored: Record<string, unknown> = {
      id: 'w-5m',
      userId: 'admin-1',
      domain: 'shopping',
      title: 'گوشی تست',
      queryJson: { query: 'گوشی تست' },
      notifyOnChange: false,
      targetPriceToman: null,
      refreshIntervalHours: 1,
      refreshIntervalMinutes: 5,
      paused: false,
      lowestPriceToman: 20_000_000,
      previousLowestPriceToman: null,
      resultCount: 1,
      previousResultCount: null,
      topItemsJson: [],
      lastStatus: 'ok',
      lastError: null,
      lastCheckedAt: t0,
      lastNotifiedAt: null,
      lastNotifiedPriceToman: null,
      createdAt: t0,
      updatedAt: t0,
    };

    const prisma = {
      nocheWatch: {
        findMany: vi.fn(async () => [stored]),
        findFirst: vi.fn(async () => stored),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          stored = { ...stored, ...data, updatedAt: new Date() };
          return stored;
        }),
      },
    } as unknown as PrismaService;

    const shoppingSearch = vi.fn(async (q: unknown) => ({
      query: q,
      items: [
        {
          id: 'dk-1',
          source: 'digikala',
          title: 'گوشی تست',
          priceToman: 19_500_000,
          url: 'https://www.digikala.com/product/dkp-1/',
          inStock: true,
        },
      ],
      lowestPriceToman: 19_500_000,
      cached: false,
      warnings: [],
      fetchedAt: new Date().toISOString(),
    }));

    const service = new NocheWatchService(
      prisma,
      { search: shoppingSearch } as unknown as NocheShoppingClient,
      {} as unknown as NocheTravelClient,
      {} as unknown as PushService,
      {} as unknown as NocheDivarClient,
      mockConfig(),
    );

    // 4 minutes after last check -> not due yet
    expect(await service.sweepDue(new Date(t0.getTime() + 4 * 60_000))).toBe(0);
    expect(shoppingSearch).not.toHaveBeenCalled();

    // 5 minutes after last check -> due, and passes maxAgeMs below 5 minutes
    expect(await service.sweepDue(new Date(t0.getTime() + 5 * 60_000))).toBe(1);
    expect(shoppingSearch).toHaveBeenCalledTimes(1);
    expect(shoppingSearch.mock.calls[0]?.[1]).toEqual({
      force: false,
      maxAgeMs: 4.5 * 60_000,
    });

    // Updating to 12 minutes persists refreshIntervalMinutes and returns it in DTO
    const updated = await service.update('admin-1', 'w-5m', {
      refreshIntervalMinutes: 12,
    });
    expect(updated.refreshIntervalMinutes).toBe(12);
  });
});
