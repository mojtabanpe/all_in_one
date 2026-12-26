import { inject } from '@angular/core';
import type { CanActivateFn, Route } from '@angular/router';
import {
  appletGuard,
  authGuard,
  AuthStore,
  guestGuard,
  LoginPage,
} from '@all-in-one/web/shared';
import { Router } from '@angular/router';
import { welcomeGuard } from './welcome/welcome-gate';

/** Hidden test page: only admins see it; everyone else goes home (no logout). */
const adminOnlyGuard: CanActivateFn = async () => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const user = await auth.load();
  return user?.role === 'ADMIN' ? true : router.createUrlTree(['/']);
};
import { nocheGuard } from './noche/noche.guard';

export const appRoutes: Route[] = [
  {
    path: 'login',
    component: LoginPage,
    canActivate: [guestGuard],
    title: 'ورود',
    data: { appName: 'Poshtetgarm', allowRegister: true },
  },
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./account-route-components').then((m) => m.ForgotPasswordPage),
    canActivate: [guestGuard],
    title: 'بازیابی رمز',
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./account-route-components').then((m) => m.ResetPasswordPage),
    title: 'رمز تازه',
  },
  {
    path: 'verify-email',
    loadComponent: () =>
      import('./account-route-components').then((m) => m.VerifyEmailPage),
    title: 'تأیید ایمیل',
  },
  {
    path: 'welcome',
    loadComponent: () => import('./welcome/welcome').then((m) => m.Welcome),
    canActivate: [authGuard()],
    title: 'شروع',
  },
  {
    path: 'extension-connect',
    loadComponent: () =>
      import('./extension-connect/extension-connect').then(
        (m) => m.ExtensionConnect,
      ),
    canActivate: [authGuard()],
    title: 'اتصال افزونهٔ مرورگر',
  },
  {
    path: '',
    loadComponent: () => import('./layout').then((m) => m.Layout),
    canActivate: [authGuard()],
    children: [
      {
        path: 'saved-sample-cards',
        loadComponent: () =>
          import('@all-in-one/applets/english-learning/web').then(
            (m) => m.SavedSampleCards,
          ),
      },
      {
        path: 'account/mobile-navigation',
        loadComponent: () =>
          import('./sections').then((m) => m.MobileNavigationSettingsPage),
        title: 'نوار پایین',
      },
      {
        path: 'sections',
        loadComponent: () => import('./sections').then((m) => m.SectionsPage),
        title: 'همهٔ بخش‌ها',
      },
      {
        path: 'account',
        loadComponent: () =>
          import('./account-route-components').then((m) => m.AccountPage),
        title: 'حساب کاربری',
        data: { billing: true, mobileNavigation: true },
      },
      {
        path: 'billing',
        loadComponent: () => import('./billing/billing').then((m) => m.Billing),
        title: 'اشتراک',
      },
      {
        path: 'notebooks',
        canActivate: [adminOnlyGuard],
        loadComponent: () => import('./notebooks').then((m) => m.Notebooks),
        title: 'درایو صوت و ویدیو',
      },
      {
        path: '',
        canActivate: [welcomeGuard],
        loadComponent: () => import('./home/home').then((m) => m.Home),
        title: 'Poshtetgarm',
      },
      {
        path: 'planner',
        canActivate: [welcomeGuard],
        loadChildren: () =>
          import('@all-in-one/applets/planner/web').then(
            (m) => m.plannerRoutes,
          ),
      },
      {
        path: 'english',
        canActivate: [welcomeGuard],
        loadChildren: () =>
          import('@all-in-one/applets/english-learning/web').then(
            (m) => m.englishLearningRoutes,
          ),
      },
      {
        path: 'health',
        canActivate: [welcomeGuard],
        loadChildren: () =>
          import('@all-in-one/applets/health/web').then((m) => m.healthRoutes),
      },
      {
        path: 'expenses',
        canActivate: [appletGuard('expenses')],
        loadChildren: () =>
          import('@all-in-one/applets/expenses/web').then(
            (m) => m.expensesRoutes,
          ),
      },
      {
        path: 'noche/borderless',
        canActivate: [nocheGuard],
        loadComponent: () =>
          import('./noche/noche-borderless-page').then(
            (m) => m.NocheBorderlessPage,
          ),
        title: 'نوچه من',
      },
      {
        path: 'noche',
        canActivate: [nocheGuard],
        loadComponent: () => import('./noche/noche').then((m) => m.NochePage),
        title: 'نوچه',
      },
      {
        path: 'learnkit',
        loadComponent: () =>
          import('./learnkit/learnkit').then((m) => m.LearnkitPage),
        title: 'آموزش',
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
