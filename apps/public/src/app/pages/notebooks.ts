import { Component, inject } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import {
  AioButton,
  AioCardDirectives,
  AioCardHeading,
  AioTranslate,
} from '@all-in-one/ui';
import { NOTEBOOKS, type MediaItem } from '@all-in-one/shared/schemas';

/**
 * Public media gallery: the Backend Roadmap Drive folder (8 chapters,
 * 48 audio/video files). Each file plays in Drive's own preview embed,
 * which works for anyone once the folder is shared publicly.
 */
@Component({
  selector: 'public-notebooks',
  imports: [AioButton, AioCardDirectives, AioCardHeading, AioTranslate],
  template: `
    <section aioCard class="max-w-3xl">
      <div
        aioCardHeading
        [title]="'مسیر یادگیری بک‌اند' | aioTranslate"
        [level]="1"
        titleClass="text-2xl"
      ></div>
      <div aioCardContent class="flex flex-col gap-6">
        @for (entry of entries; track entry.id) {
          <article class="flex flex-col gap-3">
            <h2 class="text-lg font-semibold">{{ entry.title }}</h2>
            @for (m of entry.media; track $index) {
              <figure class="flex flex-col gap-1">
                <figcaption class="text-sm font-medium" dir="auto">
                  {{ m.label ? m.label : (typeLabel(m) | aioTranslate) }}
                </figcaption>
                <iframe
                  class="w-full rounded-lg border border-border"
                  [class.aspect-video]="m.type === 'video'"
                  [class.h-32]="m.type === 'audio'"
                  [src]="embedUrl(m.url)"
                  [title]="m.label ?? typeLabel(m)"
                  loading="lazy"
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowfullscreen
                ></iframe>
                <a
                  aioBtn
                  variant="link"
                  size="sm"
                  class="self-start px-0"
                  [href]="m.url"
                  target="_blank"
                  rel="noopener"
                  >{{ 'باز کردن در درایو' | aioTranslate }}</a
                >
              </figure>
            }
          </article>
        }
      </div>
    </section>
  `,
})
export class Notebooks {
  protected readonly entries = NOTEBOOKS;
  private readonly sanitizer = inject(DomSanitizer);

  protected typeLabel(m: MediaItem): string {
    return m.type === 'audio' ? 'صوتی' : 'ویدیو';
  }

  protected embedUrl(url: string): SafeResourceUrl {
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }
}
