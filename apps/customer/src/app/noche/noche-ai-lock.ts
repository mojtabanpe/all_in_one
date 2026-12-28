import { httpResource } from '@angular/common/http';
import { Component, inject, input, type ResourceRef } from '@angular/core';
import type { BillingAccessState } from '@all-in-one/shared/schemas';
import { AioButton, AioIcon, AioTranslate, provideIcons } from '@all-in-one/ui';
import { API_BASE_URL } from '@all-in-one/web/shared';
import { lucideLock } from '@ng-icons/lucide';
import { AiPaywall } from '../billing/ai-paywall';

export function nocheAiAccess() {
  const api = inject(API_BASE_URL);
  return httpResource<BillingAccessState>(() => `${api}/billing/access`);
}

@Component({
  selector: 'customer-noche-ai-lock',
  imports: [AioButton, AioIcon, AioTranslate],
  providers: [provideIcons({ lucideLock })],
  template: `
    @let access = billing();
    <div
      class="flex min-w-0 flex-wrap items-center justify-between gap-3"
      data-testid="noche-ai-access"
    >
      @if (access.hasValue()) {
        <p
          class="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"
        >
          <aio-icon name="lucideLock" size="sm" class="shrink-0" />
          {{ 'این قابلیت با پلن هوش مصنوعی فعال می‌شود.' | aioTranslate }}
        </p>
        <button
          aioBtn
          type="button"
          variant="outline"
          class="min-h-11"
          (click)="paywall.show('plan')"
        >
          {{ 'دیدن پلن‌ها' | aioTranslate }}
        </button>
      } @else if (access.error()) {
        <p role="status" class="text-sm text-muted-foreground">
          {{ 'بررسی دسترسی هوش مصنوعی انجام نشد.' | aioTranslate }}
        </p>
        <button
          aioBtn
          type="button"
          variant="outline"
          class="min-h-11"
          (click)="access.reload()"
        >
          {{ 'تلاش دوباره' | aioTranslate }}
        </button>
      } @else {
        <p role="status" class="text-sm text-muted-foreground">
          {{ 'در حال بررسی دسترسی هوش مصنوعی…' | aioTranslate }}
        </p>
      }
    </div>
  `,
})
export class NocheAiLock {
  readonly billing =
    input.required<ResourceRef<BillingAccessState | undefined>>();
  protected readonly paywall = inject(AiPaywall);
}
