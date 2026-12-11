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
import { API_BASE_URL } from '@all-in-one/web/shared';

export { nochePreviewUrl as previewableUrl };

export interface NochePreviewTarget {
  title: string;
  url: string;
}

export type NocheIframeFailureReason =
  | NochePreviewBlockReason
  | 'frame-error'
  | 'blank'
  | 'timeout'
  | 'user-reported';

/** How long to wait for the frame's `load` event before flagging it as stuck. */
export const NOCHE_PREVIEW_TIMEOUT_MS = 10_000;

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
        }
        @if (frameUrl(); as src) {
          <div
            class="relative h-[65dvh] w-full overflow-hidden rounded-xl border border-border bg-muted/40 sm:h-[70vh]"
          >
            @if (!loaded() && !failureReason()) {
              <div
                class="absolute inset-0 flex items-center justify-center"
                aria-hidden="true"
              >
                <aio-spinner />
              </div>
            }
            <iframe
              class="relative size-full bg-background"
              data-testid="noche-preview-frame"
              [src]="src"
              [title]="target()?.title ?? ''"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              referrerpolicy="no-referrer"
              loading="lazy"
              (load)="markLoaded($event)"
              (error)="markError()"
            ></iframe>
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
        @if (url() && !failureReason()) {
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
        @if (target(); as t) {
          <a
            aioBtn
            class="min-h-11 gap-2"
            [href]="t.url"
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
  private readonly errorHandler = inject(ErrorHandler);
  private readonly win = inject(DOCUMENT).defaultView;
  /** True while our own history entry for the open sheet is on top (PG-051). */
  private historyPushed = false;
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly reportedKeys = new Set<string>();

  readonly open = model(false);
  readonly target = input<NochePreviewTarget | null>(null);
  protected readonly url = computed(() => nochePreviewUrl(this.target()?.url));
  private readonly host = computed(() => nochePreviewHost(this.target()?.url));
  private readonly loadedUrl = signal<string | null>(null);
  protected readonly failureReason = signal<NocheIframeFailureReason | null>(
    null,
  );
  protected readonly loaded = computed(
    () => !!this.url() && this.loadedUrl() === this.url(),
  );

  protected readonly failureMessage = computed<string | null>(() => {
    switch (this.failureReason()) {
      case 'x-frame-options':
      case 'csp-frame-ancestors':
        return 'این سایت اجازهٔ نمایش درون برنامه را نمی‌دهد و گزارش خطای آن ثبت شد. از دکمهٔ «باز کردن در تب جدید» استفاده کن.';
      case 'frame-error':
      case 'blank':
      case 'timeout':
        return 'صفحه در کادر بارگیری نشد و به سامانهٔ خطا گزارش شد. از دکمهٔ «باز کردن در تب جدید» استفاده کن.';
      case 'user-reported':
        return 'گزارش باز نشدن این صفحه ثبت شد. از دکمهٔ «باز کردن در تب جدید» استفاده کن.';
      default:
        return null;
    }
  });

  protected readonly frameUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.url();
    // Safe: only https pages on the allow-listed Noocheh hosts reach the frame.
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Check framing headers + start a load-timeout watchdog whenever the preview opens on a URL.
    effect((onCleanup) => {
      const open = this.open();
      const url = this.url();
      const host = this.host();
      untracked(() => {
        this.clearLoadTimer();
        this.failureReason.set(null);
      });
      if (!open || !url || !host) return;

      const sub = this.http
        .post<NochePreviewCheckResult>(`${this.api}/noche/preview-check`, {
          url,
        })
        .subscribe({
          next: (res) => {
            if (!res.frameable && res.reason) {
              this.clearLoadTimer();
              this.failureReason.set(res.reason);
              this.reportFailure(url, res.host || host, res.reason, res.detail);
            }
          },
          error: () => {
            // Probe errors must never break the preview; client-side checks still run.
          },
        });

      const timer = setTimeout(() => {
        this.loadTimer = null;
        if (!this.open() || this.url() !== url) return;
        if (this.loaded() || this.failureReason()) return;
        this.failureReason.set('timeout');
        this.reportFailure(url, host, 'timeout');
      }, NOCHE_PREVIEW_TIMEOUT_MS);
      this.loadTimer = timer;

      onCleanup(() => {
        sub.unsubscribe();
        if (this.loadTimer === timer) {
          clearTimeout(timer);
          this.loadTimer = null;
        }
      });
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

  protected markLoaded(event: Event): void {
    const url = this.url();
    const host = this.host();
    this.loadedUrl.set(url);
    this.clearLoadTimer();
    if (!url || !host || this.failureReason()) return;

    // Cross-origin frames throw SecurityError on contentDocument access (normal). A readable
    // empty/about:blank document means the browser or WebView refused to load the site.
    const frame = event.target as HTMLIFrameElement | null;
    try {
      const doc = frame?.contentDocument;
      if (
        doc &&
        (doc.URL === 'about:blank' ||
          (doc.body &&
            doc.body.childElementCount === 0 &&
            !doc.body.textContent?.trim()))
      ) {
        this.failureReason.set('blank');
        this.reportFailure(url, host, 'blank');
      }
    } catch {
      // Cross-origin frame loaded: cannot inspect DOM.
    }
  }

  protected markError(): void {
    const url = this.url();
    const host = this.host();
    this.clearLoadTimer();
    if (!url || !host) return;
    this.failureReason.set('frame-error');
    this.reportFailure(url, host, 'frame-error');
  }

  protected reportBroken(): void {
    const url = this.url();
    const host = this.host();
    this.clearLoadTimer();
    if (!url || !host) return;
    this.failureReason.set('user-reported');
    this.reportFailure(url, host, 'user-reported');
    aioToast.info('گزارش باز نشدن ثبت شد.');
  }

  /** Sends a grouped `NocheIframeError: <host> (<reason>)` through `ErrorMonitor` to GlitchTip. */
  private reportFailure(
    url: string,
    host: string,
    reason: NocheIframeFailureReason,
    detail?: string,
  ): void {
    const key = `${url}|${reason}`;
    if (this.reportedKeys.has(key)) return;
    this.reportedKeys.add(key);
    const err = new Error(`${host} (${reason})`);
    err.name = 'NocheIframeError';
    if (detail) {
      err.stack = `NocheIframeError: ${host} (${reason})\n  detail: ${detail}`;
    }
    this.errorHandler.handleError(err);
  }
}
