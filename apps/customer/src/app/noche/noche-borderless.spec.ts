import {
  type HttpInterceptorFn,
  HttpResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import type {
  NocheBorderlessResponse,
  NocheStaysResult,
  NocheSuggestionsResult,
  NocheWeatherResult,
} from '@all-in-one/shared/schemas';
import { aioToast } from '@all-in-one/ui';
import {
  API_BASE_URL,
  AssistantStore,
  AuthStore,
} from '@all-in-one/web/shared';
import { NocheBorderlessPage } from './noche-borderless-page';
import { NochePage } from './noche';
import { previewableUrl } from './noche-preview';
import { NocheSession } from './noche-session';

const EMPTY_SUGGESTIONS: NocheSuggestionsResult = {
  suggestions: [],
  historyCount: 0,
  source: 'none',
};

const suggestionsStub: HttpInterceptorFn = (req, next) => {
  if (req.url.endsWith('/billing/access')) {
    return of(new HttpResponse({ status: 200, body: { tier: 'staff' } }));
  }
  if (req.url.endsWith('/noche/suggestions')) {
    return of(new HttpResponse({ status: 200, body: EMPTY_SUGGESTIONS }));
  }
  return next(req);
};

describe('NochePage — «بدون مرز» & Iranian Stays/Weather (PG-063)', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NochePage, NocheBorderlessPage],
      providers: [
        provideHttpClient(withInterceptors([suggestionsStub])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: 'http://api.test' },
        { provide: AssistantStore, useValue: { ask: vi.fn() } },
        {
          provide: AuthStore,
          useValue: { user: () => ({ id: 'admin-pg063', role: 'ADMIN' }) },
        },
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    TestBed.inject(NocheSession).for('reset-pg063');
    httpMock.verify();
    TestBed.resetTestingModule();
  });

  async function mount() {
    const fixture = TestBed.createComponent(NochePage);
    fixture.detectChanges();
    httpMock.expectOne('http://api.test/noche/watches').flush([]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  async function mountPage() {
    const fixture = TestBed.createComponent(NocheBorderlessPage);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('keeps the borderless tab as a launcher and moves the first prompt to its page', async () => {
    const fixture = await mount();
    const el = fixture.nativeElement as HTMLElement;
    const borderlessTab = el.querySelector(
      '[data-testid="noche-tab-borderless"]',
    ) as HTMLButtonElement;
    const staysTab = el.querySelector(
      '[data-testid="noche-tab-stays"]',
    ) as HTMLButtonElement;
    expect(borderlessTab.textContent).toContain('نوچه من');
    expect(staysTab.textContent).toContain('اقامتگاه');

    borderlessTab.click();
    fixture.detectChanges();
    expect(
      el.querySelector('[data-testid="noche-borderless-launcher"]'),
    ).toBeTruthy();
    expect(el.querySelector('[data-testid="noche-borderless"]')).toBeNull();

    const draft = el.querySelector(
      '[data-testid="noche-borderless-launcher-input"]',
    ) as HTMLTextAreaElement;
    draft.value = 'مقصد رو خودت پیشنهاد بده میخوام با ماشین برم';
    draft.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    (
      el.querySelector(
        '[data-testid="noche-borderless-launcher-submit"]',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(['/noche/borderless']);
    expect(
      TestBed.inject(NocheSession).for('admin-pg063').pendingBorderlessPrompt(),
    ).toContain('با ماشین');
    httpMock.expectNone('http://api.test/noche/borderless');
  });

  it('runs an autonomous Borderless query on the dedicated page', async () => {
    const fixture = await mountPage();
    const el = fixture.nativeElement as HTMLElement;
    expect(
      el.querySelector('[data-testid="noche-borderless-back"]')?.textContent,
    ).toContain('بازگشت به نوچه');

    const textarea = el.querySelector(
      '[data-testid="noche-borderless-input"]',
    ) as HTMLTextAreaElement;
    textarea.value =
      'آخر هفته می‌خوام برم مسافرت پروازها و چند تا جا و آب‌وهوا رو بگو';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const submit = el.querySelector(
      '[data-testid="noche-borderless-submit"]',
    ) as HTMLButtonElement;
    submit.click();
    fixture.detectChanges();

    const req = httpMock.expectOne('http://api.test/noche/borderless');
    expect(req.request.method).toBe('POST');
    expect(req.request.body.prompt).toContain('آخر هفته');

    const mockReply: NocheBorderlessResponse = {
      answer: 'کیش برای آخر هفته آفتابی است و پرواز و ویلا موجود است.',
      calls: [
        {
          id: '0-0',
          tool: 'search_travel',
          source: 'travel',
          label: 'پرواز تهران ← کیش (علی‌بابا)',
          status: 'ok',
          itemCount: 3,
        },
        {
          id: '0-1',
          tool: 'search_stays',
          source: 'stays',
          label: 'اقامتگاه کیش (جاباما و جاجیگا)',
          status: 'ok',
          itemCount: 2,
        },
        {
          id: '0-2',
          tool: 'search_weather',
          source: 'weather',
          label: 'آب‌وهوای کیش',
          status: 'ok',
          itemCount: 2,
        },
      ],
      weather: [
        {
          query: { city: 'کیش' },
          cityName: 'کیش',
          days: [
            {
              date: '2026-12-17',
              jalaliDate: 'پنجشنبه ۲۶ آذر',
              tempMinC: 18,
              tempMaxC: 25,
              conditionFa: 'آفتابی و صاف',
              conditionKind: 'sunny',
              precipitationProbPercent: 0,
            },
          ],
          cached: false,
          warnings: [],
          fetchedAt: '2026-12-12T10:00:00Z',
        },
      ],
      travel: [
        {
          query: {
            mode: 'flight',
            origin: 'تهران',
            destination: 'کیش',
            date: '2026-12-17',
          },
          originName: 'تهران',
          destinationName: 'کیش',
          jalaliDate: '1405-09-26',
          items: [
            {
              id: 'fl-1',
              provider: 'alibaba',
              mode: 'flight',
              title: 'پرواز ماهان',
              carrier: 'ماهان',
              origin: 'تهران',
              destination: 'کیش',
              departureTime: '08:30',
              priceToman: 3_200_000,
              seatsLeft: 4,
              url: 'https://www.alibaba.ir/flights/THR-KIH',
            },
          ],
          lowestPriceToman: 3_200_000,
          cached: false,
          warnings: [],
          fetchedAt: '2026-12-12T10:00:00Z',
        },
      ],
      stays: [
        {
          query: { city: 'کیش' },
          cityName: 'کیش',
          items: [
            {
              id: 'jb-1',
              source: 'jabama',
              title: 'ویلای ساحلی صدف',
              city: 'کیش',
              pricePerNightToman: 2_500_000,
              dateSpecificPrice: true,
              rating: 4.8,
              url: 'https://www.jabama.com/stay/villa-100',
            },
            {
              id: 'jj-2',
              source: 'jajiga',
              title: 'سوئیت میرمهنا کیش',
              city: 'کیش',
              pricePerNightToman: 2_200_000,
              dateSpecificPrice: false,
              url: 'https://www.jajiga.com/room/200',
            },
          ],
          lowestPriceToman: 2_200_000,
          cached: false,
          warnings: [],
          fetchedAt: '2026-12-12T10:00:00Z',
        },
      ],
      shopping: [],
      divar: [],
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00Z',
    };

    req.flush(mockReply);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      el.querySelectorAll('[data-testid="noche-borderless-call"]').length,
    ).toBe(3);
    expect(
      el.querySelector('[data-testid="noche-borderless-answer"]')?.textContent,
    ).toContain('کیش برای آخر هفته');
    expect(
      el.querySelector('[data-testid="noche-borderless-weather"]')?.textContent,
    ).toContain('آفتابی و صاف');
    expect(
      el.querySelector('[data-testid="noche-borderless-travel"]')?.textContent,
    ).toContain('ماهان');
    expect(
      el.querySelector('[data-testid="noche-borderless-stays"]')?.textContent,
    ).toContain('ویلای ساحلی صدف');
    expect(
      el.querySelector('[data-testid="noche-stay-base-price-hint"]')
        ?.textContent,
    ).toContain('قیمت پایه هر شب');
  });

  it('truncates long assistant replies to 4000 characters in follow-up Borderless history', async () => {
    const fixture = await mountPage();
    const el = fixture.nativeElement as HTMLElement;

    const textarea = el.querySelector(
      '[data-testid="noche-borderless-input"]',
    ) as HTMLTextAreaElement;
    const submit = el.querySelector(
      '[data-testid="noche-borderless-submit"]',
    ) as HTMLButtonElement;

    textarea.value = 'پیشنهاد سفر بده';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    submit.click();
    fixture.detectChanges();

    const firstReq = httpMock.expectOne('http://api.test/noche/borderless');
    firstReq.flush({
      answer: 'پ'.repeat(4500),
      calls: [],
      stays: [],
      weather: [],
      travel: [],
      shopping: [],
      divar: [],
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00Z',
    });
    await fixture.whenStable();
    fixture.detectChanges();

    textarea.value = 'ارزان‌ترش کدومه؟';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    submit.click();
    fixture.detectChanges();

    const secondReq = httpMock.expectOne('http://api.test/noche/borderless');
    expect(secondReq.request.body.history).toHaveLength(2);
    expect(secondReq.request.body.history[1].content.length).toBe(4000);
    secondReq.flush({
      answer: 'گزینهٔ اول ارزان‌تر است.',
      calls: [],
      stays: [],
      weather: [],
      travel: [],
      shopping: [],
      divar: [],
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00Z',
    });
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('routes a borderless understanding from the main Noche prompt box straight into «بدون مرز»', async () => {
    const fixture = await mount();
    const el = fixture.nativeElement as HTMLElement;

    const mainInput = el.querySelector('#noche-prompt') as HTMLTextAreaElement;
    mainInput.value = 'آخر هفته می‌خوام برم مسافرت پرواز و ویلا و آب‌وهوا بگو';
    mainInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (
      el.querySelector('[data-testid="noche-ask"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    httpMock.expectOne('http://api.test/noche/understand').flush({
      kind: 'borderless',
      summary: 'بررسی سفر آخر هفته در بدون مرز',
      prompt: 'آخر هفته می‌خوام برم مسافرت پرواز و ویلا و آب‌وهوا بگو',
    });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(['/noche/borderless']);
    expect(
      TestBed.inject(NocheSession).for('admin-pg063').pendingBorderlessPrompt(),
    ).toContain('مسافرت');
    httpMock.expectNone('http://api.test/noche/borderless');
    expect(el.querySelector('[data-testid="noche-borderless"]')).toBeNull();
  });

  it('searches Jabama/Jajiga stays alongside city weather in the «اقامتگاه» tab', async () => {
    const fixture = await mount();
    const el = fixture.nativeElement as HTMLElement;

    (
      el.querySelector('[data-testid="noche-tab-stays"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    (
      el.querySelector(
        '[data-testid="noche-stays-search-btn"]',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    const staysReq = httpMock.expectOne('http://api.test/noche/search/stays');
    const weatherReq = httpMock.expectOne(
      'http://api.test/noche/search/weather',
    );
    expect(staysReq.request.body.city).toBe('کیش');
    expect(weatherReq.request.body.city).toBe('کیش');

    const staysBody: NocheStaysResult = {
      query: { city: 'کیش' },
      cityName: 'کیش',
      items: [
        {
          id: 'jj-55',
          source: 'jajiga',
          title: 'کلبه ساحلی کیش',
          city: 'کیش',
          pricePerNightToman: 2_100_000,
          dateSpecificPrice: false,
          url: 'https://www.jajiga.com/room/55',
        },
      ],
      lowestPriceToman: 2_100_000,
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00Z',
    };
    const weatherBody: NocheWeatherResult = {
      query: { city: 'کیش' },
      cityName: 'کیش',
      days: [
        {
          date: '2026-12-17',
          jalaliDate: 'پنجشنبه ۲۶ آذر',
          tempMinC: 19,
          tempMaxC: 26,
          conditionFa: 'آفتابی و صاف',
          conditionKind: 'sunny',
        },
      ],
      cached: false,
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00Z',
    };
    staysReq.flush(staysBody);
    weatherReq.flush(weatherBody);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        el.querySelector('[data-testid="noche-stays-weather"]')?.textContent,
      ).toContain('آفتابی و صاف');
    });

    expect(
      el.querySelector('[data-testid="noche-stays-results"]')?.textContent,
    ).toContain('کلبه ساحلی کیش');
    expect(
      el.querySelector('[data-testid="noche-stay-base-price-hint"]')
        ?.textContent,
    ).toContain('قیمت پایه هر شب');
    expect(previewableUrl('https://www.jabama.com/stay/villa-1')).toBeTruthy();
    expect(previewableUrl('https://www.jajiga.com/room/55')).toBeTruthy();
  });

  it('shows three trip cards and keeps flights and review quotes inside the details', async () => {
    const fixture = await mountPage();
    const el = fixture.nativeElement as HTMLElement;
    const textarea = el.querySelector(
      '[data-testid="noche-borderless-input"]',
    ) as HTMLTextAreaElement;
    textarea.value = 'کیش';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (
      el.querySelector(
        '[data-testid="noche-borderless-submit"]',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    const plan = (
      tier: 'cheap' | 'balanced' | 'comfort',
      label: string,
      cost: number,
    ) => ({
      tier,
      label,
      destination: 'کیش',
      origin: 'تهران',
      transport: 'flight' as const,
      partySize: 2,
      nights: 2,
      weatherSummary: 'آفتابی، ۱۸ تا ۲۵ درجه',
      costToman: cost,
      costNote: 'بلیت رفت به‌اضافه اقامت.',
      transportOptions: [
        {
          id: `fl-${tier}`,
          provider: 'alibaba' as const,
          mode: 'flight' as const,
          title: 'پرواز ماهان',
          carrier: 'ماهان',
          origin: 'تهران',
          destination: 'کیش',
          departureTime: '08:30',
          priceToman: 3_200_000,
          url: 'https://www.alibaba.ir/flights/THR-KIH',
        },
      ],
      stays: [
        {
          item: {
            id: `stay-${tier}`,
            source: 'jajiga' as const,
            title: 'ویلای ساحلی',
            city: 'کیش',
            pricePerNightToman: 2_000_000,
            dateSpecificPrice: false,
            imageUrl: 'https://cdn.jabama.com/stay.jpg',
            rating: 4.6,
            reviewsCount: 12,
            url: 'https://www.jabama.com/stay/villa-1',
          },
          reviewSnippets: ['تمیز بود و دقیقاً مثل عکس‌ها.'],
        },
      ],
    });

    httpMock.expectOne('http://api.test/noche/borderless').flush({
      kind: 'trip',
      answer: 'سه سطح برای کیش آماده است.',
      plans: [
        plan('cheap', 'ارزان', 10_000_000),
        plan('balanced', 'متعادل', 14_000_000),
        plan('comfort', 'راحت', 20_000_000),
      ],
      calls: [],
      stays: [],
      weather: [],
      travel: [],
      shopping: [],
      divar: [],
      warnings: [],
      fetchedAt: '2026-12-12T10:00:00Z',
    });
    await fixture.whenStable();
    fixture.detectChanges();

    const cards = el.querySelectorAll('[data-testid="noche-borderless-plan"]');
    expect(cards.length).toBe(3);
    expect(cards[0].textContent).toContain('ارزان');
    expect(cards[0].textContent).toContain('آفتابی');
    expect(cards[0].textContent).toContain('۱۰\u066C۰۰۰\u066C۰۰۰');
    expect(cards[0].textContent).not.toMatch(/[۰-۹],[۰-۹]/);
    expect(
      el.querySelector('[data-testid="noche-borderless-travel"]'),
    ).toBeNull();
    (
      cards[0].querySelector(
        '[data-testid="noche-borderless-plan-details"]',
      ) as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    const body = el.querySelector('[data-testid="noche-borderless-plan-body"]');
    expect(body?.textContent).toContain('پرواز ماهان');
    expect(body?.textContent).toContain('تمیز بود');
    expect(body?.textContent).toContain('۲\u066C۰۰۰\u066C۰۰۰');
    expect(body?.textContent).toContain('۴\u066B۶');
    expect(body?.textContent).not.toMatch(/[۰-۹],[۰-۹]/);
    expect(body?.textContent).toContain('جاجیگا');
    expect(body?.textContent).toContain('قیمت پایه هر شب');
    expect(body?.textContent).not.toContain('·');
    const transportRow = body?.querySelector(
      '[data-testid="noche-borderless-transport-row"]',
    );
    expect(transportRow).not.toBeNull();
    expect(transportRow?.className).toContain('flex-col');
    expect(transportRow?.className).not.toContain('flex-wrap');
    const ticketButton = body?.querySelector(
      '[data-testid="noche-borderless-ticket-link"]',
    );
    expect(ticketButton).not.toBeNull();
    expect(ticketButton?.className).toContain('min-h-11');
    expect(ticketButton?.className).toContain('rounded-md');
    expect(ticketButton?.querySelector('aio-icon')).not.toBeNull();
    const stayButton = body?.querySelector(
      '[data-testid="noche-borderless-stay-link"]',
    );
    expect(stayButton).not.toBeNull();
    expect(stayButton?.className).toContain('min-h-11');
    expect(stayButton?.className).toContain('rounded-md');
    expect(stayButton?.querySelector('aio-icon')).not.toBeNull();
    const photo = cards[0].querySelector('img');
    expect(photo?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(photo?.getAttribute('loading')).toBe('lazy');
  });

  it('reports non-JSON gateway errors to ErrorHandler without user prompts and shows timeout text', async () => {
    const errorHandler = TestBed.inject(ErrorHandler);
    const reportSpy = vi
      .spyOn(errorHandler, 'handleError')
      .mockImplementation(() => undefined);
    const toastSpy = vi
      .spyOn(aioToast, 'error')
      .mockImplementation(() => '' as never);

    const fixture = await mountPage();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector(
      '[data-testid="noche-borderless-input"]',
    ) as HTMLTextAreaElement;
    input.value = 'اطلاعات خصوصی کاربر برای سفر';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (
      el.querySelector(
        '[data-testid="noche-borderless-submit"]',
      ) as HTMLButtonElement
    ).click();
    await Promise.resolve();

    const req = httpMock.expectOne('http://api.test/noche/borderless');
    req.flush('<html>504 Gateway Time-out</html>', {
      status: 504,
      statusText: 'Gateway Timeout',
    });
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reportSpy).toHaveBeenCalledTimes(1);
    const reported = reportSpy.mock.calls[0][0] as Error;
    expect(reported.name).toBe('NocheBorderlessError');
    expect(reported.message).toBe('HTTP 504 (non-json)');
    expect(reported.message).not.toContain('خصوصی');
    expect(toastSpy).toHaveBeenCalledWith(
      'پاسخ «نوچه من» دیر رسید یا ارتباط قطع شد؛ چند لحظه بعد دوباره امتحان کن.',
    );

    reportSpy.mockRestore();
    toastSpy.mockRestore();
  });

  it('skips ErrorHandler reporting for 401 and AI_QUOTA_REACHED responses', async () => {
    const errorHandler = TestBed.inject(ErrorHandler);
    const reportSpy = vi
      .spyOn(errorHandler, 'handleError')
      .mockImplementation(() => undefined);
    const toastSpy = vi
      .spyOn(aioToast, 'error')
      .mockImplementation(() => '' as never);

    const fixture = await mountPage();
    const el = fixture.nativeElement as HTMLElement;
    const submit = async (text: string) => {
      const input = el.querySelector(
        '[data-testid="noche-borderless-input"]',
      ) as HTMLTextAreaElement;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      (
        el.querySelector(
          '[data-testid="noche-borderless-submit"]',
        ) as HTMLButtonElement
      ).click();
      await Promise.resolve();
    };

    await submit('اول');
    httpMock
      .expectOne('http://api.test/noche/borderless')
      .flush(
        { message: 'Unauthorized' },
        { status: 401, statusText: 'Unauth' },
      );
    await new Promise((resolve) => setTimeout(resolve, 0));

    await submit('دوم');
    httpMock
      .expectOne('http://api.test/noche/borderless')
      .flush(
        { code: 'AI_QUOTA_REACHED', message: 'سهمیه تمام شد' },
        { status: 429, statusText: 'Too Many Requests' },
      );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reportSpy).not.toHaveBeenCalled();

    reportSpy.mockRestore();
    toastSpy.mockRestore();
  });
});
