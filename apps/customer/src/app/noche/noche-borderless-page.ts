import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AioTranslate } from '@all-in-one/ui';
import { NocheAiLock, nocheAiAccess } from './noche-ai-lock';
import { NocheBorderlessPanel } from './noche-borderless';
import {
  NochePreview,
  type NochePreviewTarget,
  previewableUrl,
} from './noche-preview';

/** The borderless thread lives here, off the Noche home (PG-066). */
@Component({
  selector: 'customer-noche-borderless-page',
  imports: [
    AioTranslate,
    NocheAiLock,
    NocheBorderlessPanel,
    NochePreview,
    RouterLink,
  ],
  template: `
    <div
      class="applet-noche lx-stage aio-applet-layout mx-auto min-w-0 max-w-5xl space-y-4 pb-24"
    >
      <a
        routerLink="/noche"
        data-testid="noche-borderless-back"
        class="inline-flex min-h-11 items-center text-sm font-medium text-primary"
      >
        {{ 'بازگشت به نوچه' | aioTranslate }}
      </a>
      <header class="min-w-0 space-y-1">
        <h1 class="text-xl font-bold">{{ 'نوچه من' | aioTranslate }}</h1>
        @if (billing.hasValue() && billing.value().tier !== 'free') {
          <p class="text-sm leading-6 text-muted-foreground">
            {{ 'گفت‌وگوی نوچه من همین‌جا ادامه پیدا می‌کند.' | aioTranslate }}
          </p>
        }
      </header>
      @if (billing.hasValue() && billing.value().tier !== 'free') {
        <customer-noche-borderless
          (preview)="openPreview($event.title, $event.url)"
        />
      } @else {
        <customer-noche-ai-lock [billing]="billing" />
      }
      <customer-noche-preview
        [(open)]="previewOpen"
        [target]="previewTarget()"
      />
    </div>
  `,
})
export class NocheBorderlessPage {
  protected readonly billing = nocheAiAccess();
  protected readonly previewOpen = signal(false);
  protected readonly previewTarget = signal<NochePreviewTarget | null>(null);

  protected openPreview(title: string, url: string): void {
    if (!previewableUrl(url)) return;
    this.previewTarget.set({ title, url });
    this.previewOpen.set(true);
  }
}
