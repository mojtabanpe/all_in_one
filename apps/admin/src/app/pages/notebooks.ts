import {
  Component,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import {
  AioButton,
  AioFormField,
  AioInput,
  AioTranslate,
} from '@all-in-one/ui';
import type { MediaItem, NotebookEntry } from '@all-in-one/shared/schemas';
import { NOTEBOOKS } from '@all-in-one/shared/schemas';
import { AuthStore } from '@all-in-one/web/shared';

/**
 * Hidden admin media section: audio/video files from Google Drive folder
 * 1mTmpKSODezx4LzoKb_JpDkmzZdc9zMo1.
 *
 * Visible only to the signed-in user whose email is exactly `memnpe@gmail.com`;
 * every other account renders nothing and no nav link exists, so the section
 * stays off both the admin navigation and the public site.
 *
 * The page itself does not call any API. The file list is static in the shared
 * `notebooks` data; each item renders Drive's own preview embed (an iframe on
 * the `/file/d/<id>/preview` URL) plus a minimal "edit link" form that keeps
 * pasted links in memory only and discards them when the page unloads.
 */
@Component({
  selector: 'admin-notebooks',
  imports: [AioButton, AioFormField, AioInput, AioTranslate],
  template: `
    @if (canOpen()) {
      <div class="grid gap-4 sm:grid-cols-2 sm:gap-5">
        <!-- One Drive preview embed per file: the /file/d/.../preview URL plays in an iframe. -->
        @for (entry of entries(); track entry.id) {
          <article class="glass flex flex-col gap-3 rounded-xl border p-4">
            <div class="flex items-center justify-between">
              <!-- Entry title; id stays visible only in the form field labels. -->
              <h3 class="text-lg font-semibold text-[#e88329]">
                {{ entry.title }}
              </h3>

              <!-- Edit link: opens the paste form below, then saves into memory. -->
              @if (entry.media.length > 0) {
                <button
                  aioBtn
                  variant="ghost"
                  size="sm"
                  [attr.aria-label]="'دسترسی لینک' | aioTranslate"
                  (click)="toggleEntry(entry.id)"
                >
                  {{ 'لینک' | aioTranslate }}
                </button>
              }
            </div>

            <div class="flex flex-col gap-3">
              @for (m of entry.media; track $index) {
                <figure class="rounded-lg bg-black/60 p-2">
                  <figcaption
                    class="mb-1 text-xs font-semibold text-[#e88329]"
                    dir="auto"
                  >
                    {{ m.label ? m.label : (typeLabel(m) | aioTranslate) }}
                  </figcaption>

                  <iframe
                    class="w-full rounded-md border-0"
                    [class.aspect-video]="m.type === 'video'"
                    [class.h-16]="m.type === 'audio'"
                    [src]="embedUrl(displayUrl(entry, m.type))"
                    [title]="m.label ?? typeLabel(m)"
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowfullscreen
                  ></iframe>

                  @if (isPlaceholder(displayUrl(entry, m.type))) {
                    <p class="mt-1 text-xs">
                      {{
                        'Drive ID still a placeholder: real file IDs are not yet supplied.'
                          | aioTranslate
                      }}
                    </p>
                  }
                </figure>
              }

              <!-- Minimal link paste form (visible only while editing). -->
              @if (showEdit(entry.id)) {
                <form
                  class="flex flex-col gap-2 rounded bg-[#f5f5f5] p-3"
                  (submit)="$event.preventDefault()"
                >
                  <aio-form-field
                    [label]="'لینک صوتی' | aioTranslate"
                    [controlId]="entry.id + '-audio'"
                  >
                    <input
                      aioInput
                      type="url"
                      readonly
                      [value]="displayUrl(entry, 'audio')"
                    />
                  </aio-form-field>
                  <!-- Paste the current audio Drive link; every keystroke/paste writes a draft. -->
                  <aio-form-field
                    [label]="'لینک جدید صوتی' | aioTranslate"
                    [controlId]="entry.id + '-audio-paste'"
                  >
                    <input
                      aioInput
                      type="url"
                      placeholder="drive.google.com/file/v/..."
                      (input)="
                        setDraft(entry.id, 'audio', $any($event.target).value)
                      "
                      (paste)="
                        setDraft(entry.id, 'audio', $any($event.target).value)
                      "
                    />
                  </aio-form-field>
                  <button
                    aioBtn
                    type="button"
                    (click)="applyDraft(entry.id, 'audio')"
                    [disabled]="!hasDraft(entry.id, 'audio')"
                    [attr.aria-label]="'ذخیره لینک صوتی' | aioTranslate"
                  >
                    {{ 'ذخیره لینک صوتی' | aioTranslate }}
                  </button>

                  <aio-form-field
                    [label]="'لینک ویدیو' | aioTranslate"
                    [controlId]="entry.id + '-video'"
                  >
                    <input
                      aioInput
                      type="url"
                      readonly
                      [value]="displayUrl(entry, 'video')"
                    />
                  </aio-form-field>
                  <!-- Paste the current video Drive link; every keystroke/paste writes a draft. -->
                  <aio-form-field
                    [label]="'لینک جدید ویدیو' | aioTranslate"
                    [controlId]="entry.id + '-video-paste'"
                  >
                    <input
                      aioInput
                      type="url"
                      placeholder="drive.google.com/file/v/..."
                      (input)="
                        setDraft(entry.id, 'video', $any($event.target).value)
                      "
                      (paste)="
                        setDraft(entry.id, 'video', $any($event.target).value)
                      "
                    />
                  </aio-form-field>
                  <button
                    aioBtn
                    type="button"
                    (click)="applyDraft(entry.id, 'video')"
                    [disabled]="!hasDraft(entry.id, 'video')"
                    [attr.aria-label]="'ذخیره لینک ویدیو' | aioTranslate"
                  >
                    {{ 'ذخیره لینک ویدیو' | aioTranslate }}
                  </button>
                </form>
              }
            </div>
          </article>
        }
      </div>
    }
  `,
})
export class NotebooksPage implements OnInit {
  private readonly auth = inject(AuthStore);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);

  /** True only when the signed-in user is memnpe@gmail.com. */
  readonly canOpen = signal(false);

  /** In-memory copy of the media list, mutated by "edit link" saves. */
  readonly entries = signal<NotebookEntry[]>([]);

  /** Per-item draft Drive links keyed by `entryId|type`. */
  readonly drafts = signal<Record<string, string>>({});

  /** Set of entries whose edit form is currently open. */
  private readonly openEntries = new Set<string>();

  constructor() {
    // Leaving the page discards every in-memory edit.
    this.destroyRef.onDestroy(() => {
      this.entries.set([]);
      this.drafts.set({});
      this.openEntries.clear();
    });
  }

  ngOnInit(): void {
    void this.auth.load().then(() => {
      const user = this.auth.user();
      const canOpen = Boolean(user && user.email === 'memnpe@gmail.com');
      this.canOpen.set(canOpen);
      if (canOpen) {
        this.entries.set(NOTEBOOKS.map((entry) => ({ ...entry })));
      }
    });
  }

  /** Sanitized Drive preview URL for the embed iframe. */
  protected embedUrl(url: string): SafeResourceUrl {
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }

  /** Key used to look up an item's draft link. */
  private keyFor(entryId: string, type: 'audio' | 'video'): string {
    return `${entryId}|${type}`;
  }

  /** Human label for one media entry. */
  protected typeLabel(m: MediaItem): string {
    return m.type === 'audio' ? 'صوتی' : 'ویدیو';
  }

  /** Effective URL for an item's media: the pending draft, else the stored URL. */
  protected displayUrl(entry: NotebookEntry, type: 'audio' | 'video'): string {
    const draft = this.drafts()[this.keyFor(entry.id, type)] ?? '';
    if (draft) return draft;
    return entry.media.find((m) => m.type === type)?.url ?? '';
  }

  /** True for a still-unresolved Drive ID in the source data. */
  protected isPlaceholder(url: string): boolean {
    return url.includes('PLACEHOLDER');
  }

  /** Is this entry's edit form open? */
  protected showEdit(entryId: string): boolean {
    return this.openEntries.has(entryId);
  }

  /** Toggle the edit form for an entry. */
  protected toggleEntry(entryId: string): void {
    if (this.openEntries.has(entryId)) this.openEntries.delete(entryId);
    else this.openEntries.add(entryId);
  }

  /** Save a pasted Drive link into the in-memory item and clear its draft. */
  protected applyDraft(entryId: string, type: 'audio' | 'video'): void {
    const notebook = this.entries().find((n) => n.id === entryId);
    if (!notebook) return;

    const key = this.keyFor(entryId, type);
    const draft = this.drafts()[key];
    if (!draft) return;

    // A just-pasted draft is the source of truth: replace the item's matching
    // media URL with it, or add a new media entry when that type is missing.
    const media = [...notebook.media];
    const existing = media.find((m) => m.type === type);
    if (existing) existing.url = draft;
    else media.push({ type, url: draft });
    notebook.media = media;

    this.entries.update((list) =>
      list.map((n) => (n.id === entryId ? { ...n } : n)),
    );
    this.drafts.update((drafts) => {
      const next = { ...drafts };
      delete next[key];
      return next;
    });
  }

  /** True when an edited link is stored as a pending draft. */
  protected hasDraft(entryId: string, type: 'audio' | 'video'): boolean {
    return Boolean(this.drafts()[this.keyFor(entryId, type)]);
  }

  /** Store a pasted Drive link as a draft for an item's media type. */
  protected setDraft(
    entryId: string,
    type: 'audio' | 'video',
    value: string,
  ): void {
    this.drafts.update((drafts) => ({
      ...drafts,
      [this.keyFor(entryId, type)]: value,
    }));
  }
}
