import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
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
import { NocheTravelClient } from './noche-travel.client';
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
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
        return jsonResponse({
          data: {
            products: [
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
            ],
          },
        });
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
