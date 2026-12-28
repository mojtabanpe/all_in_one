import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { canAccessNocheRole } from '@all-in-one/shared/schemas';
import { AuthStore } from '@all-in-one/web/shared';

export const nocheGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const user = await auth.load();
  if (!user) {
    return router.createUrlTree(['/login'], {
      queryParams: { redirect: state.url },
    });
  }
  return (user.nocheAvailable ?? canAccessNocheRole(user.role))
    ? true
    : router.createUrlTree(['/sections'], {
        queryParams: { noche: 'unavailable' },
      });
};
