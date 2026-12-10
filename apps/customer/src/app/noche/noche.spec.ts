import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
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
  type NocheShoppingResult,
  type NocheWatchDto,
} from '@all-in-one/shared/schemas';
import {
  API_BASE_URL,
  AssistantStore,
  AuthStore,
} from '@all-in-one/web/shared';
import { nocheGuard } from './noche.guard';
import { NochePage } from './noche';
import { previewableUrl } from './noche-preview';

describe('nocheGuard', () => {
  afterEach(() => TestBed.resetTestingModule());

  function runGuard(user: { role: 'ADMIN' | 'CUSTOMER' } | null) {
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

  it('redirects CUSTOMER users to home', async () => {
    const { res, router } = await runGuard({ role: 'CUSTOMER' });
    expect(res).toBeInstanceOf(UrlTree);
    expect(router.serializeUrl(res as UrlTree)).toBe('/');
    expect(canAccessNocheRole('CUSTOMER')).toBe(false);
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
        provideHttpClient(),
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
  afterEach(() => TestBed.resetTestingModule());

  function setup() {
    TestBed.configureTestingModule({
      imports: [NochePage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        { provide: AssistantStore, useValue: { ask: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(NochePage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/noche/watches').flush([]);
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

  it('paints its own section colour and ambient light (applet-noche, PG-048)', () => {
    const { el } = setup();
    const root = el.querySelector<HTMLElement>('[data-testid="noche-root"]')!;
    expect(root.classList).toContain('applet-noche');
    expect(root.classList).toContain('lx-stage');
  });

  it('renders the prompt as a wrapping, auto-growing textarea (no horizontal overflow)', () => {
    const { el } = setup();
    const box = el.querySelector<HTMLTextAreaElement>('#noche-prompt')!;
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.getAttribute('wrap')).toBe('soft');
    expect(box.className).toContain('wrap-anywhere');
    expect(box.className).toContain('overflow-x-hidden');
    expect(box.className).toContain('min-w-0');
    expect(box.getAttribute('maxlength')).toBe('600');
  });

  it('asks the AI step first, shows its one question, then searches the clean query only', async () => {
    const { http, el, settle, typePrompt, ask } = setup();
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
    });
    search.flush(shoppingResult([]));
    await settle();
    expect(el.querySelector('[data-testid="noche-clarify"]')).toBeNull();
    expect(
      el.querySelector('[data-testid="noche-understood"]')!.textContent,
    ).toContain('گوشی سامسونگ A55');
  });

  it('fills the travel fields from the AI step and searches Alibaba with them', async () => {
    const { http, el, settle, typePrompt, ask } = setup();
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
    // Alibaba refuses to load inside a frame: tickets get no in-app preview, only the store link.
    expect(el.textContent).toContain('خرید در علی‌بابا');
    expect(
      [...el.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'پیش‌نمایش',
      ),
    ).toBe(false);
  });

  it('shows product images (no referrer, lazy) with a placeholder when an image fails', async () => {
    const { http, el, settle, typePrompt, ask } = setup();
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
    // Only Digikala pages are known to render in the preview frame.
    expect(cards[0].textContent).toContain('پیش‌نمایش');
    expect(cards[1].textContent).not.toContain('پیش‌نمایش');

    img.dispatchEvent(new Event('error'));
    await settle();
    expect(
      el
        .querySelectorAll('[data-testid="noche-product"]')[0]
        .querySelector('img'),
    ).toBeNull();
  });

  it('opens the store page in the in-app preview only on request, and only for known stores', async () => {
    const { fixture, http, el, settle, typePrompt, ask } = setup();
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
    ].find((b) => b.textContent?.includes('پیش‌نمایش'))!;
    previewButton.click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();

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

  it('allows preview only for https Digikala pages (Alibaba and Torob open in a new tab)', () => {
    expect(previewableUrl('https://www.digikala.com/product/dkp-1/')).toBe(
      'https://www.digikala.com/product/dkp-1/',
    );
    expect(previewableUrl('https://torob.com/p/1/')).toBeNull();
    expect(previewableUrl('https://www.alibaba.ir/flights/THR-MHD')).toBeNull();
    expect(previewableUrl('http://www.digikala.com/')).toBeNull();
    expect(previewableUrl('https://evil-digikala.com/')).toBeNull();
    expect(previewableUrl('https://digikala.com.evil.io/')).toBeNull();
    expect(previewableUrl('javascript:alert(1)')).toBeNull();
    expect(previewableUrl(undefined)).toBeNull();
  });
});
