import {
  ForbiddenException,
  Logger,
  type ExecutionContext,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AiGateway } from '@all-in-one/api/ai';
import type { PrismaService } from '@all-in-one/api/db';
import type { PushService } from '../push/push.service';
import { ToolCollector } from '../tools/tool-collector';
import { nocheTools } from '../tools/noche-tools';
import { isoToJalaliSlug, resolveIranCity } from './iran-cities';
import { NocheAccessGuard, NocheAccessService } from './noche-access';
import { NocheCache } from './noche-cache';
import {
  NocheShoppingClient,
  type NocheFetchFn,
} from './noche-shopping.client';
import { ALIBABA_TRAIN_STATIONS } from './alibaba-train-stations';
import { NocheLocationsService, pickPlace } from './noche-locations';
import { NocheTravelClient } from './noche-travel.client';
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

  it('allows only ADMIN by default and blocks CUSTOMER with 403 Forbidden', async () => {
    const access = new NocheAccessService(mockConfig(), prisma);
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

  it('supports future beta and public rollout modes cleanly', () => {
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

  it('registers Noocheh tools only for ADMIN and rejects CUSTOMER calls', async () => {
    const access = new NocheAccessService(mockConfig(), prisma);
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

    const customerCollector = new ToolCollector('cust-1', 'CUSTOMER');
    if (access.canAccessUser({ id: 'cust-1', role: 'CUSTOMER' })) {
      nocheTools(customerCollector, { access, shopping, travel, watches });
    }
    expect(customerCollector.names).toEqual([]);
    expect(customerCollector.availableGroups()).not.toContain('noche');

    const adminCollector = new ToolCollector('admin-1', 'ADMIN');
    if (access.canAccessUser({ id: 'admin-1', role: 'ADMIN' })) {
      nocheTools(adminCollector, { access, shopping, travel, watches });
    }
    expect(adminCollector.names).toContain('noche_search_shopping');
    expect(adminCollector.names).toContain('noche_search_travel');
    expect(adminCollector.names).toContain('noche_pin_watch');

    // Defense-in-depth: even if tools were registered on a customer sink, calling rejects
    const forcedCustomer = new ToolCollector('cust-1', 'CUSTOMER');
    nocheTools(forcedCustomer, { access, shopping, travel, watches });
    const res = await forcedCustomer.call(
      'noche_search_shopping',
      JSON.stringify({ query: 'گوشی' }),
    );
    expect(res.ok).toBe(false);
    expect(res.text).toContain('مدیر');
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
