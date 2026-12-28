import {
  type HttpInterceptorFn,
  HttpResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { of } from 'rxjs';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import {
  canAccessNocheRole,
  type NocheDivarResult,
  type NochePricesResult,
  type NocheShoppingResult,
  type NocheSuggestionsResult,
  type NocheWatchDto,
} from '@all-in-one/shared/schemas';
import {
  API_BASE_URL,
  AssistantStore,
  AuthStore,
} from '@all-in-one/web/shared';
import { nocheGuard } from './noche.guard';
import { NochePage } from './noche';
import { NOCHE_PREVIEW_TIMEOUT_MS, previewableUrl } from './noche-preview';
import type { NocheSearchSource } from './noche-search';
import { NocheSession } from './noche-session';

/**
 * Personal suggestions (PG-050) are answered here, so every page test sees the server's reply without
 * a pending request; `suggestionsReply` sets what the server returns and `suggestionCalls` counts asks.
 */
const NO_SUGGESTIONS: NocheSuggestionsResult = {
  suggestions: [],
  historyCount: 0,
  source: 'none',
};
let suggestionsReply: NocheSuggestionsResult = NO_SUGGESTIONS;
const suggestionCalls: string[] = [];
const billingTier = 'staff';
const suggestionsStub: HttpInterceptorFn = (req, next) => {
  if (req.url.endsWith('/billing/access')) {
    return of(new HttpResponse({ status: 200, body: { tier: billingTier } }));
  }
  if (
    req.url.endsWith('/noche/suggestions') ||
    req.url.endsWith('/noche/history')
  ) {
    suggestionCalls.push(`${req.method} ${req.url}`);
    if (req.method === 'DELETE') {
      suggestionsReply = NO_SUGGESTIONS;
      return of(
        new HttpResponse({ status: 200, body: { ok: true, deleted: 3 } }),
      );
    }
    return of(new HttpResponse({ status: 200, body: suggestionsReply }));
  }
  return next(req);
};

describe('nocheGuard', () => {
  afterEach(() => TestBed.resetTestingModule());

  function runGuard(
    user: { role: 'ADMIN' | 'CUSTOMER'; nocheAvailable?: boolean } | null,
  ) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthStore,
          useValue: { load: vi.fn().mockResolvedValue(user) },
        },
      ],
    });
    const router = TestBed.inject(Router);
    return TestBed.runInInjectionContext(async () => {
      const res = await nocheGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/noche' } as RouterStateSnapshot,
      );
      return { res, router };
    });
  }

  it('allows ADMIN users', async () => {
    const { res } = await runGuard({ role: 'ADMIN' });
    expect(res).toBe(true);
    expect(canAccessNocheRole('ADMIN')).toBe(true);
  });

  it('allows customers by default', async () => {
    expect((await runGuard({ role: 'CUSTOMER' })).res).toBe(true);
    expect(canAccessNocheRole('CUSTOMER')).toBe(true);
  });

  it('redirects a customer when the server turns off Noche', async () => {
    const { res, router } = await runGuard({
      role: 'CUSTOMER',
      nocheAvailable: false,
    });
    expect(router.serializeUrl(res as UrlTree)).toBe(
      '/sections?noche=unavailable',
    );
  });

  it('redirects unauthenticated users to login', async () => {
    const { res, router } = await runGuard(null);
    expect(res).toBeInstanceOf(UrlTree);
    expect(router.serializeUrl(res as UrlTree)).toContain('/login');
  });
});

describe('NochePage', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('pins shopping watch with notifyOnChange=false by default and toggles opt-in alert explicitly', async () => {
    const ask = vi.fn();
    TestBed.configureTestingModule({
      imports: [NochePage],
      providers: [
        provideHttpClient(withInterceptors([suggestionsStub])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AssistantStore, useValue: { ask } },
      ],
    });
    const fixture = TestBed.createComponent(NochePage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const sampleWatch: NocheWatchDto = {
      id: '11111111-1111-1111-1111-111111111111',
      domain: 'shopping',
      title: 'گوشی سامسونگ',
      query: { query: 'گوشی سامسونگ', sort: 'cheapest' },
      notifyOnChange: false,
      targetPriceToman: null,
      refreshIntervalHours: 4,
      refreshIntervalMinutes: 240,
      paused: false,
      lowestPriceToman: 25_000_000,
      previousLowestPriceToman: null,
      resultCount: 2,
      topItems: [],
      lastStatus: 'ok',
      lastError: null,
      lastCheckedAt: new Date().toISOString(),
      lastNotifiedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    http.expectOne('/api/noche/watches').flush([sampleWatch]);
    await fixture.whenStable();
    fixture.detectChanges();

    // Verify pinning sends notifyOnChange: false
    const comp = fixture.componentInstance as unknown as {
      pinShopping: (r: unknown) => Promise<void>;
      toggleNotify: (w: NocheWatchDto, enabled: boolean) => Promise<void>;
    };
    const pinPromise = comp.pinShopping({
      query: { query: 'گوشی سامسونگ', sort: 'cheapest' },
      items: [],
      lowestPriceToman: null,
      cached: false,
      warnings: [],
      fetchedAt: new Date().toISOString(),
    });
    const pinReq = http.expectOne('/api/noche/watches');
    expect(pinReq.request.method).toBe('POST');
    expect(pinReq.request.body.notifyOnChange).toBe(false);
    pinReq.flush(sampleWatch);
    await pinPromise;

    // Verify explicit opt-in toggle sends PATCH { notifyOnChange: true }
    const togglePromise = comp.toggleNotify(sampleWatch, true);
    const patchReq = http.expectOne(`/api/noche/watches/${sampleWatch.id}`);
    expect(patchReq.request.method).toBe('PATCH');
    expect(patchReq.request.body).toEqual({ notifyOnChange: true });
    patchReq.flush({ ...sampleWatch, notifyOnChange: true });
    await togglePromise;
  });
});

describe('NochePage AI step, images and preview (PG-044)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    suggestionsReply = NO_SUGGESTIONS;
  });

  async function setup(sources: NocheSearchSource[] = ['digikala', 'torob']) {
    TestBed.configureTestingModule({
      imports: [NochePage],
      providers: [
        provideHttpClient(withInterceptors([suggestionsStub])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AuthStore, useValue: { user: () => ({ role: 'ADMIN' }) } },
        { provide: AssistantStore, useValue: { ask: vi.fn() } },
      ],
    });
    TestBed.inject(NocheSession).for(null).shopSources.set(sources);
    const fixture = TestBed.createComponent(NochePage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/noche/watches').flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const typePrompt = (text: string) => {
      const box = el.querySelector<HTMLTextAreaElement>('#noche-prompt')!;
      box.value = text;
      box.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const ask = () =>
      el.querySelector<HTMLButtonElement>('[data-testid="noche-ask"]')!.click();
    return { fixture, http, el, settle, typePrompt, ask };
  }

  const shoppingResult = (
    items: NocheShoppingResult['items'],
  ): NocheShoppingResult => ({
    query: { query: 'گوشی سامسونگ Galaxy A55', sort: 'relevance' },
    items,
    lowestPriceToman: items[0]?.priceToman ?? null,
    cached: false,
    warnings: [],
    fetchedAt: new Date().toISOString(),
  });

  it('paints its own section colour and ambient light (applet-noche, PG-048)', async () => {
    const { el } = await setup();
    const root = el.querySelector<HTMLElement>('[data-testid="noche-root"]')!;
    expect(root.classList).toContain('applet-noche');
    expect(root.classList).toContain('lx-stage');
  });

  it('renders the prompt as a wrapping, auto-growing textarea (no horizontal overflow)', async () => {
    const { el } = await setup();
    const box = el.querySelector<HTMLTextAreaElement>('#noche-prompt')!;
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.getAttribute('wrap')).toBe('soft');
    expect(box.className).toContain('wrap-anywhere');
    expect(box.className).toContain('overflow-x-hidden');
    expect(box.className).toContain('min-w-0');
    expect(box.getAttribute('maxlength')).toBe('600');
  });

  it('asks the AI step first, shows its one question, then searches the clean query only', async () => {
    const { http, el, settle, typePrompt, ask } = await setup();
    typePrompt('بیین چی چرت و پرت فرستاده');
    ask();

    const first = http.expectOne('/api/noche/understand');
    expect(first.request.body).toEqual({
      text: 'بیین چی چرت و پرت فرستاده',
      domain: 'shopping',
    });
    http.expectNone('/api/noche/search/shopping');
    first.flush({ kind: 'clarify', question: 'دنبال چه کالا یا بلیطی هستی؟' });
    await settle();

    const clarify = el.querySelector('[data-testid="noche-clarify"]')!;
    expect(clarify.textContent).toContain('دنبال چه کالا یا بلیطی هستی؟');

    const answer = el.querySelector<HTMLInputElement>('#noche-answer')!;
    answer.value = 'گوشی سامسونگ ای ۵۵';
    answer.dispatchEvent(new Event('input'));
    clarify.dispatchEvent(new Event('submit'));

    const second = http.expectOne('/api/noche/understand');
    expect(second.request.body.text).toContain('بیین چی چرت و پرت فرستاده');
    expect(second.request.body.text).toContain('دنبال چه کالا یا بلیطی هستی؟');
    expect(second.request.body.text).toContain('گوشی سامسونگ ای ۵۵');
    second.flush({
      kind: 'shopping',
      summary: 'گوشی سامسونگ A55',
      shopping: {
        query: 'گوشی سامسونگ Galaxy A55',
        maxPriceToman: 20_000_000,
        sort: 'relevance',
      },
    });
    await settle();

    const search = http.expectOne('/api/noche/search/shopping');
    expect(search.request.body).toEqual({
      query: 'گوشی سامسونگ Galaxy A55',
      maxPriceToman: 20_000_000,
      sort: 'relevance',
      sources: ['digikala', 'torob'],
    });
    search.flush(shoppingResult([]));
    await settle();
    expect(el.querySelector('[data-testid="noche-clarify"]')).toBeNull();
    expect(
      el.querySelector('[data-testid="noche-understood"]')!.textContent,
    ).toContain('گوشی سامسونگ A55');
  });

  it('selects and deselects sources in a single dropdown, including selecting all (PG-056)', async () => {
    const { el, fixture, settle } = await setup([]);
    const sourceButton = el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-sources"]',
    )!;
    sourceButton.click();
    await settle();

    const check = (name: string) => {
      const row = Array.from(
        document.querySelectorAll('aio-popover-content label'),
      ).find((label) => label.textContent?.trim() === name);
      return row?.querySelector<HTMLElement>('[role="checkbox"]') ?? null;
    };
    expect(el.querySelector('[data-testid="noche-tab-divar"]')).toBeNull();
    expect(check('دیوار')).not.toBeNull();
    expect(check('علی‌بابا')).not.toBeNull();
    expect(check('طلا و ارز')).not.toBeNull();
    check('دیوار')!.click();
    check('ترب')!.click();
    fixture.detectChanges();
    expect(sourceButton.textContent).toContain('ترب، دیوار');
    check('همهٔ منابع')!.click();
    fixture.detectChanges();
    expect(sourceButton.textContent).toContain('همهٔ منابع');
    expect(check('دیجی‌کالا')?.getAttribute('aria-checked')).toBe('true');
    check('دیوار')!.click();
    fixture.detectChanges();
    expect(check('دیوار')?.getAttribute('aria-checked')).toBe('false');
    expect(check('ترب')?.getAttribute('aria-checked')).toBe('true');
    expect(check('همهٔ منابع')?.getAttribute('aria-checked')).toBe('false');

    (
      el.querySelector('[data-testid="noche-tab-travel"]') as HTMLButtonElement
    ).click();
    await settle();
    (
      el.querySelector(
        '[data-testid="noche-tab-shopping"]',
      ) as HTMLButtonElement
    ).click();
    await settle();
    const current = el.querySelector(
      '[data-testid="noche-sources"]',
    )!.textContent;
    expect(current).toContain('ترب');
    expect(current).not.toContain('دیوار');
  });

  it.each([false, true])(
    'merges source-labelled cards and isolates Divar failure (%s, PG-056)',
    async (fails) => {
      const { http, el, fixture, settle, typePrompt, ask } = await setup([
        'digikala',
        'divar',
      ]);
      typePrompt('گوشی سامسونگ');
      ask();
      http.expectOne('/api/noche/understand').flush({
        kind: 'shopping',
        summary: 'گوشی سامسونگ',
        shopping: { query: 'گوشی سامسونگ' },
      });
      await settle();
      const shops = http.expectOne('/api/noche/search/shopping');
      const divar = http.expectOne('/api/noche/search/divar');
      expect(shops.request.body.sources).toEqual(['digikala']);
      expect(divar.request.body.query).toBe('گوشی سامسونگ');
      shops.flush(
        shoppingResult([
          {
            id: '1',
            source: 'digikala',
            title: 'گوشی فروشگاه',
            priceToman: 30_000_000,
            url: 'https://digikala.com/product/dkp-1/',
            inStock: true,
          },
        ]),
      );
      await Promise.resolve();
      fixture.detectChanges();
      const grid = el.querySelector('[data-testid="noche-catalog-items"]')!;
      expect(
        grid.querySelector('[data-source="digikala"]')?.textContent,
      ).toContain('دیجی‌کالا');
      if (fails) {
        divar.flush(null, { status: 502, statusText: 'Bad Gateway' });
      } else {
        divar.flush({
          query: divar.request.body,
          cityName: 'تهران',
          items: [
            {
              id: '1',
              title: 'گوشی آگهی',
              priceText: 'توافقی',
              url: 'https://divar.ir/v/1',
            },
          ],
          lowestPriceToman: null,
          warnings: [],
          cached: false,
          fetchedAt: new Date().toISOString(),
        } satisfies NocheDivarResult);
      }
      await settle();
      expect(grid.textContent).toContain('گوشی فروشگاه');
      if (fails) {
        expect(el.textContent).toContain('دریافت نتیجه از «دیوار» ممکن نشد.');
      } else {
        expect(
          grid.querySelector('[data-source="divar"]')?.textContent,
        ).toContain('دیوار');
        expect(grid.textContent).toContain('توافقی');
      }
      http.verify();
    },
  );

  it('includes Alibaba and rates in the same results without sending a product keyword to either (PG-056)', async () => {
    const { http, el, fixture, settle } = await setup([
      'digikala',
      'alibaba',
      'prices',
    ]);
    const show = el.querySelector<HTMLButtonElement>(
      '[aria-controls="noche-details"]',
    )!;
    show.click();
    fixture.detectChanges();
    const fill = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(id)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    fill('#noche-shop-query', 'گوشی');
    fill('#noche-travel-origin', 'تهران');
    fill('#noche-travel-dest', 'مشهد');
    const form = el.querySelector('#noche-details')!;
    form.dispatchEvent(new Event('submit'));
    http.expectOne('/api/noche/search/shopping').flush(shoppingResult([]));
    const trip = http.expectOne('/api/noche/search/travel');
    expect(trip.request.body).toMatchObject({
      origin: 'تهران',
      destination: 'مشهد',
    });
    expect(trip.request.body).not.toHaveProperty('query');
    trip.flush({
      query: trip.request.body,
      originName: 'تهران',
      destinationName: 'مشهد',
      jalaliDate: '۲۰ آذر',
      items: [
        {
          id: 'trip',
          carrier: 'ماهان',
          provider: 'alibaba',
          title: 'تهران به مشهد',
          priceToman: 3_000_000,
          url: 'https://www.alibaba.ir/flights/THR-MHD',
        },
      ],
      lowestPriceToman: 3_000_000,
      warnings: [],
      cached: false,
      fetchedAt: new Date().toISOString(),
    });
    for (let turn = 0; turn < 3; turn++) {
      fixture.detectChanges();
      await Promise.resolve();
    }
    http.expectOne('/api/noche/prices').flush({
      items: [],
      source: 'tgju.org',
      sourceUrl: 'https://www.tgju.org/',
      fetchedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      warnings: [],
    } satisfies NochePricesResult);
    await settle();
    expect(
      el.querySelector('[data-testid="noche-travel-day"]')?.textContent,
    ).toContain('علی‌بابا');
    expect(
      el.querySelector('[data-testid="noche-prices-source"]')?.textContent,
    ).toContain('tgju.org');
    expect(
      el
        .querySelector('[data-testid="noche-tab-shopping"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
    http.verify();
  });

  it('keeps Divar results visible when shopping search fails (PG-056)', async () => {
    const { http, el, settle, typePrompt, ask } = await setup([
      'digikala',
      'divar',
    ]);
    typePrompt('دوچرخه');
    ask();
    http.expectOne('/api/noche/understand').flush({
      kind: 'shopping',
      summary: 'دوچرخه',
      shopping: { query: 'دوچرخه' },
    });
    await settle();
    const shops = http.expectOne('/api/noche/search/shopping');
    const divar = http.expectOne('/api/noche/search/divar');
    shops.flush(null, { status: 502, statusText: 'Bad Gateway' });
    divar.flush({
      query: divar.request.body,
      cityName: 'تهران',
      items: [
        {
          id: 'bike-1',
          title: 'دوچرخه تمیز',
          priceToman: 9_000_000,
          url: 'https://divar.ir/v/bike-1',
        },
      ],
      lowestPriceToman: 9_000_000,
      warnings: [],
      cached: false,
      fetchedAt: new Date().toISOString(),
    } satisfies NocheDivarResult);
    await settle();
    const grid = el.querySelector('[data-testid="noche-catalog-items"]');
    expect(grid?.textContent).toContain('دوچرخه تمیز');
    expect(grid?.querySelector('[data-source="divar"]')?.textContent).toContain(
      'دیوار',
    );
    expect(el.textContent).toContain('دریافت نتیجه از «دیجی‌کالا» ممکن نشد.');
    http.verify();
  });

  it('sends «فقط آگهی‌های شخصی» to Divar, shows how it was applied and turns it off in place (PG-062)', async () => {
    const { http, el, settle, typePrompt, ask } = await setup(['divar']);
    const divarAnswer = (
      body: NocheDivarResult['query'],
      personalFilter?: NocheDivarResult['personalFilter'],
    ): NocheDivarResult => ({
      query: body,
      cityName: 'تهران',
      ...(personalFilter ? { personalFilter } : {}),
      items: [
        {
          id: 'car-1',
          title: 'پژو ۲۰۶ شخصی',
          priceToman: 400_000_000,
          url: 'https://divar.ir/v/car-1',
        },
      ],
      lowestPriceToman: 400_000_000,
      warnings: [],
      cached: false,
      fetchedAt: new Date().toISOString(),
    });

    typePrompt('پژو ۲۰۶ فقط شخصی در تهران');
    ask();
    http.expectOne('/api/noche/understand').flush({
      kind: 'divar',
      summary: 'پژو ۲۰۶ در تهران',
      divar: { query: 'پژو ۲۰۶', city: 'تهران', personalOnly: true },
    });
    await settle();
    const first = http.expectOne('/api/noche/search/divar');
    expect(first.request.body.personalOnly).toBe(true);
    first.flush(
      divarAnswer(first.request.body, { status: 'applied', category: 'light' }),
    );
    await settle();
    expect(
      el.querySelector('[data-testid="noche-divar-personal-applied"]')
        ?.textContent,
    ).toContain('فیلتر خود دیوار');

    await settle();
    await settle();
    const toggle = el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-divar-personal-toggle"] [role="switch"]',
    )!;
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    await settle();
    const second = http.expectOne('/api/noche/search/divar');
    expect(second.request.body.query).toBe('پژو ۲۰۶');
    expect(second.request.body.personalOnly).toBeUndefined();
    second.flush(divarAnswer(second.request.body));
    await settle();
    expect(
      el.querySelector('[data-testid="noche-divar-personal-applied"]'),
    ).toBeNull();
    http.verify();
  });

  it('fills the travel fields from the AI step and searches Alibaba with them', async () => {
    const { http, el, settle, typePrompt, ask } = await setup();
    typePrompt('فردا با هواپیما برم مشهد از تهران دو نفریم');
    ask();
    http.expectOne('/api/noche/understand').flush({
      kind: 'travel',
      summary: 'پرواز تهران به مشهد',
      travel: {
        mode: 'flight',
        origin: 'تهران',
        destination: 'مشهد',
        date: '2026-12-11',
        passengers: 2,
      },
    });
    await settle();
    const search = http.expectOne('/api/noche/search/travel');
    expect(search.request.body).toEqual({
      mode: 'flight',
      origin: 'تهران',
      destination: 'مشهد',
      date: '2026-12-11',
      passengers: 2,
    });
    search.flush({
      query: search.request.body,
      originName: 'تهران',
      destinationName: 'مشهد',
      jalaliDate: '1405/09/20',
      items: [
        {
          id: 'ab-1',
          provider: 'alibaba',
          mode: 'flight',
          title: 'تهران به مشهد',
          carrier: 'ایران ایر',
          origin: 'THR',
          destination: 'MHD',
          departureTime: '08:30',
          priceToman: 3_200_000,
          url: 'https://www.alibaba.ir/flights/THR-MHD',
        },
      ],
      lowestPriceToman: 3_200_000,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-10T10:00:00Z',
    });
    await settle();
    // Alibaba tickets open inside the in-app iframe preview (PG-053).
    expect(el.textContent).toContain('خرید در علی‌بابا');
    const alibabaButton = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('خرید در علی‌بابا'),
    );
    expect(alibabaButton).toBeDefined();
  });

  it('searches every day of a range and shows the results grouped by day (PG-049)', async () => {
    const { http, el, settle, typePrompt, ask } = await setup();
    typePrompt(
      'میخوام از تهران برم سیرجون با هواپیما از امروز تا ۴ روز دیگه رو چک کن',
    );
    ask();
    http.expectOne('/api/noche/understand').flush({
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
    await settle();
    http.expectNone('/api/noche/search/travel');
    const search = http.expectOne('/api/noche/search/travel/range');
    expect(search.request.body).toEqual({
      mode: 'flight',
      origin: 'تهران',
      destination: 'سیرجان',
      date: '2026-12-10',
      dateTo: '2026-12-14',
      passengers: 1,
    });
    const dates = [
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
    ];
    const prices = [5_000_000, 4_500_000, 0, 4_000_000, 4_500_000];
    search.flush({
      query: search.request.body,
      originName: 'تهران',
      destinationName: 'سیرجان',
      days: dates.map((date, i) => ({
        query: { ...search.request.body, date, dateTo: undefined },
        originName: 'تهران',
        destinationName: 'سیرجان',
        jalaliDate: `1405-09-${19 + i}`,
        items: prices[i]
          ? [
              {
                id: `fl-${date}`,
                provider: 'alibaba',
                mode: 'flight',
                title: 'پرواز ماهان 10',
                carrier: 'ماهان',
                origin: 'تهران',
                destination: 'سیرجان',
                departureTime: '08:00',
                priceToman: prices[i],
                url: 'https://www.alibaba.ir/flights/THR-SYJ',
              },
            ]
          : [],
        lowestPriceToman: prices[i] || null,
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-10T10:00:00Z',
      })),
      lowestPriceToman: 4_000_000,
      cheapestDate: '2026-12-13',
      capped: false,
      warnings: [],
      fetchedAt: '2026-12-10T10:00:00Z',
    });
    await settle();

    const days = [...el.querySelectorAll('[data-testid="noche-travel-day"]')];
    expect(days).toHaveLength(5);
    // In date order, each with its own Persian day heading.
    expect(days[0].querySelector('h3')!.textContent).toContain('پنجشنبه');
    expect(days[1].querySelector('h3')!.textContent).toContain('جمعه');
    expect(days[2].textContent).toContain('در این روز بلیطی پیدا نشد');
    // Only the cheapest day is marked.
    const cheapest = el.querySelectorAll(
      '[data-testid="noche-travel-cheapest"]',
    );
    expect(cheapest).toHaveLength(1);
    expect(days[3].contains(cheapest[0])).toBe(true);
    const header = el.querySelector('[data-testid="noche-travel-range"]')!;
    expect(header.textContent).toContain('تهران ← سیرجان');
    expect(header.textContent).toContain('۵');
    expect(header.textContent).toContain('۴٬۰۰۰٬۰۰۰');
  });

  it('shows no suggestions at all for a user without search history (PG-050)', async () => {
    suggestionsReply = NO_SUGGESTIONS;
    const { el, settle } = await setup();
    await settle();
    expect(
      el.querySelectorAll('[data-testid="noche-suggestion"]'),
    ).toHaveLength(0);
    expect(el.querySelector('[data-testid="noche-clear-history"]')).toBeNull();
    const text = el.textContent ?? '';
    for (const fixed of [
      'پژو ۲۰۷',
      'قیمت دلار و سکه امروز',
      'قطار تهران به اصفهان',
    ])
      expect(text).not.toContain(fixed);
  });

  it('shows the personal suggestions, sends a tapped one to the AI step and asks again after a search (PG-050)', async () => {
    suggestionsReply = {
      suggestions: [
        {
          id: 'c1',
          domain: 'travel',
          text: 'پرواز تهران به سیرجان فردا',
          reason: 'این هفته ۳ بار گشتی',
        },
        {
          id: 'c2',
          domain: 'shopping',
          text: 'گوشی سامسونگ A55 تا ۲۰ میلیون',
          reason: 'جست‌وجوی اخیرت',
        },
      ],
      historyCount: 4,
      source: 'ai',
    };
    const { http, el, settle } = await setup();
    await settle();
    const chips = el.querySelectorAll<HTMLButtonElement>(
      '[data-testid="noche-suggestion"]',
    );
    expect([...chips].map((c) => c.textContent?.trim())).toEqual([
      'پرواز تهران به سیرجان فردا',
      'گوشی سامسونگ A55 تا ۲۰ میلیون',
    ]);
    expect(chips[0].title).toBe('این هفته ۳ بار گشتی');

    const asked = suggestionCalls.length;
    suggestionsReply = {
      ...suggestionsReply,
      suggestions: [suggestionsReply.suggestions[1]],
    };
    chips[1].click();
    const understand = http.expectOne('/api/noche/understand');
    expect(understand.request.body.text).toBe('گوشی سامسونگ A55 تا ۲۰ میلیون');
    understand.flush({
      kind: 'shopping',
      summary: 'گوشی سامسونگ A55',
      shopping: { query: 'گوشی سامسونگ A55', maxPriceToman: 20_000_000 },
    });
    await settle();
    http.expectOne('/api/noche/search/shopping').flush(shoppingResult([]));
    await settle();
    await settle();
    await settle();
    expect(suggestionCalls.length).toBeGreaterThan(asked);
    expect(
      el.querySelectorAll('[data-testid="noche-suggestion"]'),
    ).toHaveLength(1);
  });

  it('clears the search history only after a second tap and then shows no suggestions (PG-050)', async () => {
    suggestionsReply = {
      suggestions: [
        {
          id: 'c1',
          domain: 'prices',
          text: 'قیمت طلا و دلار امروز',
          reason: 'جست‌وجوی اخیرت',
        },
      ],
      historyCount: 1,
      source: 'history',
    };
    const { el, settle } = await setup();
    await settle();
    const before = suggestionCalls.filter((c) => c.startsWith('DELETE')).length;
    el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-clear-history"]',
    )!.click();
    await settle();
    expect(suggestionCalls.filter((c) => c.startsWith('DELETE'))).toHaveLength(
      before,
    );
    el.querySelector<HTMLButtonElement>(
      '[data-testid="noche-clear-history-yes"]',
    )!.click();
    await settle();
    await settle();
    expect(suggestionCalls.filter((c) => c.startsWith('DELETE'))).toHaveLength(
      before + 1,
    );
    expect(
      el.querySelectorAll('[data-testid="noche-suggestion"]'),
    ).toHaveLength(0);
    expect(el.querySelector('[data-testid="noche-clear-history"]')).toBeNull();
  });

  it('shows product images (no referrer, lazy) with a placeholder when an image fails', async () => {
    const { http, el, settle, typePrompt, ask } = await setup();
    typePrompt('گوشی سامسونگ');
    ask();
    http.expectOne('/api/noche/understand').flush({
      kind: 'shopping',
      summary: 'گوشی سامسونگ',
      shopping: { query: 'گوشی سامسونگ Galaxy A55', sort: 'relevance' },
    });
    await settle();
    http.expectOne('/api/noche/search/shopping').flush(
      shoppingResult([
        {
          id: 'dk-1',
          source: 'digikala',
          title: 'گوشی سامسونگ Galaxy A55',
          priceToman: 19_000_000,
          url: 'https://www.digikala.com/product/dkp-1/',
          imageUrl: 'https://dkstatics-public.digikala.com/1.jpg',
          inStock: true,
        },
        {
          id: 'tb-2',
          source: 'torob',
          title: 'Galaxy A55 256GB',
          priceToman: 19_500_000,
          url: 'https://torob.com/p/2/',
          inStock: true,
        },
      ]),
    );
    await settle();

    const cards = el.querySelectorAll('[data-testid="noche-product"]');
    expect(cards).toHaveLength(2);
    const img = cards[0].querySelector('img')!;
    expect(img.getAttribute('src')).toBe(
      'https://dkstatics-public.digikala.com/1.jpg',
    );
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(cards[1].querySelector('img')).toBeNull();
    // Both Digikala and Torob open in the in-app iframe preview (PG-053).
    expect(cards[0].querySelector('button')?.textContent).toContain(
      'خرید در فروشگاه',
    );
    expect(cards[1].querySelector('button')?.textContent).toContain(
      'خرید در فروشگاه',
    );

    img.dispatchEvent(new Event('error'));
    await settle();
    expect(
      el
        .querySelectorAll('[data-testid="noche-product"]')[0]
        .querySelector('img'),
    ).toBeNull();
  });

  it('opens the store page in the in-app preview only on request, and only for known stores', async () => {
    const { fixture, http, el, settle, typePrompt, ask } = await setup();
    typePrompt('گوشی');
    ask();
    http.expectOne('/api/noche/understand').flush({
      kind: 'shopping',
      summary: 'گوشی',
      shopping: { query: 'گوشی', sort: 'relevance' },
    });
    await settle();
    http.expectOne('/api/noche/search/shopping').flush(
      shoppingResult([
        {
          id: 'dk-1',
          source: 'digikala',
          title: 'گوشی',
          priceToman: 1_000_000,
          url: 'https://www.digikala.com/product/dkp-1/',
          inStock: true,
        },
      ]),
    );
    await settle();

    expect(
      document.querySelector('[data-testid="noche-preview-frame"]'),
    ).toBeNull();
    const previewButton = [
      ...el.querySelectorAll<HTMLButtonElement>(
        '[data-testid="noche-product"] button',
      ),
    ].find((b) => b.textContent?.includes('خرید در فروشگاه'))!;
    previewButton.click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    http
      .expectOne('/api/noche/preview-check')
      .flush({ host: 'digikala.com', status: 'no-block-observed' });
    await settle();

    const frame = document.querySelector<HTMLIFrameElement>(
      '[data-testid="noche-preview-frame"]',
    )!;
    expect(frame).not.toBeNull();
    expect(frame.getAttribute('src')).toBe(
      'https://www.digikala.com/product/dkp-1/',
    );
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(document.body.textContent).toContain('باز کردن در تب جدید');
  });

  it('shows one product per row on phones, closes the preview on back and keeps the search (PG-051)', async () => {
    const { fixture, http, el, settle, typePrompt, ask } = await setup();
    typePrompt('گوشی');
    ask();
    http.expectOne('/api/noche/understand').flush({
      kind: 'shopping',
      summary: 'گوشی',
      shopping: { query: 'گوشی', sort: 'relevance' },
    });
    await settle();
    http.expectOne('/api/noche/search/shopping').flush(
      shoppingResult([
        {
          id: 'dk-1',
          source: 'digikala',
          title: 'گوشی تست',
          priceToman: 1_000_000,
          url: 'https://www.digikala.com/product/dkp-1/',
          inStock: true,
        },
      ]),
    );
    await settle();

    const grid = el.querySelector(
      '[data-testid="noche-product"]',
    )!.parentElement!;
    expect(grid.classList).toContain('grid-cols-1');
    expect(grid.classList).not.toContain('grid-cols-2');

    const pushState = vi.spyOn(history, 'pushState');
    [
      ...el.querySelectorAll<HTMLButtonElement>(
        '[data-testid="noche-product"] button',
      ),
    ]
      .find((b) => b.textContent?.includes('خرید در فروشگاه'))!
      .click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    http
      .expectOne('/api/noche/preview-check')
      .flush({ host: 'digikala.com', status: 'no-block-observed' });
    await settle();
    expect(
      document.querySelector('[data-testid="noche-preview-frame"]'),
    ).not.toBeNull();
    expect(history.state?.nochePreview).toBe(true);
    expect(pushState).toHaveBeenCalledWith(
      expect.objectContaining({ nochePreview: true }),
      '',
    );
    pushState.mockRestore();

    // The phone's back gesture: only the sheet closes, the page stays.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect(
      document.querySelector('[data-testid="noche-preview-frame"]'),
    ).toBeNull();

    // Leaving the tab and coming back (component destroyed and created again) keeps the results.
    fixture.destroy();
    const again = TestBed.createComponent(NochePage);
    again.detectChanges();
    http.expectOne('/api/noche/watches').flush([]);
    await again.whenStable();
    again.detectChanges();
    const back = again.nativeElement as HTMLElement;
    expect(back.textContent).toContain('گوشی تست');
    expect(
      back.querySelector<HTMLTextAreaElement>('#noche-prompt')!.value,
    ).toBe('گوشی');
    http.expectNone('/api/noche/search/shopping');
  });

  it('starts from a clean page for another signed-in user (PG-051)', async () => {
    const { NocheSession } = await import('./noche-session');
    const session = TestBed.inject(NocheSession);
    const first = session.for('user-a');
    first.shopQuery.set('گوشی');
    expect(session.for('user-a').shopQuery()).toBe('گوشی');
    expect(session.for('user-b').shopQuery()).toBe('');
    expect(session.for('user-a').shopQuery()).toBe('');
  });

  it('allows preview for all allowlisted https Noocheh hosts and rejects unsafe URLs (PG-053)', () => {
    expect(previewableUrl('https://www.digikala.com/product/dkp-1/')).toBe(
      'https://www.digikala.com/product/dkp-1/',
    );
    expect(previewableUrl('https://torob.com/p/1/')).toBe(
      'https://torob.com/p/1/',
    );
    expect(previewableUrl('https://www.alibaba.ir/flights/THR-MHD')).toBe(
      'https://www.alibaba.ir/flights/THR-MHD',
    );
    expect(previewableUrl('https://divar.ir/v/AAA1')).toBe(
      'https://divar.ir/v/AAA1',
    );
    expect(previewableUrl('https://www.tgju.org/')).toBe(
      'https://www.tgju.org/',
    );
    expect(previewableUrl('https://priceto.day/')).toBe('https://priceto.day/');
    expect(previewableUrl('http://www.digikala.com/')).toBeNull();
    expect(previewableUrl('https://evil-digikala.com/')).toBeNull();
    expect(previewableUrl('https://digikala.com.evil.io/')).toBeNull();
    expect(previewableUrl('javascript:alert(1)')).toBeNull();
    expect(previewableUrl(undefined)).toBeNull();
  });
});

describe('NochePage Divar and gold/dollar prices (PG-047)', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function setup(watches: NocheWatchDto[] = []) {
    TestBed.configureTestingModule({
      imports: [NochePage],
      providers: [
        provideHttpClient(withInterceptors([suggestionsStub])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AssistantStore, useValue: { ask: vi.fn() } },
      ],
    });
    TestBed.inject(NocheSession).for(null).shopSources.set(['divar']);
    const fixture = TestBed.createComponent(NochePage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/noche/watches').flush(watches);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    /** Runs effects without waiting for open requests (whenStable would). */
    const pump = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      TestBed.tick();
    };
    const askText = (text: string) => {
      const box = el.querySelector('#noche-prompt') as HTMLTextAreaElement;
      box.value = text;
      box.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      (
        el.querySelector('[data-testid="noche-ask"]') as HTMLButtonElement
      ).click();
    };
    return { fixture, http, el, settle, pump, askText };
  }

  const divarResult: NocheDivarResult = {
    query: { query: 'پژو ۲۰۷', city: 'سیرجان', maxPriceToman: 700_000_000 },
    cityName: 'سیرجان',
    items: [
      {
        id: 'AAA1',
        title: 'پژو ۲۰۷ دنده‌ای مدل ۱۴۰۰',
        priceToman: 650_000_000,
        detail: '۸۰,۰۰۰ کیلومتر',
        placeText: 'لحظاتی پیش در سیرجان',
        imageUrl: 'https://s100.divarcdn.com/static/photo/AAA1.webp',
        url: 'https://divar.ir/v/AAA1',
      },
      {
        id: 'BBB2',
        title: 'پژو ۲۰۷ اتوماتیک',
        priceText: 'توافقی',
        url: 'https://divar.ir/v/BBB2',
      },
    ],
    lowestPriceToman: 650_000_000,
    cached: false,
    warnings: [],
    fetchedAt: new Date().toISOString(),
  };

  const pricesResult = (over: Partial<NochePricesResult> = {}) =>
    ({
      items: [
        {
          id: 'usd',
          label: 'دلار آزاد',
          value: 291_000,
          unit: 'toman',
          change: 1_500,
          changePercent: 0.52,
          direction: 'up',
          updatedAt: '2026-12-10T11:00:00.000Z',
        },
        {
          id: 'coin_emami',
          label: 'سکه امامی',
          value: 263_320_000,
          unit: 'toman',
          change: -100_000,
          changePercent: -0.04,
          direction: 'down',
        },
        {
          id: 'gold_ounce',
          label: 'انس جهانی طلا',
          value: 3686.5,
          unit: 'usd',
          change: 0,
          changePercent: 0,
          direction: 'flat',
        },
      ],
      source: 'tgju.org',
      sourceUrl: 'https://www.tgju.org/',
      fetchedAt: '2026-12-10T11:05:00.000Z',
      cached: false,
      stale: false,
      warnings: [],
      ...over,
    }) satisfies NochePricesResult;

  it('turns a plain Divar request into a Divar search and shows ads with source links, no phone', async () => {
    const { http, el, settle, askText } = await setup();
    askText('پژو ۲۰۷ در سیرجان تا ۷۰۰ میلیون');
    http.expectOne('/api/noche/understand').flush({
      kind: 'divar',
      summary: 'پژو ۲۰۷ در سیرجان تا ۷۰۰ میلیون',
      divar: { query: 'پژو ۲۰۷', city: 'سیرجان', maxPriceToman: 700_000_000 },
    });
    await settle();

    const search = http.expectOne('/api/noche/search/divar');
    expect(search.request.method).toBe('POST');
    expect(search.request.body).toEqual({
      query: 'پژو ۲۰۷',
      city: 'سیرجان',
      maxPriceToman: 700_000_000,
    });
    http.expectNone('/api/noche/search/shopping');
    search.flush(divarResult);
    await settle();

    expect(
      el
        .querySelector('[data-testid="noche-tab-shopping"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
    const cards = el.querySelectorAll('[data-testid="noche-divar-item"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('۶۵۰٬۰۰۰٬۰۰۰ تومان');
    expect(cards[0].textContent).toContain('۸۰,۰۰۰ کیلومتر');
    expect(cards[1].textContent).toContain('توافقی');
    const openBtn = cards[0].querySelector('button') as HTMLButtonElement;
    expect(openBtn.textContent).toContain('دیدن آگهی در دیوار');
    const img = cards[0].querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(el.textContent).not.toMatch(/۰۹\d{9}|شماره تماس:/);
  });

  it('pins a Divar search with alerts off and labels the card as Divar', async () => {
    const { http, el, settle, pump, askText } = await setup();
    askText('پژو ۲۰۷ سیرجان');
    http.expectOne('/api/noche/understand').flush({
      kind: 'divar',
      summary: 'پژو ۲۰۷ در سیرجان',
      divar: { query: 'پژو ۲۰۷', city: 'سیرجان' },
    });
    await settle();
    http.expectOne('/api/noche/search/divar').flush(divarResult);
    await settle();

    const pinBtn = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('پین دیوار در رصدهای من'),
    ) as HTMLButtonElement;
    pinBtn.click();
    const pin = http.expectOne(
      (r) => r.url === '/api/noche/watches' && r.method === 'POST',
    );
    expect(pin.request.body).toEqual({
      domain: 'divar',
      divar: divarResult.query,
      notifyOnChange: false,
    });
    const watch: NocheWatchDto = {
      id: '22222222-2222-2222-2222-222222222222',
      domain: 'divar',
      title: 'دیوار: پژو ۲۰۷ در سیرجان',
      query: divarResult.query,
      notifyOnChange: false,
      targetPriceToman: null,
      refreshIntervalHours: 4,
      refreshIntervalMinutes: 240,
      paused: false,
      lowestPriceToman: null,
      previousLowestPriceToman: null,
      resultCount: 1,
      topItems: [
        {
          title: 'پژو ۲۰۷ اتوماتیک',
          priceToman: 0,
          source: 'دیوار',
          url: 'https://divar.ir/v/BBB2',
          meta: 'توافقی',
        },
      ],
      lastStatus: 'ok',
      lastError: null,
      lastCheckedAt: new Date().toISOString(),
      lastNotifiedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    pin.flush(watch);
    await pump();
    http.expectOne('/api/noche/watches').flush([watch]);
    await settle();

    const text = el.textContent ?? '';
    expect(text).toContain('دیوار: پژو ۲۰۷ در سیرجان');
    expect(text).toContain('قیمت عددی مشخص نیست');
    expect(text).toContain('توافقی');
    expect(text).not.toMatch(/(^|\s)۰ تومان/);
  });

  it('shows gold and dollar rates with change, source and time, and no advice', async () => {
    const { http, el, settle, pump, askText } = await setup();
    askText('قیمت دلار و سکه امروز');
    http.expectOne('/api/noche/understand').flush({
      kind: 'prices',
      summary: 'قیمت دلار و سکه',
      ids: ['coin_emami', 'usd'],
    });
    await pump();
    http.expectOne('/api/noche/prices').flush(pricesResult());
    await settle();

    const cards = [...el.querySelectorAll('[data-testid="noche-price"]')];
    expect(
      cards.map((c) => c.querySelector('h3')?.textContent?.trim()),
    ).toEqual(['دلار آزاد', 'سکه امامی', 'انس جهانی طلا']);
    expect(cards[0].textContent).toContain('۲۹۱٬۰۰۰ تومان');
    expect(cards[0].textContent).toContain('+۰٫۵۲٪');
    expect(cards[1].textContent).toContain('−۰٫۰۴٪');
    expect(cards[2].textContent).toContain('۳٬۶۸۶٫۵ دلار');
    expect(cards[0].className).toContain('ring-primary');
    expect(cards[2].className).not.toContain('ring-primary');
    const source = el.querySelector('[data-testid="noche-prices-source"]');
    expect(source?.textContent).toContain('tgju.org');
    expect(source?.textContent).toContain('زمان دریافت');
    expect(el.querySelector('[data-testid="noche-prices-stale"]')).toBeNull();
    expect(el.textContent).not.toMatch(
      /بخر|بفروش|سرمایه‌گذاری کن|توصیه می‌کنم/,
    );
  });

  it('labels old numbers as the last received ones and shows the source warning', async () => {
    const { http, el, settle, pump } = await setup();
    (
      el.querySelector('[data-testid="noche-tab-prices"]') as HTMLButtonElement
    ).click();
    await pump();
    http.expectOne('/api/noche/prices').flush(
      pricesResult({
        stale: true,
        warnings: [
          'منبع قیمت‌ها فعلاً جواب نمی‌دهد؛ آخرین قیمت‌های دریافت‌شده با زمانشان نمایش داده شده است.',
        ],
      }),
    );
    await settle();
    expect(
      el.querySelector('[data-testid="noche-prices-stale"]')?.textContent,
    ).toContain('آخرین قیمت دریافت‌شده');
    expect(el.textContent).toContain('منبع قیمت‌ها فعلاً جواب نمی‌دهد');
  });

  it('hides ticket wording next to the notify switch for non-travel watches and saves minute intervals >= 5 (PG-054)', async () => {
    const now = new Date().toISOString();
    const watches: NocheWatchDto[] = [
      {
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        domain: 'shopping',
        title: 'گوشی سامسونگ',
        query: { query: 'گوشی سامسونگ', sort: 'cheapest' },
        notifyOnChange: false,
        targetPriceToman: null,
        refreshIntervalHours: 4,
        refreshIntervalMinutes: 240,
        paused: false,
        lowestPriceToman: 20_000_000,
        previousLowestPriceToman: null,
        resultCount: 2,
        topItems: [],
        lastStatus: 'ok',
        lastError: null,
        lastCheckedAt: now,
        lastNotifiedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        domain: 'divar',
        title: 'دیوار: دوچرخه در تهران',
        query: { query: 'دوچرخه', city: 'تهران' },
        notifyOnChange: false,
        targetPriceToman: null,
        refreshIntervalHours: 1,
        refreshIntervalMinutes: 15,
        paused: false,
        lowestPriceToman: 5_000_000,
        previousLowestPriceToman: null,
        resultCount: 1,
        topItems: [],
        lastStatus: 'ok',
        lastError: null,
        lastCheckedAt: now,
        lastNotifiedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        domain: 'travel',
        title: 'پرواز تهران به مشهد',
        query: {
          mode: 'flight',
          origin: 'تهران',
          destination: 'مشهد',
          date: '2026-12-15',
        },
        notifyOnChange: false,
        targetPriceToman: null,
        refreshIntervalHours: 1,
        refreshIntervalMinutes: 5,
        paused: false,
        lowestPriceToman: 3_500_000,
        previousLowestPriceToman: null,
        resultCount: 3,
        topItems: [],
        lastStatus: 'ok',
        lastError: null,
        lastCheckedAt: now,
        lastNotifiedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const { http, el, fixture, settle, pump } = await setup(watches);
    await settle();

    const comp = fixture.componentInstance as unknown as {
      setIntervalDraft: (id: string, val: string) => void;
      saveRefreshInterval: (w: NocheWatchDto) => Promise<void>;
    };

    const cards = [...el.querySelectorAll('article[aioCard]')];
    expect(cards).toHaveLength(3);

    // Shopping card: no mention of بلیط next to switch
    expect(cards[0].textContent).toContain(
      'خبرم کن (هشدار افت قیمت یا موجود شدن)',
    );
    expect(cards[0].textContent).not.toContain('باز شدن بلیط');
    expect(cards[0].textContent).toContain('هر ۴ ساعت');

    // Divar card: no mention of بلیط next to switch
    expect(cards[1].textContent).toContain(
      'خبرم کن (هشدار افت قیمت یا آگهی تازه)',
    );
    expect(cards[1].textContent).not.toContain('باز شدن بلیط');
    expect(cards[1].textContent).toContain('هر ۱۵ دقیقه');

    // Travel card: keeps ticket opening copy
    expect(cards[2].textContent).toContain(
      'خبرم کن (هشدار افت قیمت یا باز شدن بلیط)',
    );
    expect(cards[2].textContent).toContain('هر ۵ دقیقه');

    // Rejects interval < 5 without sending a PATCH request
    comp.setIntervalDraft(watches[0].id, '3');
    await comp.saveRefreshInterval(watches[0]);
    http.expectNone(`/api/noche/watches/${watches[0].id}`);

    // Saves valid 5-minute interval via PATCH
    comp.setIntervalDraft(watches[0].id, '5');
    const savePromise = comp.saveRefreshInterval(watches[0]);
    const patch = http.expectOne(`/api/noche/watches/${watches[0].id}`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ refreshIntervalMinutes: 5 });
    patch.flush({ ...watches[0], refreshIntervalMinutes: 5 });
    await savePromise;
    fixture.detectChanges();
    await pump();
    http
      .expectOne('/api/noche/watches')
      .flush([
        { ...watches[0], refreshIntervalMinutes: 5 },
        watches[1],
        watches[2],
      ]);
    await settle();
    expect(el.querySelectorAll('article[aioCard]')[0].textContent).toContain(
      'هر ۵ دقیقه',
    );
  });
});

describe('NochePage iframe preview for all sources and GlitchTip reporting (PG-053)', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function setup(
    role: 'ADMIN' | 'CUSTOMER' = 'ADMIN',
    sources: NocheSearchSource[] = ['torob'],
  ) {
    const reported: Error[] = [];
    const errorHandler: ErrorHandler = {
      handleError(err: unknown) {
        if (err instanceof Error) reported.push(err);
      },
    };
    TestBed.configureTestingModule({
      imports: [NochePage],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([suggestionsStub])),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AuthStore, useValue: { user: () => ({ role }) } },
        { provide: AssistantStore, useValue: { ask: vi.fn() } },
        { provide: ErrorHandler, useValue: errorHandler },
      ],
    });
    TestBed.inject(NocheSession).for(null).shopSources.set(sources);
    const fixture = TestBed.createComponent(NochePage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/noche/watches').flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const pump = async () => {
      fixture.detectChanges();
      await Promise.resolve();
      fixture.detectChanges();
    };
    const askText = (value: string) => {
      const box = el.querySelector<HTMLTextAreaElement>('#noche-prompt')!;
      box.value = value;
      box.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      (
        el.querySelector('[data-testid="noche-ask"]') as HTMLButtonElement
      ).click();
    };
    return { fixture, http, el, reported, settle, pump, askText };
  }

  it.each([
    ['ADMIN', 'blocked', 'x-frame-options'],
    ['ADMIN', 'unknown', 'known-frame-block'],
    ['CUSTOMER', 'blocked', 'x-frame-options'],
  ] as const)(
    'shows a direct Divar link for %s with probe status %s',
    async (role, probeStatus, failure) => {
      const { fixture, http, el, reported, settle, askText } = await setup(
        role,
        ['divar'],
      );
      askText('پژو ۲۰۷ سیرجان');
      http.expectOne('/api/noche/understand').flush({
        kind: 'divar',
        summary: 'پژو ۲۰۷',
        divar: { query: 'پژو ۲۰۷', city: 'سیرجان' },
      });
      await settle();
      http.expectOne('/api/noche/search/divar').flush({
        query: { query: 'پژو ۲۰۷', city: 'سیرجان' },
        cityName: 'سیرجان',
        lowestPriceToman: 650_000_000,
        items: [
          {
            id: 'AAA1',
            title: 'پژو ۲۰۷ سالم',
            priceToman: 650_000_000,
            url: 'https://divar.ir/v/AAA1',
          },
        ],
        cached: false,
        warnings: [],
        fetchedAt: '2026-12-11T10:00:00Z',
      } satisfies NocheDivarResult);
      await settle();

      const btn = el.querySelector(
        '[data-testid="noche-divar-item"] button',
      ) as HTMLButtonElement;
      btn.click();
      await settle();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();

      const frameSelector = '[data-testid="noche-preview-frame"]';
      expect(document.querySelector(frameSelector)).toBeNull();
      if (probeStatus) {
        const probe = http.expectOne('/api/noche/preview-check');
        expect(probe.request.body).toEqual({ url: 'https://divar.ir/v/AAA1' });
        probe.flush({
          host: 'divar.ir',
          status: probeStatus,
          reason: probeStatus === 'blocked' ? 'x-frame-options' : 'http-status',
        });
      } else {
        http.expectNone('/api/noche/preview-check');
      }
      await settle();

      expect(document.querySelector(frameSelector)).toBeNull();
      const link = document.querySelector<HTMLAnchorElement>(
        'a[href="https://divar.ir/v/AAA1"]',
      );
      expect(link?.target).toBe('_blank');
      expect(
        document.querySelector('[data-testid="noche-preview-blocked"]'),
      ).not.toBeNull();
      expect(reported).toHaveLength(1);
      expect(reported[0].name).toBe('NocheIframeError');
      expect(reported[0].message).toBe(`divar.ir (${failure})`);
    },
  );

  it('opens Torob and the price source and reports frame errors, inconclusive probes and manual failures', async () => {
    const { fixture, http, el, reported, settle, pump, askText } =
      await setup();
    // 1) Torob item -> iframe error event
    askText('گوشی');
    http.expectOne('/api/noche/understand').flush({
      kind: 'shopping',
      summary: 'گوشی',
      shopping: { query: 'گوشی', sort: 'relevance' },
    });
    await settle();
    http.expectOne('/api/noche/search/shopping').flush({
      query: { query: 'گوشی', sort: 'relevance' },
      items: [
        {
          id: 'tr-1',
          source: 'torob',
          title: 'گوشی ترب',
          priceToman: 9_000_000,
          url: 'https://torob.com/p/1/',
          inStock: true,
        },
      ],
      lowestPriceToman: 9_000_000,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-11T10:00:00Z',
    } satisfies NocheShoppingResult);
    await settle();

    (
      el.querySelector(
        '[data-testid="noche-product"] button',
      ) as HTMLButtonElement
    ).click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    http
      .expectOne('/api/noche/preview-check')
      .flush({ host: 'torob.com', status: 'no-block-observed' });
    await settle();

    const frame = document.querySelector<HTMLIFrameElement>(
      '[data-testid="noche-preview-frame"]',
    )!;
    expect(frame.getAttribute('src')).toBe('https://torob.com/p/1/');
    frame.dispatchEvent(new Event('error'));
    await settle();
    expect(
      document.querySelector('[data-testid="noche-preview-frame"]'),
    ).toBeNull();
    expect(reported.map((e) => `${e.name}: ${e.message}`)).toContain(
      'NocheIframeError: torob.com (frame-error)',
    );

    // Close preview before opening prices source.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();

    // 2) Prices source -> opens in iframe and user clicks "صفحه باز نشد"
    (
      el.querySelector('[data-testid="noche-tab-prices"]') as HTMLButtonElement
    ).click();
    await pump();
    http.expectOne('/api/noche/prices').flush({
      items: [],
      source: 'tgju.org',
      sourceUrl: 'https://www.tgju.org/',
      fetchedAt: '2026-12-11T10:00:00Z',
      cached: false,
      stale: false,
      warnings: [],
    } satisfies NochePricesResult);
    await settle();

    (
      el.querySelector(
        '[data-testid="noche-prices-source"] button',
      ) as HTMLButtonElement
    ).click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    http
      .expectOne('/api/noche/preview-check')
      .flush({ host: 'tgju.org', status: 'unknown', reason: 'http-status' });
    await settle();

    const priceFrame = document.querySelector<HTMLIFrameElement>(
      '[data-testid="noche-preview-frame"]',
    )!;
    expect(priceFrame.getAttribute('src')).toBe('https://www.tgju.org/');
    // An opaque document can dispatch load for a browser error page as well.
    Object.defineProperty(priceFrame, 'contentDocument', { value: null });
    priceFrame.dispatchEvent(new Event('load'));
    await settle();
    expect(
      document.querySelector('[data-testid="noche-preview-unverified"]'),
    ).not.toBeNull();
    expect(reported.map((e) => `${e.name}: ${e.message}`)).toContain(
      'NocheIframeProbeError: tgju.org (http-status)',
    );
    expect(
      reported.filter(
        (e) =>
          e.message.startsWith('tgju.org') && e.name === 'NocheIframeError',
      ),
    ).toHaveLength(0);
    (
      document.querySelector(
        '[data-testid="noche-preview-report"]',
      ) as HTMLButtonElement
    ).click();
    await settle();
    expect(reported.map((e) => `${e.name}: ${e.message}`)).toContain(
      'NocheIframeError: tgju.org (user-reported)',
    );
  });

  it('reports iframe load timeout to GlitchTip when load never fires', async () => {
    const { fixture, http, el, reported, askText } = await setup();
    vi.useFakeTimers();
    askText('پرواز تهران مشهد');
    http.expectOne('/api/noche/understand').flush({
      kind: 'travel',
      summary: 'تهران به مشهد',
      travel: {
        mode: 'flight',
        origin: 'تهران',
        destination: 'مشهد',
        date: '2026-12-12',
        passengers: 1,
      },
    });
    await vi.runOnlyPendingTimersAsync();
    fixture.detectChanges();
    http.expectOne('/api/noche/search/travel').flush({
      query: {
        mode: 'flight',
        origin: 'تهران',
        destination: 'مشهد',
        date: '2026-12-12',
        passengers: 1,
      },
      items: [
        {
          id: 'al-1',
          provider: 'alibaba',
          mode: 'flight',
          title: 'تهران به مشهد',
          carrier: 'ماهان',
          origin: 'THR',
          destination: 'MHD',
          priceToman: 3_500_000,
          url: 'https://www.alibaba.ir/flights/THR-MHD',
        },
      ],
      lowestPriceToman: 3_500_000,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-11T10:00:00Z',
    });
    await vi.runOnlyPendingTimersAsync();
    fixture.detectChanges();

    const btn = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('خرید در علی‌بابا'),
    )!;
    btn.click();
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    http
      .expectOne('/api/noche/preview-check')
      .flush({ host: 'alibaba.ir', status: 'no-block-observed' });

    await vi.advanceTimersByTimeAsync(NOCHE_PREVIEW_TIMEOUT_MS + 50);
    fixture.detectChanges();
    expect(reported.map((e) => `${e.name}: ${e.message}`)).toContain(
      'NocheIframeError: alibaba.ir (timeout)',
    );
  });
});
