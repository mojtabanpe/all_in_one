import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { lucideAudioLines, lucidePlay } from '@ng-icons/lucide';
import { AioButton, AioIcon, AioTranslate, provideIcons } from '@all-in-one/ui';
import {
  NOTEBOOKS,
  notebookStreamUrl,
  type MediaItem,
} from '@all-in-one/shared/schemas';

/**
 * Private media gallery inside the customer app, for the owner's test
 * (route is ADMIN-guarded). Native <video>/<audio> players stream the
 * public Drive files directly, so phones get seeking and fullscreen.
 */
@Component({
  selector: 'customer-notebooks',
  imports: [AioButton, AioIcon, AioTranslate, RouterLink],
  providers: [provideIcons({ lucidePlay, lucideAudioLines })],
  template: `
    <div class="flex flex-col gap-5">
      <header>
        <h1 class="text-2xl font-bold">
          {{ 'درایو صوت و ویدیو' | aioTranslate }}
        </h1>
      </header>
      @for (entry of entries; track entry.id) {
        <section
          class="glass flex flex-col gap-3 rounded-2xl border p-4 sm:p-5"
        >
          <h2 class="flex items-center gap-2 text-lg font-semibold">
            <aio-icon
              [name]="
                entry.media[0]?.type === 'audio'
                  ? 'lucideAudioLines'
                  : 'lucidePlay'
              "
              size="sm"
            />
            {{ entry.title }}
          </h2>
          @for (m of entry.media; track $index) {
            <figure class="flex flex-col gap-1 rounded-xl bg-black/5 p-2">
              <figcaption class="px-1 text-sm font-medium" dir="auto">
                {{ m.label }}
              </figcaption>
              @if (m.type === 'video') {
                <video
                  controls
                  playsinline
                  preload="metadata"
                  class="aspect-video w-full rounded-lg bg-black"
                  [src]="streamUrl(m)"
                  [title]="m.label"
                ></video>
              } @else {
                <audio
                  controls
                  preload="metadata"
                  class="w-full"
                  [src]="streamUrl(m)"
                ></audio>
              }
              <a
                aioBtn
                variant="link"
                size="sm"
                class="self-start px-1"
                [href]="m.url"
                target="_blank"
                rel="noopener"
                >{{ 'باز کردن در درایو' | aioTranslate }}</a
              >
            </figure>
          }
        </section>
      }
    </div>
  `,
})
export class Notebooks {
  protected readonly entries = NOTEBOOKS;

  protected streamUrl(m: MediaItem): string {
    return notebookStreamUrl(m.url);
  }
}
