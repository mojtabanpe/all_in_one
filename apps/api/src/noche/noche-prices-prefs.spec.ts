import { BadRequestException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '@all-in-one/api/db';
import {
  defaultNochePricePrefs,
  NOCHE_BUILTIN_PRICE_SOURCES,
  NOCHE_PRICE_SOURCE_CATALOG,
  type NochePricePrefsDto,
  updateNochePricePrefsSchema,
} from '@all-in-one/shared/schemas';
import { normalizeHttpProxyUrl } from '../config/env';
import { NocheCache } from './noche-cache';
import {
  buildPriceSourceCatalog,
  isPricePrefsCustomized,
  NochePricePrefsService,
  resolvePriceAdapter,
  validateSafeCustomSourceUrl,
} from './noche-price-prefs.service';
import {
  NochePricesClient,
  parseAlanchand,
  parseBonbast,
  parseTgju,
} from './noche-prices.client';
import type { NocheFetchFn } from './noche-shopping.client';

const jsonRes = (
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

describe('Noche market price parsers', () => {
  it('distinguishes a TGJU trading date from an actual midnight quote', () => {
    const [dollar, euro] = parseTgju({
      price_dollar_rl: { p: '2910000', t: '۱۹ آذر', ts: '2026-12-10 00:00:00' },
      price_eur: { p: '3189600', t: '۰۰:۰۰:۰۰', ts: '2026-12-11 00:00:00' },
    });
    expect(dollar).toMatchObject({
      updatedAt: '2026-12-09T20:30:00.000Z',
      updatedAtDateOnly: true,
    });
    expect(euro.updatedAt).toBe('2026-12-10T20:30:00.000Z');
    expect(euro.updatedAtDateOnly).toBeUndefined();
  });

  it('normalizes the Bonbast timestamp only when it is a valid update time', () => {
    expect(
      parseBonbast({ usd1: '290800', last_modified: '2026-12-11 16:22:30' })[0]
        .updatedAt,
    ).toBe('2026-12-11T16:22:30.000Z');
    expect(
      parseBonbast({ usd1: '290800', last_modified: 'unknown' })[0].updatedAt,
    ).toBeUndefined();
  });

  it('parses Bonbast JSON payload in Toman and USD ounce', () => {
    const items = parseBonbast({
      usd1: '290800',
      eur1: '313650',
      emami1: '262000000',
      azadi1: '258000000',
      azadi1_2: '138000000',
      azadi1_4: '75000000',
      azadi1g: '37000000',
      gol18: '25728334',
      mithqal: '111450000',
      ounce: '3713.26',
      last_modified: 'December 11, 2026 16:22',
    });
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    expect(items).toHaveLength(10);
    expect(byId['usd'].value).toBe(290_800);
    expect(byId['coin_emami'].value).toBe(262_000_000);
    expect(byId['gold_18k'].value).toBe(25_728_334);
    expect(byId['gold_ounce'].value).toBe(3713.26);
    expect(byId['gold_ounce'].unit).toBe('usd');
    expect(byId['usd'].updatedAt).toBe('2026-12-11T16:22:00.000Z');
  });

  it('parses AlanChand (الان چند) Persian digits and percent changes', () => {
    const currenciesHtml = `
      <time datetime="2026-12-11T20:55:08+03:30">۲۰:۵۵</time>
      <b data-live="c.usd" data-f="s">۲۹۲,۲۰۰</b>
      <bdi data-live="c.usd" data-f="p">−۰.۵۸%</bdi>
      <b data-live="c.eur" data-f="s">۳۱۵,۲۰۰</b>
      <bdi data-f="p" data-live="c.eur">+۱.۲۵%</bdi>
    `;
    const goldHtml = `
      <time datetime="2026-12-11T20:50:10+03:30">۲۰:۵۰</time>
      <span data-live="g.sekkeh" data-f="s">۲۵۹,۹۰۰,۰۰۰</span>
      <span data-live="g.18ayar" data-f="s">۲۵,۶۸۴,۵۰۰</span>
      <span data-live="g.usd_xau" data-f="s">۳,۷۰۴.۸۹</span>
    `;
    const items = parseAlanchand(currenciesHtml, goldHtml);
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    expect(byId['usd'].value).toBe(292_200);
    expect(byId['usd'].direction).toBe('down');
    expect(byId['usd'].changePercent).toBe(-0.58);
    expect(byId['usd'].updatedAt).toBe('2026-12-11T17:25:08.000Z');
    expect(byId['eur'].value).toBe(315_200);
    expect(byId['eur'].direction).toBe('up');
    expect(byId['eur'].changePercent).toBe(1.25);
    expect(byId['coin_emami'].value).toBe(259_900_000);
    expect(byId['gold_18k'].value).toBe(25_684_500);
    expect(byId['gold_ounce']).toMatchObject({
      value: 3704.89,
      updatedAt: '2026-12-11T17:20:10.000Z',
      changeReported: false,
    });
  });
});

describe('PG-057 NochePricesClient.latestForPrefs', () => {
  it('fetches distinct card sources in parallel and isolates one failing source', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('tgju.org')) {
        return jsonRes({
          current: {
            geram18: { p: '263392000', d: '1000000', dp: 0.38, dt: 'high' },
          },
        });
      }
      if (url.includes('alanchand.com/currencies-price')) {
        return new Response('<b data-live="c.usd" data-f="s">۲۹۲,۲۰۰</b>');
      }
      if (url.includes('alanchand.com/gold-price')) {
        return new Response(
          '<b data-live="g.sekkeh" data-f="s">۲۵۹,۹۰۰,۰۰۰</b>',
        );
      }
      if (url.includes('bonbast.com')) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response('not found', { status: 404 });
    });

    const prefs: NochePricePrefsDto = {
      enabledSources: ['tgju', 'bonbast', 'alanchand'],
      customSources: [
        {
          id: 'custom-site',
          label: 'سایت دلخواه',
          url: 'https://rates.example.com/',
        },
      ],
      cards: [
        { id: 'usd', sourceId: 'alanchand' },
        { id: 'eur', sourceId: 'bonbast' },
        { id: 'gold_18k', sourceId: 'tgju' },
        { id: 'gold_24k', sourceId: 'alanchand' },
        { id: 'coin_emami', sourceId: 'custom-site' },
      ],
    };

    const client = new NochePricesClient(
      new NocheCache(),
      fetchMock as unknown as NocheFetchFn,
      undefined,
      fetchMock as unknown as NocheFetchFn,
    );
    const sources = buildPriceSourceCatalog(prefs);
    const res = await client.latestForPrefs(prefs, sources);

    expect(res.items.map((item) => item.id)).toEqual([
      'usd',
      'eur',
      'gold_18k',
      'gold_24k',
      'coin_emami',
    ]);
    expect(res.items[0]).toMatchObject({
      id: 'usd',
      value: 292_200,
      sourceId: 'alanchand',
      sourceLabel: 'الان چند',
    });
    expect(res.items[1]).toMatchObject({
      id: 'eur',
      unavailable: true,
      sourceId: 'bonbast',
      sourceLabel: 'بن‌بست',
    });
    expect(res.items[2]).toMatchObject({
      id: 'gold_18k',
      value: 26_339_200,
      sourceId: 'tgju',
      sourceLabel: 'TGJU',
    });
    expect(res.items[3]).toMatchObject({
      id: 'gold_24k',
      unavailable: true,
      note: 'الان چند نرخ این دارایی را ارائه نمی‌دهد.',
    });
    expect(res.items[4]).toMatchObject({
      id: 'coin_emami',
      unavailable: true,
      sourceId: 'custom-site',
      sourceUrl: 'https://rates.example.com/',
    });
    expect(res.items[0].fetchedAt).toBeTypeOf('string');
    expect(res.items[1].fetchedAt).toBeUndefined();
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(
      'https://rates.example.com/',
    );
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.customized).toBe(true);
  });

  it('reports a fetch time only when a configured card receives a quote', async () => {
    const fetchMock = vi.fn(async () =>
      jsonRes({
        current: { price_dollar_rl: { p: '2910000' } },
      }),
    );
    const client = new NochePricesClient(new NocheCache(), fetchMock);
    const prefs: NochePricePrefsDto = {
      enabledSources: ['tgju'],
      customSources: [
        {
          id: 'custom-link',
          label: 'سایت دلخواه',
          url: 'https://rates.example.com/',
        },
      ],
      cards: [{ id: 'usd', sourceId: 'custom-link' }],
    };
    const linkOnly = await client.latestForPrefs(
      prefs,
      buildPriceSourceCatalog(prefs),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(linkOnly.fetchedAt).toBeUndefined();
    expect(linkOnly.items[0].fetchedAt).toBeUndefined();

    prefs.cards.push({ id: 'eur', sourceId: 'tgju' });
    const missingQuote = await client.latestForPrefs(
      prefs,
      buildPriceSourceCatalog(prefs),
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(missingQuote.fetchedAt).toBeUndefined();
    expect(missingQuote.items.every((item) => item.unavailable)).toBe(true);

    prefs.cards[0] = { id: 'usd', sourceId: 'tgju' };
    const withQuote = await client.latestForPrefs(
      prefs,
      buildPriceSourceCatalog(prefs),
    );
    expect(withQuote.fetchedAt).toBeTypeOf('string');
    expect(withQuote.fetchedAt).toBe(withQuote.items[0].fetchedAt);
  });

  it('fetches Bonbast two-step token + cookie flow cleanly', async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://www.bonbast.com/') {
        return new Response(
          `<script>$.post('/json', {param: "abc,xyz,2026"}, fn)</script>`,
          {
            status: 200,
            headers: { 'set-cookie': 'PHPSESSID=test123; path=/' },
          },
        );
      }
      if (url === 'https://www.bonbast.com/json') {
        expect(init?.method).toBe('POST');
        expect(String(init?.body)).toContain('param=abc%2Cxyz%2C2026');
        const h = init?.headers as Record<string, string>;
        expect(h['Cookie']).toContain('PHPSESSID=test123');
        return jsonRes({ usd1: '290800', emami1: '262000000' });
      }
      return new Response('unexpected', { status: 404 });
    });

    const prefs: NochePricePrefsDto = {
      enabledSources: ['bonbast'],
      customSources: [],
      cards: [{ id: 'usd', sourceId: 'bonbast' }],
    };
    const client = new NochePricesClient(
      new NocheCache(),
      undefined,
      undefined,
      fetchMock as unknown as NocheFetchFn,
    );
    const res = await client.latestForPrefs(
      prefs,
      buildPriceSourceCatalog(prefs),
    );
    expect(res.items).toHaveLength(1);
    expect(res.items[0].value).toBe(290_800);
    expect(res.items[0].sourceLabel).toBe('بن‌بست');
  });

  it('proxies Bonbast while fetching AlanChand, TGJU and PriceToDay directly (PG-058)', async () => {
    const directCalls: string[] = [];
    const proxyCalls: string[] = [];

    const directFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      directCalls.push(url);
      if (url.includes('tgju.org')) {
        return jsonRes({
          current: {
            sekee: { p: '2633200000', d: '0', dp: 0, dt: 'flat' },
          },
        });
      }
      if (url.includes('priceto.day')) {
        return jsonRes({ success: true, price: 2910000 });
      }
      if (url.includes('alanchand.com/currencies-price')) {
        return new Response('<b data-live="c.eur" data-f="s">۳۱۴,۴۰۰</b>');
      }
      if (url.includes('alanchand.com/gold-price')) {
        return new Response('');
      }
      return new Response('should have used proxy', { status: 500 });
    });

    const proxyFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      proxyCalls.push(url);
      if (url === 'https://www.bonbast.com/') {
        return new Response(
          `<script>$.post('/json', {param: "tok123"}, fn)</script>`,
          { status: 200 },
        );
      }
      if (url === 'https://www.bonbast.com/json') {
        return jsonRes({ usd1: '290800' });
      }
      return new Response('should have been direct', { status: 500 });
    });

    const config = {
      get: (key: string) =>
        key === 'NOCHE_PROXY_URL' ? 'http://127.0.0.1:7890' : undefined,
    } as unknown as ConfigService;

    const prefs: NochePricePrefsDto = {
      enabledSources: ['tgju', 'bonbast', 'alanchand', 'pricetoday'],
      customSources: [],
      cards: [
        { id: 'usd', sourceId: 'bonbast' },
        { id: 'eur', sourceId: 'alanchand' },
        { id: 'coin_emami', sourceId: 'tgju' },
      ],
    };

    const client = new NochePricesClient(
      new NocheCache(),
      directFetch as unknown as NocheFetchFn,
      config,
      proxyFetch as unknown as NocheFetchFn,
    );

    const res = await client.latestForPrefs(
      prefs,
      buildPriceSourceCatalog(prefs),
    );
    expect(res.items.map((i) => [i.id, i.sourceId, i.value])).toEqual([
      ['usd', 'bonbast', 290_800],
      ['eur', 'alanchand', 314_400],
      ['coin_emami', 'tgju', 263_320_000],
    ]);

    expect(proxyCalls).toEqual([
      'https://www.bonbast.com/',
      'https://www.bonbast.com/json',
    ]);
    expect(directCalls).toHaveLength(3);
    expect(
      directCalls.filter((url) => url.includes('alanchand.com')),
    ).toHaveLength(2);
    expect(directCalls.some((url) => url.includes('tgju.org'))).toBe(true);

    // PriceToDay also stays direct
    const ptPrefs: NochePricePrefsDto = {
      enabledSources: ['pricetoday'],
      customSources: [],
      cards: [{ id: 'usd', sourceId: 'pricetoday' }],
    };
    const ptRes = await client.latestForPrefs(
      ptPrefs,
      buildPriceSourceCatalog(ptPrefs),
    );
    expect(ptRes.items[0].value).toBe(291_000);
    expect(directCalls.some((u) => u.includes('priceto.day'))).toBe(true);
    expect(proxyCalls.some((u) => u.includes('priceto.day'))).toBe(false);
  });

  it('keeps proxy details out of failures and never sends Bonbast requests directly', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const directFetch = vi.fn<NocheFetchFn>();
    const proxyAddress = '127.0.0.1:17890';
    const proxyFetch = vi.fn<NocheFetchFn>().mockRejectedValue(
      new TypeError('fetch failed', {
        cause: new Error(
          `connect ECONNREFUSED ${proxyAddress} via https://user:example-secret@${proxyAddress}`,
        ),
      }),
    );
    const prefs: NochePricePrefsDto = {
      enabledSources: ['bonbast'],
      customSources: [],
      cards: [{ id: 'usd', sourceId: 'bonbast' }],
    };
    try {
      for (const fetchProxy of [proxyFetch, undefined]) {
        const client = new NochePricesClient(
          new NocheCache(),
          directFetch,
          undefined,
          fetchProxy,
        );
        const result = await client.latestForPrefs(
          prefs,
          buildPriceSourceCatalog(prefs),
        );
        expect(result.warnings.join(' ')).toContain('بن‌بست');
        expect(JSON.stringify(result)).not.toContain(proxyAddress);
        expect(JSON.stringify(result)).not.toContain('example-secret');
      }
      expect(proxyFetch).toHaveBeenCalledOnce();
      expect(directFetch).not.toHaveBeenCalled();
      expect(log.mock.calls).toEqual([
        ['Noche prices bonbast failed (proxy)'],
        ['Noche prices bonbast failed (proxy)'],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it('normalizes valid http/https proxy URLs and rejects invalid ones', () => {
    expect(normalizeHttpProxyUrl('http://127.0.0.1:7890')).toBe(
      'http://127.0.0.1:7890',
    );
    expect(normalizeHttpProxyUrl(' https://proxy.example.com:8443 ')).toBe(
      'https://proxy.example.com:8443',
    );
    expect(normalizeHttpProxyUrl('')).toBeNull();
    expect(normalizeHttpProxyUrl(undefined)).toBeNull();
    expect(normalizeHttpProxyUrl('socks5://127.0.0.1:7891')).toBeNull();
    expect(normalizeHttpProxyUrl('not-a-url')).toBeNull();
    expect(normalizeHttpProxyUrl('http:proxy.example.test')).toBeNull();
  });
});

describe('PG-057 SSRF guard & NochePricePrefsService', () => {
  const publicLookup = async () => [{ address: '93.184.216.34' }];
  const privateLookup = async () => [{ address: '10.0.0.5' }];

  it.each([
    'http://bonbast.com/',
    'https://localhost/rates',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://192.168.1.1/',
    'https://internal.local/',
    'https://user:pass@bonbast.com/',
    'https://bonbast.com:8443/',
  ])('rejects unsafe custom source URL %s', async (badUrl) => {
    await expect(
      validateSafeCustomSourceUrl(badUrl, publicLookup),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a hostname whose DNS resolves to a private IP', async () => {
    await expect(
      validateSafeCustomSourceUrl('https://rebind.example.com/', privateLookup),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts valid public HTTPS URLs and resolves known adapters', async () => {
    const bonbast = await validateSafeCustomSourceUrl(
      'https://www.bonbast.com/',
      publicLookup,
    );
    expect(bonbast.host).toBe('www.bonbast.com');
    expect(resolvePriceAdapter(bonbast.host)).toBe('bonbast');
    expect(resolvePriceAdapter('alanchand.com')).toBe('alanchand');
    expect(resolvePriceAdapter('rates.example.com')).toBe('link');
  });

  it('saves, reads and resets per-user price prefs in Prisma', async () => {
    const store = new Map<string, unknown>();
    const prisma = {
      nochePricePrefs: {
        findUnique: vi.fn(async ({ where }: { where: { userId: string } }) =>
          store.has(where.userId)
            ? { configJson: store.get(where.userId) }
            : null,
        ),
        upsert: vi.fn(
          async ({
            where,
            create,
          }: {
            where: { userId: string };
            create: { configJson: unknown };
          }) => {
            store.set(where.userId, create.configJson);
            return create;
          },
        ),
        deleteMany: vi.fn(async ({ where }: { where: { userId: string } }) => {
          store.delete(where.userId);
          return { count: 1 };
        }),
      },
    } as unknown as PrismaService;

    const service = new NochePricePrefsService(prisma, publicLookup);
    const initial = await service.get('u-1');
    expect(initial).toEqual(defaultNochePricePrefs());
    expect(isPricePrefsCustomized(initial)).toBe(false);

    const saved = await service.save('u-1', {
      enabledSources: ['tgju', 'bonbast', 'alanchand'],
      customSources: [
        { id: 'my-gold', label: 'طلایار', url: 'https://rates.example.com/' },
      ],
      cards: [
        { id: 'usd', sourceId: 'bonbast' },
        { id: 'gold_18k', sourceId: 'alanchand' },
      ],
    });
    expect(saved.cards).toHaveLength(2);
    expect(isPricePrefsCustomized(saved)).toBe(true);

    const loaded = await service.get('u-1');
    expect(loaded).toEqual(saved);

    const reset = await service.reset('u-1');
    expect(reset).toEqual(defaultNochePricePrefs());
    expect(await service.get('u-1')).toEqual(defaultNochePricePrefs());
  });

  it('removes built-in Chand while keeping AlanChand and migrating legacy stored Chand prefs (PG-061)', async () => {
    expect(NOCHE_BUILTIN_PRICE_SOURCES).toEqual([
      'tgju',
      'bonbast',
      'alanchand',
      'pricetoday',
    ]);
    expect(NOCHE_PRICE_SOURCE_CATALOG.map((src) => src.id)).toEqual([
      'tgju',
      'bonbast',
      'alanchand',
      'pricetoday',
    ]);
    expect(
      NOCHE_PRICE_SOURCE_CATALOG.some((src) => src.host === 'chand.app'),
    ).toBe(false);
    expect(resolvePriceAdapter('alanchand.com')).toBe('alanchand');
    expect(resolvePriceAdapter('chand.app')).toBe('link');

    expect(
      updateNochePricePrefsSchema.safeParse({
        enabledSources: ['chand'],
        customSources: [],
        cards: [{ id: 'usd', sourceId: 'chand' }],
      }).success,
    ).toBe(false);

    const store = new Map<string, unknown>([
      [
        'u-legacy-only-chand',
        {
          enabledSources: ['chand'],
          customSources: [],
          cards: [
            { id: 'usd', sourceId: 'chand' },
            { id: 'gold_24k', sourceId: 'chand' },
          ],
        },
      ],
      [
        'u-legacy-all-five',
        {
          enabledSources: [
            'tgju',
            'bonbast',
            'alanchand',
            'chand',
            'pricetoday',
          ],
          customSources: [
            {
              id: 'my-gold',
              label: 'طلایار',
              url: 'https://rates.example.com/',
            },
          ],
          cards: [
            { id: 'usd', sourceId: 'chand' },
            { id: 'eur', sourceId: 'bonbast' },
            { id: 'coin_emami', sourceId: 'my-gold' },
          ],
        },
      ],
    ]);
    const prisma = {
      nochePricePrefs: {
        findUnique: vi.fn(async ({ where }: { where: { userId: string } }) =>
          store.has(where.userId)
            ? { configJson: store.get(where.userId) }
            : null,
        ),
      },
    } as unknown as PrismaService;

    const service = new NochePricePrefsService(prisma, publicLookup);

    const onlyChand = await service.get('u-legacy-only-chand');
    expect(onlyChand).toEqual({
      enabledSources: ['tgju', 'alanchand'],
      customSources: [],
      cards: [
        { id: 'usd', sourceId: 'alanchand' },
        { id: 'gold_24k', sourceId: 'tgju' },
      ],
    });

    const allFive = await service.get('u-legacy-all-five');
    expect(allFive).toEqual({
      enabledSources: ['tgju', 'bonbast', 'alanchand', 'pricetoday'],
      customSources: [
        {
          id: 'my-gold',
          label: 'طلایار',
          url: 'https://rates.example.com/',
        },
      ],
      cards: [
        { id: 'usd', sourceId: 'alanchand' },
        { id: 'eur', sourceId: 'bonbast' },
        { id: 'coin_emami', sourceId: 'my-gold' },
      ],
    });
  });
});
