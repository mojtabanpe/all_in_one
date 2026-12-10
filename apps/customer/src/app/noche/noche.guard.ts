import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { canAccessNocheRole } from '@all-in-one/shared/schemas';
import { AuthStore } from '@all-in-one/web/shared';

/** Phase 1 gate: Noocheh ("نوچه") is strictly limited to ADMIN users. */
export const nocheGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const user = await auth.load();
  if (!user) {
    return router.createUrlTree(['/login'], {
      queryParams: { redirect: state.url },
    });
  }
  return canAccessNocheRole(user.role) ? true : router.createUrlTree(['/']);
};
