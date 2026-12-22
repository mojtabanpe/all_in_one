import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { LEARNKIT_PLAN_REQUIRED_CODE } from '@all-in-one/shared/schemas';
import { API_BASE_URL } from '@all-in-one/web/shared';
import {
  LEARNKIT_COURSES,
  LearnkitPage,
  shouldOpenLearnkitExternally,
} from './learnkit';

const originalMatchMedia = window.matchMedia;

function mockMatchMedia(matchesMap: Record<string, boolean>) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: matchesMap[query] ?? false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia,
  });
}

describe('shouldOpenLearnkitExternally', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns true on a desktop browser (not standalone, not native shell)', () => {
    const win = {
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' },
      matchMedia: (q: string) => ({ matches: q === '(min-width: 1024px)' }),
    } as unknown as Window;
    expect(shouldOpenLearnkitExternally(win)).toBe(true);
  });

  it('returns false in standalone PWA mode even on a wide viewport', () => {
    const win = {
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' },
      matchMedia: () => ({ matches: true }),
    } as unknown as Window;
    expect(shouldOpenLearnkitExternally(win)).toBe(false);
  });

  it('returns false inside the Android WebView shell', () => {
    const win = {
      navigator: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; wv) PoshtetgarmApp/1.0.9 PoshtetgarmStore/direct',
      },
      matchMedia: (q: string) => ({ matches: q === '(min-width: 1024px)' }),
    } as unknown as Window;
    expect(shouldOpenLearnkitExternally(win)).toBe(false);
  });

  it('returns false on narrow mobile viewports', () => {
    const win = {
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' },
      matchMedia: () => ({ matches: false }),
    } as unknown as Window;
    expect(shouldOpenLearnkitExternally(win)).toBe(false);
  });
});

describe('LearnkitPage', () => {
  const setup = async (
    initialCourse: string | null = null,
    media: Record<string, boolean> = {
      '(min-width: 1024px)': false,
      '(display-mode: standalone)': false,
    },
  ) => {
    mockMatchMedia(media);
    const query$ = new BehaviorSubject(
      convertToParamMap(initialCourse ? { course: initialCourse } : {}),
    );
    TestBed.configureTestingModule({
      imports: [LearnkitPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_BASE_URL, useValue: '/api' },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: query$.asObservable(),
            snapshot: { queryParamMap: query$.value },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(LearnkitPage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, http, query$ };
  };

  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.style.overflow = '';
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    vi.restoreAllMocks();
  });

  const flush = async (fixture: ComponentFixture<LearnkitPage>) => {
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('lists all three courses and the Kubernetes Playground aligned without max-w-4xl', async () => {
    const { fixture, http } = await setup(null);
    const el = fixture.nativeElement as HTMLElement;
    for (const course of LEARNKIT_COURSES) {
      expect(el.textContent).toContain(course.title);
    }
    expect(el.textContent).toContain('پلی‌گراند کوبرنتیز');
    expect(el.querySelector('.max-w-4xl')).toBeNull();
    http.expectNone('/api/learnkit/session');
  });

  it('opens a full-screen edge-to-edge iframe on mobile/PWA/Android', async () => {
    const { fixture, http } = await setup('ml', {
      '(min-width: 1024px)': true,
      '(display-mode: standalone)': true,
    });
    const req = http.expectOne('/api/learnkit/session');
    expect(req.request.method).toBe('POST');
    req.flush({ token: 'tok_embed_1', expiresIn: 1800 });

    await flush(fixture);

    const overlay = fixture.nativeElement.querySelector(
      '.fixed.inset-0',
    ) as HTMLElement | null;
    const iframe = fixture.nativeElement.querySelector(
      'iframe',
    ) as HTMLIFrameElement | null;
    expect(overlay).not.toBeNull();
    expect(iframe).not.toBeNull();
    expect(iframe?.className).toContain('h-full');
    expect(iframe?.className).toContain('w-full');
    expect(iframe?.getAttribute('src')).toBe(
      'https://learnkit.ir/view?course=ml#tok_embed_1',
    );
    expect(document.body.style.overflow).toBe('hidden');
    http.verify();
  });

  it('opens LearnKit in a new tab on desktop browsers with the session token', async () => {
    const replace = vi.fn();
    const close = vi.fn();
    const fakePopup = {
      closed: false,
      opener: window,
      location: { replace },
      close,
    };
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue(fakePopup as unknown as Window);

    const { fixture, http } = await setup(null, {
      '(min-width: 1024px)': true,
      '(display-mode: standalone)': false,
    });
    const firstBtn = fixture.nativeElement.querySelector(
      'button',
    ) as HTMLButtonElement;
    firstBtn.click();
    fixture.detectChanges();

    expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
    const req = http.expectOne('/api/learnkit/session');
    req.flush({ token: 'tok_desktop_1', expiresIn: 1800 });
    await flush(fixture);

    expect(fakePopup.opener).toBeNull();
    expect(replace).toHaveBeenCalledWith(
      'https://learnkit.ir/view?course=ml#tok_desktop_1',
    );
    expect(close).not.toHaveBeenCalled();
    http.verify();
  });

  it('closes the desktop popup and shows paywall state on 403 LEARNKIT_PLAN_REQUIRED', async () => {
    const close = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({
      closed: false,
      opener: window,
      location: { replace: vi.fn() },
      close,
    } as unknown as Window);

    const { fixture, http } = await setup(null, {
      '(min-width: 1024px)': true,
      '(display-mode: standalone)': false,
    });
    const firstBtn = fixture.nativeElement.querySelector(
      'button',
    ) as HTMLButtonElement;
    firstBtn.click();

    http
      .expectOne('/api/learnkit/session')
      .flush(
        { code: LEARNKIT_PLAN_REQUIRED_CODE, message: 'اشتراک لازم است' },
        { status: 403, statusText: 'Forbidden' },
      );
    await flush(fixture);

    expect(close).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'دسترسی نیازمند اشتراک فعال است',
    );
    http.verify();
  });

  it('shows the direct launcher card on desktop deep links without an iframe', async () => {
    const { fixture, http } = await setup('k8s', {
      '(min-width: 1024px)': true,
      '(display-mode: standalone)': false,
    });
    http
      .expectOne('/api/learnkit/session')
      .flush({ token: 'tok_deep_1', expiresIn: 1800 });
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('iframe')).toBeNull();
    const link = fixture.nativeElement.querySelector(
      'a[target="_blank"]',
    ) as HTMLAnchorElement | null;
    expect(link?.getAttribute('href')).toBe(
      'https://learnkit.ir/view?course=k8s#tok_deep_1',
    );
    http.verify();
  });

  it('shows the subscription-required state when the API returns 403 LEARNKIT_PLAN_REQUIRED in viewer mode', async () => {
    const { fixture, http } = await setup('k8s');
    http
      .expectOne('/api/learnkit/session')
      .flush(
        { code: LEARNKIT_PLAN_REQUIRED_CODE, message: 'اشتراک لازم است' },
        { status: 403, statusText: 'Forbidden' },
      );

    await flush(fixture);

    expect(fixture.nativeElement.querySelector('iframe')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain(
      'دسترسی نیازمند اشتراک فعال است',
    );
    expect(fixture.nativeElement.textContent).toContain('دیدن پلن‌ها');
    http.verify();
  });

  it('refreshes the token on postMessage expiry events from learnkit.ir only', async () => {
    const { fixture, http } = await setup('backend');
    http
      .expectOne('/api/learnkit/session')
      .flush({ token: 'tok_first', expiresIn: 1800 });
    await flush(fixture);

    // Untrusted origin is ignored.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.example',
        data: { status: 401 },
      }),
    );
    http.expectNone('/api/learnkit/session');

    // Trusted LearnKit origin refreshes the session token.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://learnkit.ir',
        data: { type: 'learnkit:session-expired' },
      }),
    );
    const retry = http.expectOne('/api/learnkit/session');
    retry.flush({ token: 'tok_second', expiresIn: 1800 });
    await flush(fixture);

    const iframe = fixture.nativeElement.querySelector(
      'iframe',
    ) as HTMLIFrameElement | null;
    expect(iframe?.getAttribute('src')).toBe(
      'https://learnkit.ir/view?course=backend#tok_second',
    );
    http.verify();
  });
});
