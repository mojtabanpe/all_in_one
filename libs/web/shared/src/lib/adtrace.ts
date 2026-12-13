import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  inject,
  InjectionToken,
  Injectable,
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
  /** Per-event tokens from the AdTrace panel; an unset event token makes that event a silent no-op. */
  eventTokens?: Partial<Record<AdtraceEventKind, string | null>>;
}

export interface AdtraceInitOptions {
  appToken: string;
  environment: AdtraceEnvironment;
}

export interface AdtraceEventParams {
  eventToken: string;
  revenue?: number;
  currency?: string;
  deduplicationId?: string;
}

export interface AdtraceSdk {
  initSdk(options: AdtraceInitOptions): void;
  trackEvent?(params: AdtraceEventParams): Promise<void>;
}

export type AdtraceSdkLoader = () => Promise<AdtraceSdk>;

interface AdtraceWindowOverride {
  appToken?: string | null;
  environment?: string | null;
  events?: Partial<Record<AdtraceEventKind, string | null>>;
}

/** The key events Ads measures; tokens come from the panel via CI (PG-069). */
export type AdtraceEventKind = 'signup' | 'checkout' | 'purchase';

/** `<meta>` name per event, stamped by `tools/scripts/write-adtrace-web-config.mjs`. */
const EVENT_META_NAMES: Record<AdtraceEventKind, string> = {
  signup: 'adtrace-event-signup',
  checkout: 'adtrace-event-checkout',
  purchase: 'adtrace-event-purchase',
};

/**
 * Panel event tokens are not secrets (they ship inside the web bundle and the APKs anyway), so they
 * also live here as defaults. GitHub variables (`ADTRACE_EVENT_*`, stamped into the `<meta>` tags)
 * override them at build time; these defaults cover builds without CI variables.
 */
const DEFAULT_EVENT_TOKENS: Record<AdtraceEventKind, string> = {
  signup: 'lam3ej',
  checkout: 'gf4a0y',
  purchase: 'amta45',
};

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
 * Resolves one event token from the provider config, its `<meta>` tag, or `window.__AIO_ADTRACE__`,
 * falling back to the panel default. Returns null only when every source is explicitly invalid.
 */
export function resolveAdtraceEventToken(
  kind: AdtraceEventKind,
  params: { config?: AdtraceWebConfig | null; document?: Document | null } = {},
): string | null {
  const winOverride = readWindowOverride(params.document);
  return (
    parseAdtraceToken(params.config?.eventTokens?.[kind]) ??
    parseAdtraceToken(
      readMetaContent(params.document, EVENT_META_NAMES[kind]),
    ) ??
    parseAdtraceToken(winOverride?.events?.[kind]) ??
    parseAdtraceToken(DEFAULT_EVENT_TOKENS[kind])
  );
}

/**
 * Fires AdTrace events from the browser; never throws and never blocks the app.
 * Amounts are stored as Rial, which is AdTrace's `IRR`, so `revenueRial` is sent as-is.
 */
@Injectable({ providedIn: 'root' })
export class AdtraceEvents {
  private readonly doc = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly config = inject(ADTRACE_CONFIG, { optional: true });
  private readonly loadSdk = inject(ADTRACE_SDK_LOADER);

  /** Fire-and-forget: pass `revenueRial` only for real purchases. */
  track(
    kind: AdtraceEventKind,
    options: { revenueRial?: number; deduplicationId?: string } = {},
  ): void {
    if (!isPlatformBrowser(this.platformId)) return;
    void this.send(kind, options);
  }

  private async send(
    kind: AdtraceEventKind,
    options: { revenueRial?: number; deduplicationId?: string },
  ): Promise<void> {
    const eventToken = resolveAdtraceEventToken(kind, {
      config: this.config,
      document: this.doc,
    });
    if (!eventToken) return;
    try {
      const sdk = await this.loadSdk();
      await sdk.trackEvent?.({
        eventToken,
        ...(options.revenueRial != null && options.revenueRial > 0
          ? { revenue: options.revenueRial, currency: 'IRR' }
          : {}),
        ...(options.deduplicationId
          ? { deduplicationId: options.deduplicationId }
          : {}),
      });
    } catch {
      // Attribution must never break the app: a failed event is silently dropped.
    }
  }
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
