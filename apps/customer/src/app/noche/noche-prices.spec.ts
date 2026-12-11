import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  NOCHE_PRICE_SOURCE_CATALOG,
  type NochePriceSourceInfo,
  type NochePricesResult,
} from '@all-in-one/shared/schemas';
import { API_BASE_URL } from '@all-in-one/web/shared';
import { NochePricesPanel } from './noche-prices';

function buildSources(enabled: string[]): NochePriceSourceInfo[] {
  return NOCHE_PRICE_SOURCE_CATALOG.map((meta) => ({
    ...meta,
    builtin: true,
    enabled: enabled.includes(meta.id),
  }));
}

function sampleResponse(
  over: Partial<NochePricesResult> = {},
): NochePricesResult {
  return {
    items: [
      {
        id: 'usd',
        label: 'دلار آزاد',
        value: 291_000,
        unit: 'toman',
        change: 1_500,
        changePercent: 0.52,
        direction: 'up',
        updatedAt: '2026-12-11T10:00:00.000Z',
        sourceId: 'tgju',
        sourceLabel: 'TGJU',
        sourceUrl: 'https://www.tgju.org/',
      },
      {
        id: 'coin_emami',
        label: 'سکه امامی',
        value: 263_320_000,
        unit: 'toman',
        change: -100_000,
        changePercent: -0.04,
        direction: 'down',
        sourceId: 'tgju',
        sourceLabel: 'TGJU',
        sourceUrl: 'https://www.tgju.org/',
      },
    ],
    source: 'TGJU',
    sourceUrl: 'https://www.tgju.org/',
    fetchedAt: '2026-12-11T10:05:00.000Z',
    cached: false,
    stale: false,
    warnings: [],
    prefs: {
      enabledSources: ['tgju'],
      customSources: [],
      cards: [
        { id: 'usd', sourceId: 'tgju' },
        { id: 'coin_emami', sourceId: 'tgju' },
      ],
    },
    sources: buildSources(['tgju']),
    customized: false,
    ...over,
  };
}

describe('NochePricesPanel customisation & multi-source (PG-057)', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function setup(initial = sampleResponse()) {
    TestBed.configureTestingModule({
      imports: [NochePricesPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    });
    const fixture = TestBed.createComponent(NochePricesPanel);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    http.expectOne('/api/noche/prices').flush(initial);
    const settle = async () => {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, http, el, settle };
  }

  it('removes a card and persists updated prefs via PUT /api/noche/prices/prefs', async () => {
    const { http, el, settle } = await setup();
    const cards = el.querySelectorAll('[data-testid="noche-price"]');
    expect(cards).toHaveLength(2);

    const removeBtn = cards[1].querySelector<HTMLButtonElement>(
      '[data-testid="noche-price-remove"]',
    );
    expect(removeBtn).not.toBeNull();
    removeBtn?.click();

    const put = http.expectOne('/api/noche/prices/prefs');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body.cards).toEqual([{ id: 'usd', sourceId: 'tgju' }]);
    put.flush(
      sampleResponse({
        items: [sampleResponse().items[0]],
        prefs: {
          enabledSources: ['tgju'],
          customSources: [],
          cards: [{ id: 'usd', sourceId: 'tgju' }],
        },
        customized: true,
      }),
    );
    await settle();

    expect(el.querySelectorAll('[data-testid="noche-price"]')).toHaveLength(1);
    expect(
      el.querySelector('[data-testid="noche-prices-reset"]'),
    ).not.toBeNull();
  });

  it('adds Bonbast & AlanChand sources, changes a card source, and resets to default', async () => {
    const withBonbast = sampleResponse({
      prefs: {
        enabledSources: ['tgju', 'bonbast', 'alanchand'],
        customSources: [],
        cards: [
          { id: 'usd', sourceId: 'tgju' },
          { id: 'coin_emami', sourceId: 'tgju' },
        ],
      },
      sources: buildSources(['tgju', 'bonbast', 'alanchand']),
      customized: true,
    });
    const { http, el, settle } = await setup(withBonbast);

    // Open per-card source switcher on USD card and choose Bonbast.
    const srcBtn = el.querySelector<HTMLButtonElement>(
      '[data-price-id="usd"] [data-testid="noche-price-source-btn"]',
    );
    srcBtn?.click();
    await settle();

    const bonbastOption = document.querySelector<HTMLButtonElement>(
      '[data-source-option="bonbast"]',
    );
    expect(bonbastOption?.textContent).toContain('بن‌بست');
    bonbastOption?.click();

    const put = http.expectOne('/api/noche/prices/prefs');
    await settle();
    expect(srcBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body.cards[0]).toEqual({
      id: 'usd',
      sourceId: 'bonbast',
    });
    put.flush(
      sampleResponse({
        items: [
          {
            ...sampleResponse().items[0],
            value: 290_800,
            sourceId: 'bonbast',
            sourceLabel: 'بن‌بست',
            sourceUrl: 'https://www.bonbast.com/',
          },
          sampleResponse().items[1],
        ],
        source: 'بن‌بست، TGJU',
        prefs: {
          enabledSources: ['tgju', 'bonbast', 'alanchand'],
          customSources: [],
          cards: [
            { id: 'usd', sourceId: 'bonbast' },
            { id: 'coin_emami', sourceId: 'tgju' },
          ],
        },
        sources: buildSources(['tgju', 'bonbast', 'alanchand']),
        customized: true,
      }),
    );
    await settle();

    const usdCard = el.querySelector('[data-price-id="usd"]');
    expect(
      usdCard?.querySelector('[data-testid="noche-price-value"]')?.textContent,
    ).toBe('۲۹۰٬۸۰۰');
    expect(usdCard?.textContent).toContain('تومان');
    expect(usdCard?.textContent).toContain('بن‌بست');

    // Reset back to defaults via DELETE /api/noche/prices/prefs.
    const resetBtn = el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-prices-reset"]',
    );
    resetBtn?.click();
    const del = http.expectOne('/api/noche/prices/prefs');
    expect(del.request.method).toBe('DELETE');
    del.flush(sampleResponse());
    await settle();
    expect(el.querySelector('[data-testid="noche-prices-reset"]')).toBeNull();
  });

  it('keeps Persian numeric grouping and distinguishes a rate date from a fetch time', async () => {
    const initial = sampleResponse();
    initial.items[0] = {
      ...initial.items[0],
      updatedAt: '2026-12-09T20:30:00.000Z',
      updatedAtDateOnly: true,
    };
    initial.items[1] = {
      ...initial.items[1],
      fetchedAt: '2026-12-11T17:25:00.000Z',
      changeReported: false,
      sourceId: 'bonbast',
    };
    const { el } = await setup(initial);
    const dollar = el.querySelector('[data-price-id="usd"]');
    expect(dollar?.querySelector('time')?.textContent).toBe('۱۹ آذر');
    expect(dollar?.textContent).toContain('تاریخ نرخ');
    const coin = el.querySelector('[data-price-id="coin_emami"]');
    expect(coin?.querySelector('bdi[dir="ltr"]')?.textContent).toBe(
      '۲۶۳٬۳۲۰٬۰۰۰',
    );
    expect(coin?.querySelector('time')?.textContent).toBe('۲۰ آذر، ۲۰:۵۵');
    expect(coin?.textContent).toContain('زمان دریافت');
    expect(coin?.textContent).not.toContain('٪');
    expect(
      el
        .querySelector('[data-testid="noche-prices-source"] time')
        ?.getAttribute('datetime'),
    ).toBe(initial.fetchedAt);
  });

  it('hides the fetch time when a custom link-only source provides a link without a quote', async () => {
    const initial = sampleResponse();
    const customSource: NochePriceSourceInfo = {
      id: 'custom-site',
      label: 'سایت دلخواه',
      shortLabel: 'سایت دلخواه',
      host: 'rates.example.com',
      url: 'https://rates.example.com/',
      builtin: false,
      adapter: 'link',
      supportedIds: ['usd'],
      enabled: true,
    };
    const { el } = await setup({
      ...initial,
      source: 'سایت دلخواه',
      sourceUrl: 'https://rates.example.com/',
      items: [
        {
          ...initial.items[0],
          value: 0,
          updatedAt: undefined,
          sourceId: 'custom-site',
          sourceLabel: 'سایت دلخواه',
          sourceUrl: 'https://rates.example.com/',
          unavailable: true,
          note: 'برای مشاهدهٔ نرخ به منبع مراجعه کنید.',
        },
      ],
      prefs: {
        enabledSources: [],
        customSources: [
          {
            id: 'custom-site',
            label: 'سایت دلخواه',
            url: 'https://rates.example.com/',
          },
        ],
        cards: [{ id: 'usd', sourceId: 'custom-site' }],
      },
      sources: [...buildSources([]), customSource],
    });
    const footer = el.querySelector('[data-testid="noche-prices-source"]');
    expect(footer?.querySelector('a')?.href).toBe('https://rates.example.com/');
    expect(footer?.querySelector('time')).toBeNull();
    expect(footer?.textContent).not.toContain('زمان دریافت');
  });

  it('lists AlanChand in Manage Sources and omits removed Chand (PG-061)', async () => {
    const { el, settle } = await setup();
    const sourcesBtn = el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-prices-sources-btn"]',
    );
    sourcesBtn?.click();
    await settle();

    const rows = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="noche-source-row"]',
      ),
    );
    const ids = rows.map((row) => row.getAttribute('data-source-id'));
    expect(ids).toEqual(['tgju', 'bonbast', 'alanchand', 'pricetoday']);
    expect(ids).not.toContain('chand');
    const alanchandRow = rows.find(
      (row) => row.getAttribute('data-source-id') === 'alanchand',
    );
    expect(alanchandRow?.textContent).toContain('الان چند');
    expect(document.body.textContent).not.toContain('chand.app');
  });

  it('adds a missing card via the Add Card dialog and saves it', async () => {
    const { http, el, settle } = await setup();
    const addBtn = el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-prices-add-card"]',
    );
    addBtn?.click();
    await settle();

    const addGold = document.querySelector<HTMLButtonElement>(
      '[data-add-id="gold_18k"]',
    );
    expect(addGold).not.toBeNull();
    addGold?.click();

    const put = http.expectOne('/api/noche/prices/prefs');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body.cards.map((c: { id: string }) => c.id)).toContain(
      'gold_18k',
    );
    put.flush(sampleResponse({ customized: true }));
    await settle();
  });

  it('shows card-shaped skeletons on initial load and replaces them once quotes arrive', async () => {
    TestBed.configureTestingModule({
      imports: [NochePricesPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
      ],
    });
    const fixture = TestBed.createComponent(NochePricesPanel);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const grid = el.querySelector('[data-testid="noche-prices-skeleton"]');
    expect(grid?.getAttribute('aria-busy')).toBe('true');
    const skeletonCards = el.querySelectorAll(
      '[data-testid="noche-price-skeleton"]',
    );
    expect(skeletonCards).toHaveLength(6);
    expect(
      skeletonCards[0].querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThanOrEqual(6);
    expect(el.querySelector('[data-testid="noche-price"]')).toBeNull();

    http.expectOne('/api/noche/prices').flush(sampleResponse());
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();

    expect(
      el.querySelector('[data-testid="noche-prices-skeleton"]'),
    ).toBeNull();
    expect(el.querySelectorAll('[data-testid="noche-price"]')).toHaveLength(2);
  });

  it('shows in-card skeletons across all cards on first and repeated refresh without clearing the grid', async () => {
    const { fixture, http, el, settle } = await setup();
    const tick = async () => {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve, 0));
      TestBed.tick();
      fixture.detectChanges();
    };
    const refreshBtn = el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-prices-refresh"]',
    );
    expect(refreshBtn).not.toBeNull();

    // First refresh switches to ?force=1.
    refreshBtn?.click();
    await tick();
    const firstRefresh = http.expectOne('/api/noche/prices?force=1');
    expect(el.querySelectorAll('[data-testid="noche-price"]')).toHaveLength(2);
    expect(
      el.querySelectorAll('[data-testid="noche-price-card-skeleton"]'),
    ).toHaveLength(2);
    expect(
      el.querySelectorAll('[data-testid="noche-price-time-skeleton"]'),
    ).toHaveLength(2);
    expect(el.querySelector('[data-testid="noche-price-value"]')).toBeNull();
    expect(
      el.querySelector('[data-testid="noche-prices-source-skeleton"]'),
    ).not.toBeNull();

    firstRefresh.flush(
      sampleResponse({
        items: [
          { ...sampleResponse().items[0], value: 295_000 },
          sampleResponse().items[1],
        ],
      }),
    );
    await settle();

    expect(
      el.querySelector('[data-testid="noche-price-card-skeleton"]'),
    ).toBeNull();
    expect(
      el.querySelector(
        '[data-price-id="usd"] [data-testid="noche-price-value"]',
      )?.textContent,
    ).toBe('۲۹۵٬۰۰۰');

    // Second refresh calls prices.reload() and shows skeletons again.
    refreshBtn?.click();
    await tick();
    const secondRefresh = http.expectOne('/api/noche/prices?force=1');
    expect(
      el.querySelectorAll('[data-testid="noche-price-card-skeleton"]'),
    ).toHaveLength(2);

    secondRefresh.flush(sampleResponse());
    await settle();
    expect(
      el.querySelector('[data-testid="noche-price-card-skeleton"]'),
    ).toBeNull();
  });

  it('shows a skeleton only on the card whose source is changing and clears it on error', async () => {
    const multi = sampleResponse({
      prefs: {
        enabledSources: ['tgju', 'bonbast'],
        customSources: [],
        cards: [
          { id: 'usd', sourceId: 'tgju' },
          { id: 'coin_emami', sourceId: 'tgju' },
        ],
      },
      sources: buildSources(['tgju', 'bonbast']),
      customized: true,
    });
    const { http, el, settle } = await setup(multi);

    const srcBtn = el.querySelector<HTMLButtonElement>(
      '[data-price-id="usd"] [data-testid="noche-price-source-btn"]',
    );
    srcBtn?.click();
    await settle();

    const bonbastOption = document.querySelector<HTMLButtonElement>(
      '[data-source-option="bonbast"]',
    );
    bonbastOption?.click();
    await settle();

    const put = http.expectOne('/api/noche/prices/prefs');
    const usdCard = el.querySelector('[data-price-id="usd"]');
    const coinCard = el.querySelector('[data-price-id="coin_emami"]');

    expect(srcBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(usdCard?.getAttribute('aria-busy')).toBe('true');
    expect(
      usdCard?.querySelector('[data-testid="noche-price-card-skeleton"]'),
    ).not.toBeNull();
    expect(
      usdCard?.querySelector('[data-testid="noche-price-time-skeleton"]'),
    ).not.toBeNull();
    expect(
      usdCard?.querySelector('[data-testid="noche-price-value"]'),
    ).toBeNull();
    expect(usdCard?.textContent).toContain('بن‌بست');

    // Sibling card remains visible and untouched.
    expect(coinCard?.getAttribute('aria-busy')).toBeNull();
    expect(
      coinCard?.querySelector('[data-testid="noche-price-card-skeleton"]'),
    ).toBeNull();
    expect(
      coinCard?.querySelector('[data-testid="noche-price-value"]')?.textContent,
    ).toBe('۲۶۳٬۳۲۰٬۰۰۰');

    // Error recovery: skeleton clears and previous value stays visible.
    put.flush({ message: 'failed' }, { status: 500, statusText: 'Error' });
    await settle();

    expect(usdCard?.getAttribute('aria-busy')).toBeNull();
    expect(
      usdCard?.querySelector('[data-testid="noche-price-card-skeleton"]'),
    ).toBeNull();
    expect(
      usdCard?.querySelector('[data-testid="noche-price-value"]')?.textContent,
    ).toBe('۲۹۱٬۰۰۰');
  });
});
