import { DOCUMENT } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { lucideExternalLink } from '@ng-icons/lucide';
import {
  AioButton,
  AioDialog,
  AioDialogActions,
  AioDialogBody,
  AioIcon,
  AioSpinner,
  AioTranslate,
  provideIcons,
} from '@all-in-one/ui';

/**
 * Store sites whose pages are known to render inside a frame. Alibaba refuses framing
 * (blank frame, PG-044 QA) and Torob is unverified, so both open in a new tab instead.
 */
const PREVIEW_HOSTS = ['digikala.com'];

/** The URL when it is an https page on a known store, else null (never frame anything else). */
export function previewableUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    return PREVIEW_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export interface NochePreviewTarget {
  title: string;
  url: string;
}

/**
 * In-app store preview, only when the user asks for it: a bottom sheet on phones and a modal on larger
 * screens (aio-dialog picks). A store may refuse framing, so "open in a new tab" is always offered.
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
  providers: [provideIcons({ lucideExternalLink })],
  template: `
    <aio-dialog
      [(open)]="open"
      [title]="target()?.title ?? ''"
      [description]="
        'اگر صفحه بالا نیامد، آن را در تب جدید باز کن.' | aioTranslate
      "
      contentClass="applet-noche sm:max-w-4xl"
    >
      <ng-template aioDialogBody>
        @if (frameUrl(); as src) {
          <div
            class="relative h-[65dvh] w-full overflow-hidden rounded-xl border border-border bg-muted/40 sm:h-[70vh]"
          >
            @if (!loaded()) {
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
              (load)="markLoaded()"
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
  private readonly win = inject(DOCUMENT).defaultView;
  /** True while our own history entry for the open sheet is on top (PG-051). */
  private historyPushed = false;

  readonly open = model(false);
  readonly target = input<NochePreviewTarget | null>(null);
  private readonly url = computed(() => previewableUrl(this.target()?.url));
  private readonly loadedUrl = signal<string | null>(null);
  protected readonly loaded = computed(
    () => !!this.url() && this.loadedUrl() === this.url(),
  );

  protected readonly frameUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.url();
    // Safe: only https pages on the allow-listed store hosts above reach the frame.
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });

  constructor() {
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
    inject(DestroyRef).onDestroy(() => {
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

  protected markLoaded(): void {
    this.loadedUrl.set(this.url());
  }
}
