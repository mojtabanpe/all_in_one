import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { LEARNKIT_PLAN_REQUIRED_CODE } from '@all-in-one/shared/schemas';
import { API_BASE_URL } from '@all-in-one/web/shared';
import { LEARNKIT_COURSES, LearnkitPage } from './learnkit';

describe('LearnkitPage', () => {
  const setup = async (initialCourse: string | null = null) => {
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
    vi.restoreAllMocks();
  });

  it('lists all three courses and the Kubernetes Playground card', async () => {
    const { fixture, http } = await setup(null);
    const text = fixture.nativeElement.textContent as string;
    for (const course of LEARNKIT_COURSES) {
      expect(text).toContain(course.title);
    }
    expect(text).toContain('پلی‌گراند کوبرنتیز');
    http.expectNone('/api/learnkit/session');
  });

  it('requests a session token and embeds the selected course iframe', async () => {
    const { fixture, http } = await setup('ml');
    const req = http.expectOne('/api/learnkit/session');
    expect(req.request.method).toBe('POST');
    req.flush({ token: 'tok_embed_1', expiresIn: 1800 });

    await fixture.whenStable();
    fixture.detectChanges();

    const iframe = fixture.nativeElement.querySelector(
      'iframe',
    ) as HTMLIFrameElement | null;
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(
      'https://learnkit.ir/view?course=ml#tok_embed_1',
    );
    http.verify();
  });

  it('shows the subscription-required state when the API returns 403 LEARNKIT_PLAN_REQUIRED', async () => {
    const { fixture, http } = await setup('k8s');
    http
      .expectOne('/api/learnkit/session')
      .flush(
        { code: LEARNKIT_PLAN_REQUIRED_CODE, message: 'اشتراک لازم است' },
        { status: 403, statusText: 'Forbidden' },
      );

    await fixture.whenStable();
    fixture.detectChanges();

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
    await fixture.whenStable();
    fixture.detectChanges();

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
    await fixture.whenStable();
    fixture.detectChanges();

    const iframe = fixture.nativeElement.querySelector(
      'iframe',
    ) as HTMLIFrameElement | null;
    expect(iframe?.getAttribute('src')).toBe(
      'https://learnkit.ir/view?course=backend#tok_second',
    );
    http.verify();
  });
});
