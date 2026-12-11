import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  ErrorHandler,
  inject,
  input,
  model,
  signal,
  untracked,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import {
  lucideAlertTriangle,
  lucideExternalLink,
  lucideFlag,
} from '@ng-icons/lucide';
import {
  type NochePreviewBlockReason,
  type NochePreviewCheckResult,
  nochePreviewHost,
  nochePreviewUrl,
} from '@all-in-one/shared/schemas';
import {
  AioButton,
  AioDialog,
  AioDialogActions,
  AioDialogBody,
  AioIcon,
  AioSpinner,
  aioToast,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';
import { API_BASE_URL, AuthStore } from '@all-in-one/web/shared';

export { nochePreviewUrl as previewableUrl };

export interface NochePreviewTarget {
  title: string;
  url: string;
}

export type NocheIframeFailureReason =
  | NochePreviewBlockReason
  | 'known-frame-block'
  | 'frame-error'
  | 'blank'
  | 'timeout'
  | 'user-reported';

type NocheProbeUnknownReason = Extract<
  NochePreviewCheckResult,
  { status: 'unknown' }
>['reason'];

/** How long to wait for the frame's `load` event before flagging it as stuck. */
export const NOCHE_PREVIEW_TIMEOUT_MS = 10_000;
const PREVIEW_CHECK_TIMEOUT_MS = 6_500;

/**
 * In-app store preview for all Noocheh sources (PG-053): a bottom sheet on phones and a modal on
 * larger screens (`aio-dialog` picks). Detects framing blocks and load failures (via header probe,
 * iframe error/blank/timeout checks, and a user report action) and reports them through
 * `ErrorHandler` (`ErrorMonitor` -> GlitchTip) grouped by host and reason.
 */
@Component({
  selector: 'customer-noche-preview',
  imports: [
    AioButton,
    AioDialog,
    AioDialogActions,
    AioDialogBody,
    AioIcon,
    AioSpinner,
    AioTranslate,
  ],
  providers: [
    provideIcons({ lucideAlertTriangle, lucideExternalLink, lucideFlag }),
  ],
  template: `
    <aio-dialog
      [(open)]="open"
      [title]="target()?.title ?? ''"
      [description]="
        'اگر صفحه بالا نیامد، گزارش بده یا آن را در تب جدید باز کن.'
          | aioTranslate
      "
      contentClass="applet-noche sm:max-w-4xl"
    >
      <ng-template aioDialogBody>
        @if (failureMessage(); as msg) {
          <div
            class="mb-2 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
            role="status"
            data-testid="noche-preview-blocked"
          >
            <aio-icon
              name="lucideAlertTriangle"
              size="sm"
              class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span>{{ msg | aioTranslate }}</span>
          </div>
        } @else if (previewUnverified()) {
          <p
            class="mb-2 text-xs text-muted-foreground"
            role="status"
            data-testid="noche-preview-unverified"
          >
            {{
              'باز شدن صفحه قابل بررسی نبود. اگر صفحه خالی است، گزارش بده یا در تب جدید باز کن.'
                | aioTranslate
            }}
          </p>
        }
        @if (frameUrl(); as src) {
          <div
            class="relative h-[65dvh] w-full overflow-hidden rounded-xl border border-border bg-muted/40 sm:h-[70vh]"
          >
            @if (!frameResponded()) {
              <div
                class="absolute inset-0 flex items-center justify-center"
                aria-hidden="true"
              >
                <aio-spinner />
              </div>
            }
            <iframe
              class="relative size-full bg-background"
              [class.invisible]="!frameResponded()"
              data-testid="noche-preview-frame"
              [src]="src"
              [title]="target()?.title ?? ''"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              referrerpolicy="no-referrer"
              (load)="markLoaded($event)"
              (error)="markError($event)"
            ></iframe>
          </div>
        } @else if (checkingHeaders()) {
          <div class="flex justify-center py-4" aria-hidden="true">
            <aio-spinner />
          </div>
        }
      </ng-template>
      <ng-template aioDialogActions>
        <button
          aioBtn
          type="button"
          variant="outline"
          class="min-h-11"
          (click)="open.set(false)"
        >
          {{ 'بستن' | aioTranslate }}
        </button>
        @if (frameUrl()) {
          <button
            aioBtn
            type="button"
            variant="outline"
            class="min-h-11 gap-2"
            data-testid="noche-preview-report"
            (click)="reportBroken()"
          >
            <aio-icon name="lucideFlag" size="sm" />
            <span>{{ 'صفحه باز نشد' | aioTranslate }}</span>
          </button>
        }
        @if (url(); as safeUrl) {
          <a
            aioBtn
            class="min-h-11 gap-2"
            [href]="safeUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            <aio-icon name="lucideExternalLink" size="sm" />
            <span>{{ 'باز کردن در تب جدید' | aioTranslate }}</span>
          </a>
        }
      </ng-template>
    </aio-dialog>
  `,
})
export class NochePreview {
  private readonly sanitizer = inject(DomSanitizer);
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly auth = inject(AuthStore);
  private readonly errorHandler = inject(ErrorHandler);
  private readonly win = inject(DOCUMENT).defaultView;
  /** True while our own history entry for the open sheet is on top (PG-051). */
  private historyPushed = false;
  private loadTimer: ReturnType<typeof setTimeout> | null = null;

  readonly open = model(false);
  readonly target = input<NochePreviewTarget | null>(null);
  protected readonly url = computed(() => nochePreviewUrl(this.target()?.url));
  private readonly host = computed(() => nochePreviewHost(this.target()?.url));
  private readonly admin = computed(() => this.auth.user()?.role === 'ADMIN');
  private readonly frameAttemptUrl = signal<string | null>(null);
  protected readonly frameResponded = signal(false);
  private readonly blankFrame = signal(false);
  private readonly probeUnknown = signal<NocheProbeUnknownReason | null>(null);
  protected readonly failureReason = signal<NocheIframeFailureReason | null>(
    null,
  );
  protected readonly previewUnverified = computed(
    () =>
      this.open() &&
      this.frameResponded() &&
      this.probeUnknown() !== null &&
      !this.failureReason(),
  );

  protected readonly failureMessage = computed<string | null>(() => {
    switch (this.failureReason()) {
      case 'x-frame-options':
      case 'csp-frame-ancestors':
      case 'known-frame-block':
        return 'این سایت اجازهٔ نمایش درون برنامه را نمی‌دهد. از دکمهٔ «باز کردن در تب جدید» استفاده کن.';
      case 'frame-error':
      case 'blank':
      case 'timeout':
        return 'صفحه در کادر بارگیری نشد. از دکمهٔ «باز کردن در تب جدید» استفاده کن.';
      case 'user-reported':
        return 'گزارش باز نشدن این صفحه ثبت شد. از دکمهٔ «باز کردن در تب جدید» استفاده کن.';
      default:
        return null;
    }
  });

  protected readonly frameUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.url();
    if (
      !this.open() ||
      !url ||
      this.frameAttemptUrl() !== url ||
      this.failureReason()
    )
      return null;
    // Safe: only https pages on the allow-listed Noocheh hosts reach the frame.
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });
  protected readonly checkingHeaders = computed(
    () =>
      this.open() &&
      this.url() &&
      this.admin() &&
      !this.frameUrl() &&
      !this.failureReason(),
  );

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Check framing headers before mounting the frame so a confirmed block never shows browser error UI.
    effect((onCleanup) => {
      const open = this.open();
      const url = this.url();
      const host = this.host();
      const isAdmin = this.admin();
      untracked(() => {
        this.clearLoadTimer();
        this.failureReason.set(null);
        this.frameAttemptUrl.set(null);
        this.frameResponded.set(false);
        this.blankFrame.set(false);
        this.probeUnknown.set(null);
      });
      if (!open || !url || !host) return;

      const finishCheck = (result?: NochePreviewCheckResult) => {
        if (!this.open() || this.url() !== url) return;
        if (result?.status === 'blocked') {
          this.fail(host, result.reason);
          return;
        }
        // Divar serves a restrictive framing policy. Show the link even if this session cannot probe it.
        if (host === 'divar.ir') {
          this.fail(host, 'known-frame-block');
          return;
        }
        if (result?.status === 'unknown') this.probeUnknown.set(result.reason);
        else if (isAdmin && !result) this.probeUnknown.set('unavailable');
        this.startFrame(url, host);
      };

      if (!isAdmin) {
        untracked(() => finishCheck());
        onCleanup(() => this.clearLoadTimer());
        return;
      }

      const sub = this.http
        .post<NochePreviewCheckResult>(
          `${this.api}/noche/preview-check`,
          { url },
          { timeout: PREVIEW_CHECK_TIMEOUT_MS },
        )
        .subscribe({
          next: (result) => untracked(() => finishCheck(result)),
          error: () => untracked(() => finishCheck()),
        });
      onCleanup(() => {
        sub.unsubscribe();
        this.clearLoadTimer();
      });
    });

    effect(() => {
      if (!this.previewUnverified()) return;
      const reason = this.probeUnknown();
      const host = this.host();
      if (host && reason) this.report('NocheIframeProbeError', host, reason);
    });

    // The phone's back gesture must close the sheet, not leave the Noche page (PG-051): an entry is
    // added while the sheet is open, and going back past it only closes the sheet.
    const win = this.win;
    if (!win?.history) return;
    const onPop = () => {
      if (!this.historyPushed) return;
      this.historyPushed = false;
      this.open.set(false);
    };
    win.addEventListener('popstate', onPop);
    destroyRef.onDestroy(() => {
      this.clearLoadTimer();
      win.removeEventListener('popstate', onPop);
      this.dropHistoryEntry();
    });
    effect(() => {
      const open = this.open();
      untracked(() => {
        if (open && !this.historyPushed) {
          win.history.pushState(
            { ...(win.history.state ?? {}), nochePreview: true },
            '',
          );
          this.historyPushed = true;
        } else if (!open) {
          this.dropHistoryEntry();
        }
      });
    });
  }

  /** Closed by a button or the backdrop: remove the entry so back works as before. */
  private dropHistoryEntry(): void {
    if (!this.historyPushed) return;
    this.historyPushed = false;
    if (this.win?.history.state?.nochePreview) this.win.history.back();
  }

  private clearLoadTimer(): void {
    if (this.loadTimer !== null) {
      clearTimeout(this.loadTimer);
      this.loadTimer = null;
    }
  }

  private startFrame(url: string, host: string): void {
    this.frameAttemptUrl.set(url);
    this.loadTimer = setTimeout(() => {
      this.loadTimer = null;
      if (!this.open() || this.url() !== url) return;
      if (this.frameResponded() || this.failureReason()) return;
      this.fail(host, this.blankFrame() ? 'blank' : 'timeout');
    }, NOCHE_PREVIEW_TIMEOUT_MS);
  }

  protected markLoaded(event: Event): void {
    const url = this.url();
    const frame = event.target as HTMLIFrameElement | null;
    if (!this.open() || !url || frame?.src !== url || this.failureReason())
      return;

    try {
      const doc = frame.contentDocument;
      if (
        doc &&
        (doc.URL === 'about:blank' ||
          (doc.body &&
            doc.body.childElementCount === 0 &&
            !doc.body.textContent?.trim()))
      ) {
        this.blankFrame.set(true);
        return;
      }
    } catch {
      // Both a cross-origin document and some browser error pages are unreadable.
    }
    // A load event stops the spinner. It cannot confirm that a cross-origin page rendered.
    this.frameResponded.set(true);
    this.clearLoadTimer();
  }

  protected markError(event: Event): void {
    const host = this.host();
    const frame = event.target as HTMLIFrameElement | null;
    if (
      this.open() &&
      host &&
      frame?.src === this.url() &&
      !this.failureReason()
    )
      this.fail(host, 'frame-error');
  }

  protected reportBroken(): void {
    const host = this.host();
    if (!this.open() || !host || this.failureReason()) return;
    this.fail(host, 'user-reported');
    aioToast.info('گزارش باز نشدن ثبت شد.');
  }

  private fail(host: string, reason: NocheIframeFailureReason): void {
    if (this.failureReason() === reason) return;
    this.clearLoadTimer();
    this.failureReason.set(reason);
    this.report('NocheIframeError', host, reason);
  }

  private report(
    name: 'NocheIframeError' | 'NocheIframeProbeError',
    host: string,
    reason: NocheIframeFailureReason | NocheProbeUnknownReason,
  ): void {
    const err = new Error(`${host} (${reason})`);
    err.name = name;
    err.stack = undefined;
    this.errorHandler.handleError(err);
  }
}
