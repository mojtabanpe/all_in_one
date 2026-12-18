import { Component, inject, signal } from '@angular/core';
import { AioBtn, AioFormField, AioInput, AioTranslate } from '@all-in-one/ui';

import type { MediaItem, NotebookEntry } from '../data/notebooks';
import {
  NOTEBOOKS,
  PLACEHOLDER_AUDIO_ID,
  PLACEHOLDER_VIDEO_ID,
} from '../data/notebooks';

/**
 * Hidden admin media section: audio/video files from Google Drive folder
 * 1mTmpKSODezx4LzoKb_JpDkmzZdc9zMo1.
 *
 * Visible only to the signed-in user whose email is exactly `memnpe@gmail.com`;
 * every other account renders nothing and no nav link exists, so the section
 * stays off both the admin navigation and the public site.
 *
 * The page itself does not call any API. The file list is static in
 * `../data/notebooks.ts`, currently placeholder Drive IDs until the owner
 * supplies real file IDs; each item renders a standard `<audio>`/`<video>`
 * player plus a minimal "edit link" form that keeps pasted links in memory
 * only and discards them when the page unloads.
 */
@Component({
  selector: 'admin-notebooks',
  imports: [AioBtn, AioFormField, AioInput, AioTranslate],
})
export class NotebooksPage {
  private readonly auth = inject(AuthStore);

  /** True only when the signed-in user is memnpe@gmail.com. */
  readonly canOpen = signal(false);

  /** In-memory copy of the media list, mutated by "edit link" saves. */
  readonly entries = signal<NotebookEntry[]>([]);

  /** Per-item draft Drive links keyed by `entryId|type`. */
  readonly drafts = signal<Record<string, string>>({});

  /** Set of entries whose edit form is currently open. */
  private readonly openEntries = new Set<string>();

  protected onInit(): void {
    this.auth.load().then(() => {
      const user = this.auth.user();
      this.canOpen.set(Boolean(user && user.email === 'memnpe@gmail.com'));
      if (this.canOpen()) this.entries.next(NOTEBOOKS.map((entry) => ({ ...entry })));
    });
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
  protected displayUrl(
    entry: NotebookEntry,
    type: 'audio' | 'video',
  ): string {
    const draft = this.drafts()[this.keyFor(entry.id, type)] ?? '';
    if (draft) return draft;
    for (const m of entry.media) {
      if (m.type === type) return m.url;
    }
    return `drive.google.com/file/v/${entry.id}/${type}`;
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
    if (!notebook || !notebook.media) return;

    const key = this.keyFor(entryId, type);
    const draft = this.drafts()[key];
    const media = [...(notebook.media ?? [])];

    // A just-pasted draft is the source of truth: replace the item's matching
    // media URL with it, or add a new media entry when that type is missing.
    if (!draft) return;
    const existing = media.find((m) => m.type === type);
    if (existing) existing.url = draft;
    else media.push({ type, url: draft });
    notebook.media = media;

    this.entries.next(this.entries().map((n) => n.id === entryId ? { ...n } : n));
    this.drafts.next(this.clearDraftKey(key));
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
    this.drafts.next({
      ...this.drafts(),
      [this.keyFor(entryId, type)]: value,
    });
  }

  /** Returns a new drafts record without the given key. */
  private clearDraftKey(key: string): Record<string, string> {
    const next = { ...this.drafts() };
    delete next[key];
    return next;
  }

  @template({})
  <ng-container *ngIf="canOpen()">
    <div class="grid gap-4 sm:gap-5 sm:grid-cols-2">
      <!-- One media player per Drive file: standard HTML audio/video elements. -->
      <article
        *ngFor="let entry of entries(); i as idx"
        class="glass rounded-xl border p-4 flex flex-col gap-3"
      >
        <div class="flex items-center justify-between">
          <!-- Entry title; id stays visible only in the form field labels. -->
          <h3 class="text-lg font-semibold text-[#e88329]">{{ entry.title }}</h3>

          <!-- Edit link: opens the paste form below, then saves into memory. -->
          <button
            *ngIf="entry.media.length > 0"
            aioBtn
            variant="ghost"
            size="sm"
            [attr.aria-label]="'دستراری لینک'" | aioTranslate
            (click)="toggleEntry(entry.id)"
          >لینک</button>
        </div>

        <div class="flex flex-col gap-3">
          <figure *ngFor="let m of entry.media; i as idx" class="rounded-lg bg-black/60 p-2">
            <figcaption
              class="text-xs font-semibold text-[#e88329] mb-1"
              dir="ltr"
            ><span [label]="typeLabel(m)" | aioTranslate></span></figcaption>

            <video
              *ngIf="m.type === 'video'"
              controls
              playsinline
              object-fit="fill"
              [src]="displayUrl(entry, m)"
            ></video>

            <audio
              *ngIf="m.type === 'audio'"
              controls
              [src]="displayUrl(entry, m)"
            ></audio>

            <p *ngIf="isPlaceholder(displayUrl(entry, m))" class="text-xs mt-1">
              <span [label]="'Drive ID still a placeholder: real file IDs are not yet supplied.'" | aioTranslate></span>
            </p>
          </figure>

          <!-- Minimal link paste form (visible only while editing). -->
          <form
            *ngIf="showEdit(entry.id)"
            class="bg-[#f5f5f5] rounded p-3 flex flex-col gap-2"
          >
            <aio-form-field [label]="'لینک صوتی'" | aioTranslate controlId="notebook-01-audio">
              <input
                aioInput
                type="url"
                readonly
                [value]="displayUrl(entry, 'audio')"
              />
            </aio-form-field>
            <!-- Paste the current audio Drive link; every keystroke/paste writes a draft. -->
            <aio-form-field [label]="'لینک جدید صوتی'" | aioTranslate controlId="notebook-01-audio-paste">
              <input
                aioInput
                type="url"
                placeholder="drive.google.com/file/v/..."
                (input)="setDraft(entry.id, 'audio', $event.target.value)"
                (paste)="setDraft(entry.id, 'audio', $event.target.value)"
              />
            </aio-form-field>
            <button
              aioBtn
              type="button"
              (click)="applyDraft(entry.id, 'audio')"
              [disabled]="!hasDraft(entry.id, 'audio')"
              aria-label="ذخیره لینک صوتی"
            >ذخیره لینک صوتی</button>

            <aio-form-field [label]="'لینک ویدیو'" | aioTranslate controlId="notebook-01-video">
              <input
                aioInput
                type="url"
                readonly
                [value]="displayUrl(entry, 'video')"
              />
            </aio-form-field>
            <!-- Paste the current video Drive link; every keystroke/paste writes a draft. -->
            <aio-form-field [label]="'لینک جدید ویدیو'" | aioTranslate controlId="notebook-01-video-paste">
              <input
                aioInput
                type="url"
                placeholder="drive.google.com/file/v/..."
                (input)="setDraft(entry.id, 'video', $event.target.value)"
                (paste)="setDraft(entry.id, 'video', $event.target.value)"
              />
            </aio-form-field>
            <button
              aioBtn
              type="button"
              (click)="applyDraft(entry.id, 'video')"
              [disabled]="!hasDraft(entry.id, 'video')"
              aria-label="ذخیره لینک ویدیو"
            >ذخیره لینک ویدیو</button>
          </form>
        </div>
      </article>
    </div>
  </ng-container>

</template>
