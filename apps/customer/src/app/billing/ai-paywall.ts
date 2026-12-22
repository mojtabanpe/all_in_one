import {
  HttpErrorResponse,
  type HttpInterceptorFn,
} from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { LEARNKIT_PLAN_REQUIRED_CODE } from '@all-in-one/shared/schemas';
import {
  aiUpgradeReason,
  API_BASE_URL,
  GrowthAnalytics,
} from '@all-in-one/web/shared';
import { tap } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class AiPaywall {
  private readonly growth = inject(GrowthAnalytics);
  readonly open = signal(false);
  /** Why it opened: no AI access, daily AI limit reached, or LearnKit subscription needed. */
  readonly reason = signal<'plan' | 'quota' | 'learnkit'>('plan');

  show(reason: 'plan' | 'quota' | 'learnkit' = 'plan'): void {
    if (this.open()) return;
    this.reason.set(reason);
    this.open.set(true);
    void this.growth.track('paywall_viewed');
  }
}

export const aiPaywallInterceptor: HttpInterceptorFn = (request, next) => {
  const api = inject(API_BASE_URL);
  if (!request.url.startsWith(api + '/')) return next(request);
  const paywall = inject(AiPaywall);
  return next(request).pipe(
    tap({
      error: (error: unknown) => {
        if (
          error instanceof HttpErrorResponse &&
          error.status === 403 &&
          error.error?.code === LEARNKIT_PLAN_REQUIRED_CODE
        ) {
          paywall.show('learnkit');
          return;
        }
        // Audio endpoints request a Blob and also receive their error body as a Blob (402 still works).
        const reason = aiUpgradeReason(error);
        if (reason) paywall.show(reason);
      },
    }),
  );
};
