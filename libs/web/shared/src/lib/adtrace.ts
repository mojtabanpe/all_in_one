import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  inject,
  InjectionToken,
  isDevMode,
  makeEnvironmentProviders,
  PLATFORM_ID,
  provideEnvironmentInitializer,
  type EnvironmentProviders,
} from '@angular/core';

export type AdtraceEnvironment = 'production' | 'sandbox';

export interface AdtraceWebConfig {
  appToken?: string | null;
  environment?: AdtraceEnvironment | null;
}

export interface AdtraceInitOptions {
  appToken: string;
  environment: AdtraceEnvironment;
}

export interface AdtraceSdk {
  initSdk(options: AdtraceInitOptions): void;
}

export type AdtraceSdkLoader = () => Promise<AdtraceSdk>;

interface AdtraceWindowOverride {
  appToken?: string | null;
  environment?: string | null;
}

const ADTRACE_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const ADTRACE_CONFIG = new InjectionToken<AdtraceWebConfig>(
  'ADTRACE_CONFIG',
);

export const ADTRACE_SDK_LOADER = new InjectionToken<AdtraceSdkLoader>(
  'ADTRACE_SDK_LOADER',
  {
    factory: () => async () => {
      const mod = await import('web-adtrace');
      return (mod.default ?? mod) as AdtraceSdk;
    },
  },
);

let initializedOnPage = false;

/** Sanitizes an AdTrace app token; returns null when missing, blank, or invalid. */
export function parseAdtraceToken(
  raw: string | null | undefined,
): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return null;
  return ADTRACE_TOKEN_PATTERN.test(trimmed) ? trimmed : null;
}

/** Parses an explicit AdTrace environment (`production` | `sandbox`), or returns null. */
export function parseAdtraceEnvironment(
  raw: string | null | undefined,
): AdtraceEnvironment | null {
  const value = raw?.trim().toLowerCase();
  if (value === 'production' || value === 'sandbox') return value;
  return null;
}

function readMetaContent(
  doc: Document | null | undefined,
  name: string,
): string | null {
  const el = doc?.querySelector?.(`meta[name="${name}"]`);
  return el?.getAttribute?.('content') ?? null;
}

function readWindowOverride(
  doc: Document | null | undefined,
): AdtraceWindowOverride | null {
  const win = doc?.defaultView as
    (Window & { __AIO_ADTRACE__?: AdtraceWindowOverride }) | null;
  return win?.__AIO_ADTRACE__ ?? null;
}

/**
 * Resolves the effective AdTrace Web SDK config from explicit provider config, `<meta>` tags,
 * or `window.__AIO_ADTRACE__`. Returns `null` when no valid token is configured so initialization
 * is skipped silently.
 */
export function resolveAdtraceWebConfig(params: {
  config?: AdtraceWebConfig | null;
  document?: Document | null;
  devMode?: boolean;
}): AdtraceInitOptions | null {
  const winOverride = readWindowOverride(params.document);
  const rawToken =
    params.config?.appToken ??
    readMetaContent(params.document, 'adtrace-app-token') ??
    winOverride?.appToken;
  const appToken = parseAdtraceToken(rawToken);
  if (!appToken) return null;

  const explicitEnv =
    parseAdtraceEnvironment(params.config?.environment) ??
    parseAdtraceEnvironment(
      readMetaContent(params.document, 'adtrace-environment'),
    ) ??
    parseAdtraceEnvironment(winOverride?.environment);

  const hostname = params.document?.defaultView?.location?.hostname ?? '';
  const isLocalHost = LOCAL_HOSTS.has(hostname);
  const environment: AdtraceEnvironment =
    explicitEnv ?? (params.devMode || isLocalHost ? 'sandbox' : 'production');

  return { appToken, environment };
}

/**
 * Initializes `web-adtrace` lazily (dynamic import) once per browser page load.
 * Safe under SSR, missing tokens, and offline/import errors.
 */
export async function initAdtraceOnce(params: {
  isBrowser: boolean;
  config?: AdtraceWebConfig | null;
  document?: Document | null;
  devMode?: boolean;
  loadSdk: AdtraceSdkLoader;
}): Promise<boolean> {
  if (!params.isBrowser || initializedOnPage) return false;
  const resolved = resolveAdtraceWebConfig({
    config: params.config,
    document: params.document,
    devMode: params.devMode,
  });
  if (!resolved) return false;

  initializedOnPage = true;
  try {
    const sdk = await params.loadSdk();
    sdk.initSdk(resolved);
    return true;
  } catch {
    // Never let third-party attribution break app startup or hydration.
    return false;
  }
}

/** Resets the once-per-page-load guard (for unit tests only). */
export function resetAdtraceForTest(): void {
  initializedOnPage = false;
}

/**
 * Provides lazy, SSR-safe AdTrace Web/PWA SDK initialization for Angular apps.
 * Uses dynamic `import('web-adtrace')` so the SDK stays out of the initial bundle budget.
 */
export function provideAdtrace(
  config: AdtraceWebConfig = {},
): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: ADTRACE_CONFIG, useValue: config },
    provideEnvironmentInitializer(() => {
      const isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
      const doc = inject(DOCUMENT);
      const cfg = inject(ADTRACE_CONFIG);
      const loadSdk = inject(ADTRACE_SDK_LOADER);
      void initAdtraceOnce({
        isBrowser,
        config: cfg,
        document: doc,
        devMode: isDevMode(),
        loadSdk,
      });
    }),
  ]);
}
