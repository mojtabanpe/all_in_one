import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

const CONNECT_STATE_RE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Post-login hop for the Poshtetgarm browser extension: once the user is signed in
 * (enforced by `authGuard`), forwards the top-level navigation to `/api/extension/connect`
 * so the first-party `SameSite=Lax` session cookie can mint a single-use connect code.
 */
@Component({
  selector: 'customer-extension-connect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main
      class="mx-auto flex min-h-[60vh] max-w-md items-center justify-center p-6 text-center"
    >
      <p class="text-sm text-muted-foreground">
        در حال تکمیل اتصال امن به افزونهٔ تب جدید پشتت‌گرم…
      </p>
    </main>
  `,
})
export class ExtensionConnect {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  constructor() {
    const state = this.route.snapshot.queryParamMap.get('state') ?? '';
    if (CONNECT_STATE_RE.test(state)) {
      if (typeof window !== 'undefined') {
        window.location.replace(
          `/api/extension/connect?state=${encodeURIComponent(state)}`,
        );
      }
    } else {
      void this.router.navigateByUrl('/');
    }
  }
}
