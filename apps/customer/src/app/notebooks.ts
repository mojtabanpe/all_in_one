import { Component, inject } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import {
  AioCardDirectives,
  AioCardHeading,
  AioTranslate,
} from '@all-in-one/ui';
import { NOTEBOOKS, type MediaItem } from '@all-in-one/shared/schemas';

/**
 * Private media gallery inside the customer app, for the owner's test
 * (route is ADMIN-guarded). After the owner approves it, this page is
 * opened to everyone. Each Drive file plays in Drive's own preview embed.
 */
@Component({
  selector: 'customer-notebooks',
  imports: [AioCardDirectives, AioCardHeading, AioTranslate],
  template: `
    <section aioCard class="max-w-3xl">
      <div
        aioCardHeading
        [title]="'درایو صوت و ویدیو' | aioTranslate"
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
