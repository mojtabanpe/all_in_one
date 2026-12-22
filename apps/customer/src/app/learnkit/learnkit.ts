import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, map } from 'rxjs';
import {
  AioButton,
  AioCard,
  AioCardContent,
  AioCardHeader,
  AioCardTitle,
  AioIcon,
  AioLocale,
  AioSpinner,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import { API_BASE_URL, apiErrorMessage } from '@all-in-one/web/shared';
import {
  LEARNKIT_ORIGIN,
  LEARNKIT_PLAN_REQUIRED_CODE,
  isLearnkitViewId,
  learnkitViewerUrl,
  type LearnkitCourseId,
  type LearnkitSessionResponse,
  type LearnkitViewId,
} from '@all-in-one/shared/schemas';

export interface LearnkitCourse {
  readonly id: LearnkitCourseId;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly chapters: number;
  readonly steps: number;
  readonly exercises: number;
}

export const LEARNKIT_COURSES: readonly LearnkitCourse[] = [
  {
    id: 'ml',
    title: 'یادگیری ماشین',
    subtitle: 'Machine Learning',
    description: 'از مفاهیم پایه تا مدل‌سازی و ارزیابی عملی',
    chapters: 10,
    steps: 42,
    exercises: 55,
  },
  {
    id: 'k8s',
    title: 'کوبرنتیز',
    subtitle: 'Kubernetes',
    description: 'از کانتینر تا مدیریت کلاستر همراه با پلی‌گراند',
    chapters: 9,
    steps: 45,
    exercises: 45,
  },
  {
    id: 'backend',
    title: 'بک‌اند',
    subtitle: 'Backend',
    description: 'طراحی API، پایگاه‌داده و معماری سرویس‌های سرور',
    chapters: 7,
    steps: 28,
    exercises: 35,
  },
];
import {
  lucideArrowRight,
  lucideContainer,
  lucideCpu,
  lucideExternalLink,
  lucideGraduationCap,
  lucideLock,
  lucideMaximize2,
  lucideMinimize2,
  lucideRefreshCw,
  lucideServer,
  lucideTerminal,
} from '@ng-icons/lucide';

const TOKEN_REFRESH_LEAD_SECONDS = 120;

interface CachedSession {
  token: string;
  expiresAt: number;
}

@Component({
  selector: 'customer-learnkit',
  imports: [
    AioButton,
    AioCard,
    AioCardContent,
    AioCardHeader,
    AioCardTitle,
    AioIcon,
    AioSpinner,
    AioTranslate,
    RouterLink,
  ],
  providers: [
    provideIcons({
      lucideArrowRight,
      lucideContainer,
      lucideCpu,
      lucideExternalLink,
      lucideGraduationCap,
      lucideLock,
      lucideMaximize2,
      lucideMinimize2,
      lucideRefreshCw,
      lucideServer,
      lucideTerminal,
    }),
  ],
  template: `
    @if (!selectedView()) {
      <div class="mx-auto max-w-4xl space-y-5">
        <header class="space-y-1">
          <h1 class="aio-page-title flex items-center gap-2">
            <aio-icon name="lucideGraduationCap" class="text-primary" />
            {{ 'دوره‌های آموزشی' | aioTranslate }}
          </h1>
          <p class="text-muted-foreground text-sm">
            {{
              'دوره‌های تعاملی همراه با تمرین و معلم هوشمند، مخصوص اعضای دارای اشتراک فعال.'
                | aioTranslate
            }}
          </p>
        </header>

        @if (paywallBlocked()) {
          <section aioCard role="alert" class="border-primary/30">
            <div
              aioCardContent
              class="flex flex-wrap items-center justify-between gap-4 py-4"
            >
              <div class="flex items-start gap-3">
                <span
                  class="bg-accent text-accent-foreground grid size-10 shrink-0 place-items-center rounded-xl"
                >
                  <aio-icon name="lucideLock" size="sm" />
                </span>
                <div class="space-y-1">
                  <p class="font-semibold">
                    {{ 'دسترسی نیازمند اشتراک فعال است' | aioTranslate }}
                  </p>
                  <p class="text-muted-foreground text-sm">
                    {{
                      'با فعال کردن یک اشتراک، هر سه دوره و پلی‌گراند کوبرنتیز همین‌جا باز می‌شوند.'
                        | aioTranslate
                    }}
                  </p>
                </div>
              </div>
              <a aioBtn routerLink="/billing" class="min-h-11">
                {{ 'دیدن پلن‌ها' | aioTranslate }}
              </a>
            </div>
          </section>
        }

        <div class="grid gap-4 sm:grid-cols-2">
          @for (course of courses; track course.id) {
            <section aioCard class="flex flex-col">
              <div aioCardHeader>
                <h2 aioCardTitle class="flex items-center gap-2">
                  <span
                    class="bg-accent text-accent-foreground grid size-10 shrink-0 place-items-center rounded-xl"
                  >
                    <aio-icon [name]="courseIcon(course.id)" size="sm" />
                  </span>
                  <span class="min-w-0">
                    <span class="block text-base font-semibold">{{
                      course.title | aioTranslate
                    }}</span>
                    <span
                      class="text-muted-foreground block text-xs font-normal"
                      dir="ltr"
                    >
                      {{ course.subtitle }}
                    </span>
                  </span>
                </h2>
              </div>
              <div
                aioCardContent
                class="flex flex-1 flex-col justify-between gap-4"
              >
                <div class="space-y-2">
                  <p class="text-muted-foreground text-sm leading-6">
                    {{ course.description | aioTranslate }}
                  </p>
                  <p class="text-muted-foreground text-xs">
                    {{
                      '{0} فصل، {1} گام، {2} تمرین'
                        | aioTranslate
                          : [
                              locale.number(course.chapters),
                              locale.number(course.steps),
                              locale.number(course.exercises),
                            ]
                    }}
                  </p>
                </div>
                <button
                  aioBtn
                  type="button"
                  class="min-h-11 w-full"
                  (click)="selectView(course.id)"
                >
                  {{ 'شروع دوره' | aioTranslate }}
                </button>
              </div>
            </section>
          }

          <section aioCard class="flex flex-col">
            <div aioCardHeader>
              <h2 aioCardTitle class="flex items-center gap-2">
                <span
                  class="bg-accent text-accent-foreground grid size-10 shrink-0 place-items-center rounded-xl"
                >
                  <aio-icon name="lucideTerminal" size="sm" />
                </span>
                <span class="min-w-0">
                  <span class="block text-base font-semibold">{{
                    'پلی‌گراند کوبرنتیز' | aioTranslate
                  }}</span>
                  <span
                    class="text-muted-foreground block text-xs font-normal"
                    dir="ltr"
                  >
                    Kubernetes Playground
                  </span>
                </span>
              </h2>
            </div>
            <div
              aioCardContent
              class="flex flex-1 flex-col justify-between gap-4"
            >
              <p class="text-muted-foreground text-sm leading-6">
                {{
                  'محیط شبیه‌سازی‌شده برای تمرین عملی دستورها و مدیریت کلاستر کوبرنتیز.'
                    | aioTranslate
                }}
              </p>
              <button
                aioBtn
                type="button"
                variant="outline"
                class="min-h-11 w-full"
                (click)="selectView('playground')"
              >
                {{ 'باز کردن پلی‌گراند' | aioTranslate }}
              </button>
            </div>
          </section>
        </div>
      </div>
    } @else {
      <div
        [class]="
          fullscreen()
            ? 'bg-background fixed inset-0 z-50 flex h-full w-full flex-col gap-2 p-2'
            : 'mx-auto flex w-full max-w-4xl flex-col gap-3'
        "
      >
        <div
          class="glass flex flex-wrap items-center justify-between gap-2 rounded-2xl p-2"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              aioBtn
              type="button"
              variant="ghost"
              class="min-h-11 px-3"
              (click)="closeViewer()"
            >
              <aio-icon
                name="lucideArrowRight"
                size="sm"
                class="ltr:rotate-180"
              />
              {{ 'دوره‌ها' | aioTranslate }}
            </button>
            @for (course of courses; track course.id) {
              <button
                aioBtn
                type="button"
                size="sm"
                [variant]="selectedView() === course.id ? 'default' : 'ghost'"
                class="min-h-11 px-3"
                (click)="selectView(course.id)"
              >
                {{ course.title | aioTranslate }}
              </button>
            }
            <button
              aioBtn
              type="button"
              size="sm"
              [variant]="selectedView() === 'playground' ? 'default' : 'ghost'"
              class="min-h-11 px-3"
              (click)="selectView('playground')"
            >
              {{ 'پلی‌گراند' | aioTranslate }}
            </button>
          </div>
          <div class="flex items-center gap-1">
            @if (selectedView() === 'playground') {
              <a
                aioBtn
                variant="ghost"
                size="icon"
                class="size-11"
                [href]="playgroundExternalUrl"
                target="_blank"
                rel="noopener noreferrer"
                [attr.aria-label]="'باز کردن در تب جدید' | aioTranslate"
              >
                <aio-icon name="lucideExternalLink" size="sm" />
              </a>
            }
            <button
              aioBtn
              type="button"
              variant="ghost"
              size="icon"
              class="size-11"
              [disabled]="loading()"
              [attr.aria-label]="'تازه‌سازی نشست' | aioTranslate"
              (click)="refreshSession()"
            >
              <aio-icon name="lucideRefreshCw" size="sm" />
            </button>
            <button
              aioBtn
              type="button"
              variant="ghost"
              size="icon"
              class="size-11"
              [attr.aria-label]="
                (fullscreen() ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه')
                  | aioTranslate
              "
              (click)="fullscreen.set(!fullscreen())"
            >
              <aio-icon
                [name]="fullscreen() ? 'lucideMinimize2' : 'lucideMaximize2'"
                size="sm"
              />
            </button>
          </div>
        </div>

        @if (selectedView() === 'playground') {
          <p class="text-muted-foreground px-1 text-xs">
            {{
              'برای بازگشت به درس‌های کوبرنتیز با نشست فعال، از دکمهٔ «کوبرنتیز» در نوار بالا استفاده کن.'
                | aioTranslate
            }}
          </p>
        }

        @if (loading()) {
          <section
            aioCard
            class="grid min-h-60 place-items-center"
            role="status"
            aria-busy="true"
          >
            <div class="flex flex-col items-center gap-3 p-6 text-center">
              <aio-spinner />
              <p class="text-muted-foreground text-sm">
                {{ 'در حال آماده‌سازی محیط آموزش…' | aioTranslate }}
              </p>
            </div>
          </section>
        } @else if (paywallBlocked()) {
          <section
            aioCard
            class="grid min-h-60 place-items-center"
            role="alert"
          >
            <div
              class="flex max-w-md flex-col items-center gap-4 p-6 text-center"
            >
              <span
                class="bg-accent text-accent-foreground grid size-12 place-items-center rounded-2xl"
              >
                <aio-icon name="lucideLock" />
              </span>
              <h2 class="text-lg font-semibold">
                {{ 'دسترسی نیازمند اشتراک فعال است' | aioTranslate }}
              </h2>
              <p class="text-muted-foreground text-sm leading-6">
                {{
                  'برای دیدن درس‌ها و استفاده از پلی‌گراند کوبرنتیز، یک اشتراک فعال لازم است.'
                    | aioTranslate
                }}
              </p>
              <a aioBtn routerLink="/billing" class="min-h-11">
                {{ 'دیدن پلن‌ها' | aioTranslate }}
              </a>
            </div>
          </section>
        } @else if (errorMessage(); as error) {
          <section
            aioCard
            class="grid min-h-60 place-items-center"
            role="alert"
          >
            <div
              class="flex max-w-md flex-col items-center gap-4 p-6 text-center"
            >
              <p class="text-sm leading-6">{{ error }}</p>
              <button
                aioBtn
                type="button"
                class="min-h-11"
                (click)="refreshSession()"
              >
                {{ 'تلاش دوباره' | aioTranslate }}
              </button>
            </div>
          </section>
        } @else if (iframeSrc(); as src) {
          <div
            [class]="
              fullscreen()
                ? 'bg-background min-h-0 flex-1 overflow-hidden rounded-2xl border'
                : 'bg-background overflow-hidden rounded-2xl border'
            "
          >
            <iframe
              [src]="src"
              [title]="activeTitle()"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              allow="fullscreen; clipboard-write"
              allowfullscreen
              referrerpolicy="no-referrer"
              [class]="
                fullscreen()
                  ? 'h-full w-full border-0'
                  : 'h-[65dvh] w-full border-0 sm:h-[70vh]'
              "
              (error)="onIframeError()"
            ></iframe>
          </div>
        }
      </div>
    }
  `,
})
export class LearnkitPage {
  protected readonly locale = inject(AioLocale);
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly courses = LEARNKIT_COURSES;
  protected readonly playgroundExternalUrl = `${LEARNKIT_ORIGIN}/playground`;
  protected readonly loading = signal(false);
  protected readonly paywallBlocked = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly fullscreen = signal(false);
  protected readonly iframeSrc = signal<SafeResourceUrl | null>(null);

  private readonly courseParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('course'))),
    { initialValue: this.route.snapshot.queryParamMap.get('course') },
  );
  protected readonly selectedView = computed<LearnkitViewId | null>(() => {
    const raw = this.courseParam();
    return isLearnkitViewId(raw) ? raw : null;
  });
  protected readonly activeTitle = computed(() => {
    const view = this.selectedView();
    if (view === 'playground') return 'پلی‌گراند کوبرنتیز';
    return this.courses.find((course) => course.id === view)?.title ?? 'آموزش';
  });

  private cachedSession: CachedSession | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private requestSeq = 0;

  constructor() {
    effect(() => {
      const view = this.selectedView();
      if (!view) {
        this.requestSeq++;
        this.iframeSrc.set(null);
        this.errorMessage.set(null);
        this.fullscreen.set(false);
        return;
      }
      void this.openView(view, false);
    });

    if (typeof window !== 'undefined') {
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== LEARNKIT_ORIGIN) return;
        const data = event.data as { type?: unknown; status?: unknown } | null;
        if (
          data?.type === 'learnkit:session-expired' ||
          data?.type === 'session-expired' ||
          data?.status === 401
        ) {
          this.refreshSession();
        }
      };
      const onVisibility = () => {
        if (
          document.visibilityState === 'visible' &&
          this.selectedView() &&
          this.sessionExpired()
        ) {
          this.refreshSession();
        }
      };
      window.addEventListener('message', onMessage);
      document.addEventListener('visibilitychange', onVisibility);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('message', onMessage);
        document.removeEventListener('visibilitychange', onVisibility);
        this.clearRefreshTimer();
      });
    } else {
      this.destroyRef.onDestroy(() => this.clearRefreshTimer());
    }
  }

  protected courseIcon(id: string): string {
    switch (id) {
      case 'ml':
        return 'lucideCpu';
      case 'k8s':
        return 'lucideContainer';
      default:
        return 'lucideServer';
    }
  }

  protected selectView(view: LearnkitViewId): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { course: view },
      queryParamsHandling: 'merge',
    });
  }

  protected closeViewer(): void {
    this.fullscreen.set(false);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { course: null },
      queryParamsHandling: 'merge',
    });
  }

  protected refreshSession(): void {
    const view = this.selectedView();
    if (!view) return;
    this.cachedSession = null;
    void this.openView(view, true);
  }

  protected onIframeError(): void {
    if (this.sessionExpired()) {
      this.refreshSession();
      return;
    }
    this.errorMessage.set('بارگذاری محیط آموزش انجام نشد. دوباره تلاش کن.');
  }

  private sessionExpired(): boolean {
    return (
      !this.cachedSession ||
      Date.now() >=
        this.cachedSession.expiresAt - TOKEN_REFRESH_LEAD_SECONDS * 1000
    );
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private scheduleRefresh(expiresInSeconds: number): void {
    this.clearRefreshTimer();
    const delayMs =
      Math.max(30, expiresInSeconds - TOKEN_REFRESH_LEAD_SECONDS) * 1000;
    this.refreshTimer = setTimeout(() => {
      if (!this.selectedView()) return;
      void this.renewTokenSilently();
    }, delayMs);
  }

  private async renewTokenSilently(): Promise<void> {
    try {
      const session = await firstValueFrom(
        this.http.post<LearnkitSessionResponse>(
          `${this.api}/learnkit/session`,
          {},
        ),
      );
      this.cachedSession = {
        token: session.token,
        expiresAt: Date.now() + session.expiresIn * 1000,
      };
      this.scheduleRefresh(session.expiresIn);
    } catch {
      // Leave the active iframe alone until the user refreshes or switches views.
    }
  }

  private async openView(
    view: LearnkitViewId,
    forceRefresh: boolean,
  ): Promise<void> {
    const seq = ++this.requestSeq;
    this.errorMessage.set(null);
    this.paywallBlocked.set(false);

    if (!forceRefresh && this.cachedSession && !this.sessionExpired()) {
      const url = learnkitViewerUrl(view, this.cachedSession.token);
      this.iframeSrc.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
      return;
    }

    this.loading.set(true);
    this.iframeSrc.set(null);
    try {
      const session = await firstValueFrom(
        this.http.post<LearnkitSessionResponse>(
          `${this.api}/learnkit/session`,
          {},
        ),
      );
      if (seq !== this.requestSeq) return;
      this.cachedSession = {
        token: session.token,
        expiresAt: Date.now() + session.expiresIn * 1000,
      };
      this.scheduleRefresh(session.expiresIn);
      const url = learnkitViewerUrl(view, session.token);
      this.iframeSrc.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
    } catch (error) {
      if (seq !== this.requestSeq) return;
      if (
        error instanceof HttpErrorResponse &&
        error.status === 403 &&
        error.error?.code === LEARNKIT_PLAN_REQUIRED_CODE
      ) {
        this.paywallBlocked.set(true);
        return;
      }
      this.errorMessage.set(
        apiErrorMessage(error, 'ارتباط با سرویس آموزش برقرار نشد.'),
      );
    } finally {
      if (seq === this.requestSeq) {
        this.loading.set(false);
      }
    }
  }
}
