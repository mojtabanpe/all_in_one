import { AioTitleStrategy, provideAioLocale } from '@all-in-one/ui';
import { DOCUMENT, Location } from '@angular/common';
import {
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  PreloadAllModules,
  provideRouter,
  withComponentInputBinding,
  withPreloading,
  TitleStrategy,
  withInMemoryScrolling,
  withNavigationErrorHandler,
} from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import {
  appVersionInterceptor,
  authInterceptor,
  isChunkFailure,
  localScheduleInterceptor,
  provideAdtrace,
  provideErrorMonitor,
  restartRetryInterceptor,
  shellInterceptor,
} from '@all-in-one/web/shared';
import { aiPaywallInterceptor } from './billing/ai-paywall';
import { appRoutes } from './app.routes';
import { onboardingFeedbackInterceptor } from './onboarding-feedback';

export const appConfig: ApplicationConfig = {
  providers: [
    provideAioLocale(),
    // Route titles follow the app language (they are written in Persian).
    { provide: TitleStrategy, useExisting: AioTitleStrategy },
    provideBrowserGlobalErrorListeners(),
    provideErrorMonitor('customer'),
    provideAdtrace(),
    provideRouter(
      appRoutes,
      withComponentInputBinding(),
      withPreloading(PreloadAllModules),
      withNavigationErrorHandler(({ error, url }) => {
        const message = error instanceof Error ? error.message : '';
        if (!isChunkFailure(message)) return;

        const win = inject(DOCUMENT).defaultView;
        const path = inject(Location).prepareExternalUrl(url);
        win?.dispatchEvent(
          new CustomEvent('customer-route-chunk-error', { detail: path }),
        );
      }),
      withInMemoryScrolling({
        scrollPositionRestoration: 'enabled',
        anchorScrolling: 'enabled',
      }),
    ),
    provideHttpClient(
      withFetch(),
      withInterceptors([
        appVersionInterceptor,
        shellInterceptor,
        restartRetryInterceptor,
        authInterceptor,
        aiPaywallInterceptor,
        onboardingFeedbackInterceptor,
        localScheduleInterceptor,
      ]),
    ),
    // PWA (install on phone, offline shell, updates); production builds only.
    // push-sw.js wraps ngsw-worker.js and makes notification taps reliable on iPhone.
    provideServiceWorker('push-sw.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
