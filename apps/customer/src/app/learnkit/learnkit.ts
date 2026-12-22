import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  lucideArrowRight,
  lucideContainer,
  lucideCpu,
  lucideExternalLink,
  lucideGraduationCap,
  lucideLock,
  lucideRefreshCw,
  lucideServer,
  lucideTerminal,
} from '@ng-icons/lucide';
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

const TOKEN_REFRESH_LEAD_SECONDS = 120;

interface CachedSession {
  token: string;
  expiresAt: number;
}

/**
 * Desktop browsers open LearnKit directly for the full 3-column experience.
 * Installed PWAs, Android/native WebView shells, and mobile viewports stay in
 * the edge-to-edge full-screen embedded viewer.
 */
export function shouldOpenLearnkitExternally(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!win) return false;
  const nav = win.navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    win.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true;
  if (isStandalone) return false;

  const ua = nav.userAgent || '';
  const bridge = win as Window & {
    PoshtetgarmNative?: unknown;
    PoshtetgarmNativePush?: unknown;
    NativePushChannel?: unknown;
  };
  const isNativeShell =
    Boolean(
      bridge.PoshtetgarmNative ||
      bridge.PoshtetgarmNativePush ||
      bridge.NativePushChannel,
    ) ||
    /PoshtetgarmApp\//i.test(ua) ||
    /; wv\)/i.test(ua);
  if (isNativeShell) return false;

  return win.matchMedia?.('(min-width: 1024px)').matches === true;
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
      lucideRefreshCw,
      lucideServer,
      lucideTerminal,
    }),
  ],
  template: `
    @if (!selectedView()) {
      <div class="min-w-0 space-y-5">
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

        @if (errorMessage(); as error) {
          <section aioCard role="alert">
            <div aioCardContent class="py-4">
              <p class="text-sm leading-6">{{ error }}</p>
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
                  [disabled]="openingView() !== null"
                  (click)="openCourse(course.id)"
                >
                  @if (openingView() === course.id) {
                    <aio-spinner class="size-4" />
                  }
                  {{ 'شروع دوره' | aioTranslate }}
                  @if (openExternally()) {
                    <aio-icon name="lucideExternalLink" size="sm" />
                  }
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
                [disabled]="openingView() !== null"
                (click)="openCourse('playground')"
              >
                @if (openingView() === 'playground') {
                  <aio-spinner class="size-4" />
                }
                {{ 'باز کردن پلی‌گراند' | aioTranslate }}
                @if (openExternally()) {
                  <aio-icon name="lucideExternalLink" size="sm" />
                }
              </button>
            </div>
          </section>
        </div>
      </div>
    } @else if (useExternalLauncher()) {
      <div class="min-w-0 space-y-5">
        <header class="flex flex-wrap items-center justify-between gap-3">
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
            {{ 'بازگشت به دوره‌ها' | aioTranslate }}
          </button>
        </header>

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
        } @else if (externalUrl(); as href) {
          <section aioCard>
            <div
              aioCardContent
              class="flex flex-col items-start gap-4 py-6 sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="space-y-1">
                <h1 class="text-lg font-semibold">{{ activeTitle() }}</h1>
                <p class="text-muted-foreground text-sm leading-6">
                  {{
                    'در دسکتاپ، این دوره در تب مستقل لرن‌کیت با همان نشست و پیشرفت شما باز می‌شود.'
                      | aioTranslate
                  }}
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <a
                  aioBtn
                  class="min-h-11"
                  [href]="href"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <aio-icon name="lucideExternalLink" size="sm" />
                  {{ 'باز کردن در لرن‌کیت' | aioTranslate }}
                </a>
                <button
                  aioBtn
                  type="button"
                  variant="outline"
                  class="min-h-11"
                  (click)="forceEmbed.set(true)"
                >
                  {{ 'نمایش تمام‌صفحه همین‌جا' | aioTranslate }}
                </button>
              </div>
            </div>
          </section>
        }
      </div>
    } @else {
      <div
        class="bg-background fixed inset-0 z-50 flex h-full w-full flex-col"
        [style.paddingTop]="'env(safe-area-inset-top)'"
        [style.paddingBottom]="'env(safe-area-inset-bottom)'"
      >
        <header
          class="bg-background flex shrink-0 items-center justify-between gap-2 border-b px-2 py-1"
        >
          <div class="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              aioBtn
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11 shrink-0 px-2.5"
              (click)="closeViewer()"
            >
              <aio-icon
                name="lucideArrowRight"
                size="sm"
                class="ltr:rotate-180"
              />
              {{ 'بازگشت' | aioTranslate }}
            </button>
            <span class="min-w-0 truncate text-sm font-semibold sm:hidden">
              {{ activeTitle() }}
            </span>
            <div class="hidden min-w-0 items-center gap-1 sm:flex">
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
                [variant]="
                  selectedView() === 'playground' ? 'default' : 'ghost'
                "
                class="min-h-11 px-3"
                (click)="selectView('playground')"
              >
                {{ 'پلی‌گراند' | aioTranslate }}
              </button>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            @if (selectedView() === 'playground') {
              <button
                aioBtn
                type="button"
                variant="ghost"
                size="sm"
                class="min-h-11 px-2.5 sm:hidden"
                (click)="selectView('k8s')"
              >
                {{ 'کوبرنتیز' | aioTranslate }}
              </button>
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
          </div>
        </header>

        @if (loading()) {
          <div
            class="grid min-h-0 flex-1 place-items-center"
            role="status"
            aria-busy="true"
          >
            <div class="flex flex-col items-center gap-3 p-6 text-center">
              <aio-spinner />
              <p class="text-muted-foreground text-sm">
                {{ 'در حال آماده‌سازی محیط آموزش…' | aioTranslate }}
              </p>
            </div>
          </div>
        } @else if (paywallBlocked()) {
          <div class="grid min-h-0 flex-1 place-items-center" role="alert">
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
          </div>
        } @else if (errorMessage(); as error) {
          <div class="grid min-h-0 flex-1 place-items-center" role="alert">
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
          </div>
        } @else if (iframeSrc(); as src) {
          <div class="min-h-0 flex-1 overflow-hidden">
            <iframe
              [src]="src"
              [title]="activeTitle()"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              allow="fullscreen; clipboard-write"
              allowfullscreen
              referrerpolicy="no-referrer"
              class="block h-full w-full border-0"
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
  protected readonly openExternally = signal(shouldOpenLearnkitExternally());
  protected readonly forceEmbed = signal(false);
  protected readonly loading = signal(false);
  protected readonly openingView = signal<LearnkitViewId | null>(null);
  protected readonly paywallBlocked = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly externalUrl = signal<string | null>(null);
  protected readonly iframeSrc = signal<SafeResourceUrl | null>(null);

  private readonly courseParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('course'))),
    { initialValue: this.route.snapshot.queryParamMap.get('course') },
  );
  protected readonly selectedView = computed<LearnkitViewId | null>(() => {
    const raw = this.courseParam();
    return isLearnkitViewId(raw) ? raw : null;
  });
  protected readonly useExternalLauncher = computed(
    () => this.openExternally() && !this.forceEmbed(),
  );
  protected readonly activeTitle = computed(() => {
    const view = this.selectedView();
    if (view === 'playground') return 'پلی‌گراند کوبرنتیز';
    return this.courses.find((course) => course.id === view)?.title ?? 'آموزش';
  });

  private cachedSession: CachedSession | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private requestSeq = 0;

  constructor() {
    effect((onCleanup) => {
      const view = this.selectedView();
      if (!view) {
        this.requestSeq++;
        this.iframeSrc.set(null);
        this.externalUrl.set(null);
        this.errorMessage.set(null);
        this.forceEmbed.set(false);
        return;
      }
      if (!this.useExternalLauncher() && typeof document !== 'undefined') {
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        onCleanup(() => {
          document.body.style.overflow = previousOverflow;
        });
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

  protected openCourse(view: LearnkitViewId): void {
    if (this.openExternally() && typeof window !== 'undefined') {
      void this.openExternalTab(view);
      return;
    }
    this.selectView(view);
  }

  protected selectView(view: LearnkitViewId): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { course: view },
      queryParamsHandling: 'merge',
    });
  }

  protected closeViewer(): void {
    this.forceEmbed.set(false);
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

  private async fetchSession(): Promise<CachedSession> {
    const session = await firstValueFrom(
      this.http.post<LearnkitSessionResponse>(
        `${this.api}/learnkit/session`,
        {},
      ),
    );
    const cached: CachedSession = {
      token: session.token,
      expiresAt: Date.now() + session.expiresIn * 1000,
    };
    this.cachedSession = cached;
    this.scheduleRefresh(session.expiresIn);
    return cached;
  }

  private async renewTokenSilently(): Promise<void> {
    try {
      await this.fetchSession();
    } catch {
      // Leave the active iframe alone until the user refreshes or switches views.
    }
  }

  private async openExternalTab(view: LearnkitViewId): Promise<void> {
    this.errorMessage.set(null);
    this.paywallBlocked.set(false);
    this.openingView.set(view);

    // Open synchronously inside the click gesture so popup blockers allow it.
    const popup = window.open('about:blank', '_blank');
    try {
      const session =
        this.cachedSession && !this.sessionExpired()
          ? this.cachedSession
          : await this.fetchSession();
      const url = learnkitViewerUrl(view, session.token);
      if (popup && !popup.closed) {
        try {
          popup.opener = null;
        } catch {
          // Ignore cross-origin/browser restrictions on opener assignment.
        }
        popup.location.replace(url);
      } else {
        // Fallback to the direct-link launcher card if a popup blocker intervened.
        this.externalUrl.set(url);
        this.selectView(view);
      }
    } catch (error) {
      popup?.close();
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
      this.openingView.set(null);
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
      this.externalUrl.set(url);
      this.iframeSrc.set(
        this.useExternalLauncher()
          ? null
          : this.sanitizer.bypassSecurityTrustResourceUrl(url),
      );
      return;
    }

    this.loading.set(true);
    this.iframeSrc.set(null);
    this.externalUrl.set(null);
    try {
      const session = await this.fetchSession();
      if (seq !== this.requestSeq) return;
      const url = learnkitViewerUrl(view, session.token);
      this.externalUrl.set(url);
      this.iframeSrc.set(
        this.useExternalLauncher()
          ? null
          : this.sanitizer.bypassSecurityTrustResourceUrl(url),
      );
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
