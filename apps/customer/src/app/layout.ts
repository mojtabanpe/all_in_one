import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  afterNextRender,
  signal,
  untracked,
} from '@angular/core';
import { HttpClient, httpResource } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, firstValueFrom, map } from 'rxjs';
import {
  NavigationEnd,
  NavigationStart,
  NavigationCancel,
  NavigationError,
  NavigationSkipped,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import {
  AioTranslate,
  AioLocale,
  AioAppShell,
  AioButton,
  AioIcon,
  AioSkeleton,
  type AioNavItem,
  provideIcons,
  AioSkeletonLines,
  AioInAppNotifications,
  AioInAppNotificationHost,
  AioPullRefresh,
  type AioInAppNotification,
} from '@all-in-one/ui';
import {
  API_BASE_URL,
  Assistant,
  AuthStore,
  detectGrowthClient,
  PageRefresh,
  PushSettings,
} from '@all-in-one/web/shared';
import {
  availableMobileNavSections,
  isLearnkitViewId,
  resolveMobileNavSections,
  type AssistantContext,
  type BillingAccessState,
  type InAppNotification,
  type TelegramStatus,
} from '@all-in-one/shared/schemas';
import { sectionIcons, sections } from './section-navigation';
import { Pwa } from './pwa';
import { AiPaywall } from './billing/ai-paywall';
import {
  lucideCrown,
  lucideDownload,
  lucideHouse,
  lucideLayoutGrid,
  lucideLogOut,
  lucideUserRound,
  lucideSparkles,
} from '@ng-icons/lucide';

/** A flashcard review session. */
const STUDY_URL = /^\/english\/(?:deck\/[^/?#]+\/)?study(?:[?#]|$)/;

/** An active LearnKit course or Playground viewer where LearnKit owns the screen and tutor bar. */
export function isLearnkitCourseUrl(rawUrl: string): boolean {
  const [path, rest = ''] = rawUrl.split('?');
  if (path !== '/learnkit' && path !== '/learnkit/') return false;
  const query = rest.split('#')[0] ?? '';
  return isLearnkitViewId(new URLSearchParams(query).get('course'));
}
/** Device-local: the Telegram stand-in for this push prompt was closed here. */
const TELEGRAM_FALLBACK_HIDDEN = 'aio:telegram-fallback-hidden:';

/** The trial reminder appears in the header this many days before it ends. */
const TRIAL_NOTICE_DAYS = 3;

/** Signed-in layout: shell with the applets in the navigation. */
@Component({
  selector: 'customer-layout',
  imports: [
    RouterLink,
    AioAppShell,
    AioButton,
    AioIcon,
    AioSkeleton,
    Assistant,
    RouterOutlet,
    AioSkeletonLines,
    AioInAppNotificationHost,
    AioTranslate,
    AioPullRefresh,
  ],
  providers: [
    AioInAppNotifications,
    provideIcons({
      ...sectionIcons,
      lucideCrown,
      lucideDownload,
      lucideHouse,
      lucideLayoutGrid,
      lucideLogOut,
      lucideUserRound,
      lucideSparkles,
    }),
  ],
  template: `
    <aio-app-shell
      appName="Poshtetgarm"
      [navItems]="navigation()"
      [mobileNavItems]="mobileNavigation()"
      [language]="english() ? 'en' : 'fa'"
      [hideBottomNav]="learnkitCourse()"
    >
      <aio-in-app-notifications [suspended]="paywall.open()" />
      @if (!studySession() && !learnkitCourse()) {
        <web-assistant
          aioShellBottomAction
          docked
          floating
          class="flex shrink-0"
          [context]="assistantContext()"
        />
      }
      @if (pwa.installAvailable()) {
        <button
          aioShellActions
          aioBtn
          variant="ghost"
          class="size-11 sm:w-auto"
          [attr.aria-label]="(english() ? 'Install' : 'نصب') | aioTranslate"
          (click)="pwa.install()"
        >
          <aio-icon name="lucideDownload" size="sm" />
          <span class="hidden sm:inline">{{
            (english() ? 'Install' : 'نصب') | aioTranslate
          }}</span>
        </button>
      }
      @if (upgrade(); as label) {
        <a
          aioShellActions
          aioBtn
          variant="outline"
          class="h-11 min-w-11 px-3"
          routerLink="/billing"
          [attr.aria-label]="label | aioTranslate: upgradeValues()"
        >
          <aio-icon name="lucideCrown" size="sm" />
          <span class="hidden sm:inline" aria-hidden="true">{{
            label | aioTranslate: upgradeValues()
          }}</span>
        </a>
      }
      <a
        aioShellActions
        aioBtn
        variant="ghost"
        size="icon"
        class="size-11"
        routerLink="/account"
        [attr.aria-label]="
          (english() ? 'Account' : 'حساب کاربری') | aioTranslate
        "
      >
        <aio-icon name="lucideUserRound" size="sm" />
      </a>
      <button
        aioShellActions
        aioBtn
        variant="ghost"
        class="size-11 md:w-auto"
        [attr.aria-label]="
          (english() ? 'Sign out' : 'خروج از حساب') | aioTranslate
        "
        (click)="logout()"
      >
        <aio-icon name="lucideLogOut" size="sm" />
        <span class="hidden md:inline">{{
          (english() ? 'Sign out' : 'خروج') | aioTranslate
        }}</span>
      </button>
      @if (pendingRoute(); as route) {
        <div
          class="aio-route-loading aio-applet-layout"
          role="status"
          [attr.aria-label]="
            (english() ? 'Loading page' : 'در حال دریافت صفحه') | aioTranslate
          "
          aria-busy="true"
        >
          <div
            class="aio-route-heading-placeholder"
            aria-hidden="true"
            aioSkeletonLines
            [lines]="[
              'h-9 w-3/4 max-w-sm rounded-xl',
              'h-5 w-1/2 max-w-xs rounded-lg',
            ]"
          ></div>
          <div
            aioSkeleton
            class="h-16 w-full rounded-2xl"
            aria-hidden="true"
          ></div>
          <div
            class="grid gap-5 sm:grid-cols-2"
            aria-hidden="true"
            aioSkeletonLines
            [lines]="[
              'h-64 rounded-3xl sm:col-span-2',
              'h-32 rounded-2xl',
              'h-32 rounded-2xl',
            ]"
          ></div>
        </div>
      }
      <!-- Pull down at the top to reload the page's data: the outlet is recreated, the shell stays. -->
      <aio-pull-refresh
        [disabled]="studySession() || learnkitCourse()"
        [label]="english() ? 'Refreshing' : 'در حال تازه‌سازی'"
        (refresh)="reloadPage()"
      >
        <!-- The applets paint their own ambient light; the other pages get the brand's. -->
        <div
          class="aio-route-content"
          [class.hidden]="!!pendingRoute()"
          [class.lx-stage]="assistantContext() === 'home'"
          [class.lx-brand]="assistantContext() === 'home'"
        >
          <!-- Recreated by pull-to-refresh and after the assistant changed data (PageRefresh). -->
          @for (key of [pageRefresh.version()]; track key) {
            <router-outlet />
          }
        </div>
      </aio-pull-refresh>
    </aio-app-shell>
  `,
})
export class Layout {
  protected readonly locale = inject(AioLocale);

  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  protected readonly pwa = inject(Pwa);
  /** Pull-to-refresh and the assistant recreate the routed page so its resources load again. */
  protected readonly pageRefresh = inject(PageRefresh);
  protected reloadPage(): void {
    this.pageRefresh.refresh();
  }
  protected readonly pendingRoute = toSignal(
    this.router.events.pipe(
      filter(
        (event) =>
          event instanceof NavigationStart ||
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError ||
          event instanceof NavigationSkipped,
      ),
      map((event) => (event instanceof NavigationStart ? event.url : null)),
    ),
    { initialValue: null },
  );
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  /** A flashcard review keeps its answer and rating buttons at the bottom, where the assistant button would cover them. */
  protected readonly studySession = computed(() => STUDY_URL.test(this.url()));
  /** Active LearnKit course/Playground hides mobile bottom nav so the tutor section stays unobstructed. */
  protected readonly learnkitCourse = computed(() =>
    isLearnkitCourseUrl(this.url()),
  );
  /** The assistant focuses on the applet the user is in. */
  protected readonly assistantContext = computed<AssistantContext>(() => {
    const first = this.url().split(/[/?#]/)[1];
    if (first === 'noche' && this.availableSections().includes('noche')) {
      return 'noche';
    }
    return first === 'planner' ||
      first === 'health' ||
      first === 'english' ||
      first === 'expenses'
      ? first
      : 'home';
  });

  private readonly homeItem: AioNavItem = {
    label: 'خانه',
    icon: 'lucideHouse',
    link: '/',
    exact: true,
  };
  private readonly availableSections = computed(() => {
    const user = this.auth.user();
    return availableMobileNavSections(
      user?.enabledApplets,
      user?.role,
      user?.nocheAvailable,
    );
  });
  protected readonly navigation = computed(() => [
    this.homeItem,
    ...sections.filter((section) =>
      this.availableSections().includes(section.key),
    ),
  ]);
  protected readonly mobileNavigation = computed(() => {
    const shortcuts = resolveMobileNavSections(
      this.auth.user()?.mobileNavSections,
      this.availableSections(),
    );
    return [
      this.homeItem,
      ...sections.filter((section) => shortcuts.includes(section.key)),
      { label: 'بخش‌ها', icon: 'lucideLayoutGrid', link: '/sections' },
    ];
  });

  protected readonly english = this.locale.english;
  private readonly api = inject(API_BASE_URL);
  private readonly access = httpResource<BillingAccessState>(
    () => `${this.api}/billing/access`,
  );
  /** Whole days of trial left, counting today; null when not on a trial. */
  private readonly trialDays = computed(() => {
    if (!this.access.hasValue()) return null;
    const { tier, trialUntil, aiUntil } = this.access.value();
    if (tier !== 'trial' || !trialUntil) return null;
    // A week queued after the trial (directives 108, 121) means AI does not stop when it ends.
    if (aiUntil && aiUntil > trialUntil) return null;
    return Math.max(
      1,
      Math.ceil((Date.parse(trialUntil) - Date.now()) / 86_400_000),
    );
  });
  /** A way to the plans before the paywall: on the free tier, or near the trial's end. */
  protected readonly upgrade = computed(() => {
    if (!this.access.hasValue()) return null;
    if (this.access.value().tier === 'free') return 'دیدن پلن‌ها';
    const days = this.trialDays();
    if (days === null || days > TRIAL_NOTICE_DAYS) return null;
    return days === 1 ? 'آخرین روز آزمایشی' : '{0} روز آزمایشی مانده';
  });
  protected readonly upgradeValues = computed(() => [
    this.locale.number(this.trialDays() ?? 0),
  ]);
  protected readonly paywall = inject(AiPaywall);
  private readonly inApp = inject(AioInAppNotifications);
  private readonly browserReady = signal(false);
  private readonly http = inject(HttpClient);
  private readonly notices = httpResource<InAppNotification[]>(() => {
    if (!this.browserReady()) return undefined;
    const directApk =
      typeof window !== 'undefined' &&
      detectGrowthClient({
        userAgent: navigator.userAgent,
        nativeBridge: 'PoshtetgarmNativePush' in window,
        standalone: false,
      }) === 'direct_apk';
    return directApk
      ? `${this.api}/in-app-notifications?client=direct_apk`
      : `${this.api}/in-app-notifications`;
  });

  private readonly push = inject(PushSettings);
  /** Push works in the Android/macOS app, a desktop browser and an installed iPhone PWA, not in an iPhone tab. */
  private canPush(): boolean {
    if (!this.push.supported) return false;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone =
      matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return !ios || standalone;
  }

  constructor() {
    const stop = new AbortController();
    inject(DestroyRef).onDestroy(() => stop.abort());
    let recorded = '';
    let pending = false;
    let retryAfter = 0;
    const record = () => {
      const user = this.auth.user();
      if (!user || document.visibilityState !== 'visible' || pending) return;
      const language = this.locale.language();
      const day = new Date().toLocaleDateString('en-CA', {
        timeZone: 'Asia/Tehran',
      });
      const key = `${user.id}:${day}:${language}`;
      if (key === recorded || Date.now() < retryAfter) return;
      pending = true;
      void firstValueFrom(
        this.http.post(`${this.api}/push/comeback-activity`, { language }),
      )
        .then(() => {
          recorded = key;
        })
        .catch(() => {
          retryAfter = Date.now() + 60_000;
        })
        .finally(() => {
          pending = false;
        });
    };
    afterNextRender(() => {
      this.browserReady.set(true);
      for (const event of ['visibilitychange', 'pointerdown', 'keydown'])
        document.addEventListener(event, record, {
          signal: stop.signal,
          capture: true,
        });
      window.addEventListener(
        'online',
        () => {
          retryAfter = 0;
          record();
        },
        { signal: stop.signal },
      );
    });
    effect(() => {
      if (this.browserReady()) record();
    });
    const seen = new Set<string>();
    let previousNotices = new Set<string>();
    effect(() => {
      if (!this.notices.hasValue()) return;
      const live = new Set(this.notices.value().map((notice) => notice.id));
      for (const id of previousNotices) {
        if (!live.has(id)) this.inApp.remove(id);
      }
      previousNotices = live;
      for (const { widget, ...notice } of this.notices.value()) {
        if (seen.has(notice.id)) continue;
        seen.add(notice.id);
        // A reminders prompt is useless where this device cannot get them (an iPhone browser tab). The English
        // review reminder can still go to Telegram, so only that one stays, with the Telegram option.
        const unsupported = widget?.kind === 'push' && !this.canPush();
        if (
          unsupported &&
          (!widget.data?.['review'] || this.telegramFallbackHidden(notice.id))
        )
          continue;
        const enqueue = (
          embedded?: AioInAppNotification['widget'],
          message: AioInAppNotification['message'] = notice.message,
        ) =>
          this.inApp.enqueue({
            ...notice,
            message,
            widget: embedded,
            actions: notice.actions.map((action) => ({
              ...action,
              run: () => {
                if (action.url.startsWith('/'))
                  void this.router.navigateByUrl(action.url);
                // Inside the Android shell a new window may never open; a plain navigation is handed to the
                // store app or the browser by the shell (it never loads outside links in the WebView).
                else if (
                  /PoshtetgarmStore\/|PoshtetgarmApp\//.test(
                    navigator.userAgent,
                  ) ||
                  'PoshtetgarmNativePush' in window
                )
                  window.location.assign(action.url);
                else window.open(action.url, '_blank', 'noopener,noreferrer');
              },
            })),
            onDismiss: () => {
              // The stand-in is not the push prompt: dismissing that on the server would also remove it from a
              // device that can get notifications (the same account in the installed iPhone app).
              if (unsupported) {
                this.hideTelegramFallback(notice.id);
                return;
              }
              this.http
                .post(
                  `${this.api}/in-app-notifications/${notice.id}/dismiss`,
                  {},
                )
                .subscribe({ error: () => undefined });
            },
          });
        if (unsupported) void this.offerTelegramInstead(enqueue);
        else if (!widget) enqueue();
        // The prompt widgets (forms for the hard steps) load only when a prompt arrives.
        else
          void import('./prompts/prompt-registry').then(
            ({ promptWidget }) =>
              enqueue(promptWidget(widget.kind, widget.data)),
            () => undefined,
          );
      }
    });
    effect(() => {
      if (this.inApp.checkRequests()) untracked(() => this.notices.reload());
    });
    // A payment or reward changes access on the billing page; refresh the header after leaving it.
    let previous = this.url();
    effect(() => {
      const url = this.url();
      if (previous.startsWith('/billing') && !url.startsWith('/billing')) {
        this.access.reload();
        this.notices.reload();
      }
      // A review left before its last card also counts: its reminder sheet should not wait for the next visit.
      if (STUDY_URL.test(previous) && !STUDY_URL.test(url))
        untracked(() => this.notices.reload());
      previous = url;
    });
  }

  private telegramFallbackHidden(id: string): boolean {
    try {
      return localStorage.getItem(TELEGRAM_FALLBACK_HIDDEN + id) !== null;
    } catch {
      return false;
    }
  }

  private hideTelegramFallback(id: string): void {
    try {
      localStorage.setItem(TELEGRAM_FALLBACK_HIDDEN + id, '1');
    } catch {
      /* Without storage it stays hidden for this visit only. */
    }
  }

  /** Shown only when there is something to offer: never without the bot or once linked. */
  private async offerTelegramInstead(
    enqueue: (
      widget: AioInAppNotification['widget'],
      message: AioInAppNotification['message'],
    ) => void,
  ) {
    try {
      const status = await firstValueFrom(
        this.http.get<TelegramStatus>(`${this.api}/telegram/status`),
      );
      if (!status.available || status.linked) return;
      const { telegramReminderWidget } =
        await import('./prompts/prompt-registry');
      enqueue(telegramReminderWidget, {
        fa: 'اعلان روی این دستگاه در دسترس نیست، ولی می‌توانی یادآور مرور را در تلگرام بگیری.',
        en: 'Notifications are not available on this device, but you can get your review reminder in Telegram.',
      });
    } catch {
      /* The prompt stays pending for a later visit. */
    }
  }

  protected async logout() {
    await this.auth.logout();
    await this.router.navigate(['/login']);
  }
}
