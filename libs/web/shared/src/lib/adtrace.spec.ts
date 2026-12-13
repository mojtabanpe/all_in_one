import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_ID } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import {
  ADTRACE_SDK_LOADER,
  AdtraceEvents,
  initAdtraceOnce,
  parseAdtraceEnvironment,
  parseAdtraceToken,
  resetAdtraceForTest,
  resolveAdtraceEventToken,
  resolveAdtraceWebConfig,
  type AdtraceSdk,
} from './adtrace';

function createMockDocument(opts?: {
  tokenMeta?: string;
  envMeta?: string;
  eventMetas?: Record<string, string | undefined>;
  hostname?: string;
  windowOverride?: {
    appToken?: string;
    environment?: string;
    events?: Record<string, string | undefined>;
  };
}): Document {
  return {
    querySelector: (selector: string) => {
      if (
        selector === 'meta[name="adtrace-app-token"]' &&
        opts?.tokenMeta !== undefined
      ) {
        return { getAttribute: () => opts.tokenMeta } as unknown as Element;
      }
      if (
        selector === 'meta[name="adtrace-environment"]' &&
        opts?.envMeta !== undefined
      ) {
        return { getAttribute: () => opts.envMeta } as unknown as Element;
      }
      const eventMatch = /meta\[name="(.+)"\]/.exec(selector);
      if (eventMatch && opts?.eventMetas && eventMatch[1] in opts.eventMetas) {
        const value = opts.eventMetas[eventMatch[1]];
        return { getAttribute: () => value } as unknown as Element;
      }
      return null;
    },
    defaultView: {
      location: { hostname: opts?.hostname ?? 'poshtetgarm.ir' },
      __AIO_ADTRACE__: opts?.windowOverride,
    },
  } as unknown as Document;
}

describe('AdTrace Web/PWA SDK helper', () => {
  afterEach(() => {
    resetAdtraceForTest();
  });

  it('validates and sanitizes app tokens and environments', () => {
    expect(parseAdtraceToken(null)).toBeNull();
    expect(parseAdtraceToken('')).toBeNull();
    expect(parseAdtraceToken('   ')).toBeNull();
    expect(parseAdtraceToken('bad token')).toBeNull();
    expect(parseAdtraceToken('  6tv533h67sa4  ')).toBe('6tv533h67sa4');

    expect(parseAdtraceEnvironment('production')).toBe('production');
    expect(parseAdtraceEnvironment(' SANDBOX ')).toBe('sandbox');
    expect(parseAdtraceEnvironment('staging')).toBeNull();
  });

  it('returns null when token is absent and skips SDK loading', async () => {
    const loadSdk = vi.fn<() => Promise<AdtraceSdk>>();
    const doc = createMockDocument({ tokenMeta: '' });

    const ran = await initAdtraceOnce({
      isBrowser: true,
      document: doc,
      devMode: false,
      loadSdk,
    });

    expect(ran).toBe(false);
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it('does nothing during SSR (non-browser platform)', async () => {
    const loadSdk = vi.fn<() => Promise<AdtraceSdk>>();

    const ran = await initAdtraceOnce({
      isBrowser: false,
      config: { appToken: '6tv533h67sa4', environment: 'production' },
      document: createMockDocument(),
      devMode: false,
      loadSdk,
    });

    expect(ran).toBe(false);
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it('initializes web-adtrace only once per page load', async () => {
    const initSdk = vi.fn();
    const loadSdk = vi
      .fn<() => Promise<AdtraceSdk>>()
      .mockResolvedValue({ initSdk });
    const doc = createMockDocument({
      tokenMeta: '6tv533h67sa4',
      hostname: 'poshtetgarm.ir',
    });

    const first = await initAdtraceOnce({
      isBrowser: true,
      document: doc,
      devMode: false,
      loadSdk,
    });
    const second = await initAdtraceOnce({
      isBrowser: true,
      document: doc,
      devMode: false,
      loadSdk,
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(loadSdk).toHaveBeenCalledTimes(1);
    expect(initSdk).toHaveBeenCalledTimes(1);
    expect(initSdk).toHaveBeenCalledWith({
      appToken: '6tv533h67sa4',
      environment: 'production',
    });
  });

  it('distinguishes sandbox vs production from devMode, localhost, and explicit config', () => {
    expect(
      resolveAdtraceWebConfig({
        config: { appToken: '6tv533h67sa4' },
        document: createMockDocument({ hostname: 'poshtetgarm.ir' }),
        devMode: true,
      }),
    ).toEqual({ appToken: '6tv533h67sa4', environment: 'sandbox' });

    expect(
      resolveAdtraceWebConfig({
        config: { appToken: '6tv533h67sa4' },
        document: createMockDocument({ hostname: 'localhost' }),
        devMode: false,
      }),
    ).toEqual({ appToken: '6tv533h67sa4', environment: 'sandbox' });

    expect(
      resolveAdtraceWebConfig({
        config: { appToken: '6tv533h67sa4', environment: 'production' },
        document: createMockDocument({ hostname: 'localhost' }),
        devMode: true,
      }),
    ).toEqual({ appToken: '6tv533h67sa4', environment: 'production' });

    expect(
      resolveAdtraceWebConfig({
        document: createMockDocument({
          windowOverride: { appToken: '6tv533h67sa4', environment: 'sandbox' },
        }),
        devMode: false,
      }),
    ).toEqual({ appToken: '6tv533h67sa4', environment: 'sandbox' });
  });

  it('swallows dynamic import errors safely without crashing the app', async () => {
    const loadSdk = vi
      .fn<() => Promise<AdtraceSdk>>()
      .mockRejectedValue(new Error('offline'));

    const ran = await initAdtraceOnce({
      isBrowser: true,
      config: { appToken: '6tv533h67sa4', environment: 'production' },
      document: createMockDocument(),
      devMode: false,
      loadSdk,
    });

    expect(ran).toBe(false);
    expect(loadSdk).toHaveBeenCalledTimes(1);
  });
});

describe('AdTrace event tracking (PG-069)', () => {
  it('resolves event tokens from config, meta tags or the window override', () => {
    expect(
      resolveAdtraceEventToken('signup', {
        config: { eventTokens: { signup: ' lam3ej ' } },
      }),
    ).toBe('lam3ej');
    expect(
      resolveAdtraceEventToken('purchase', {
        document: createMockDocument({
          eventMetas: { 'adtrace-event-purchase': 'amta45' },
        }),
      }),
    ).toBe('amta45');
    expect(
      resolveAdtraceEventToken('checkout', {
        document: createMockDocument({
          windowOverride: { events: { checkout: 'gf4a0y' } },
        }),
      }),
    ).toBe('gf4a0y');
    // Missing, blank, or invalid tokens keep the event a silent no-op.
    expect(resolveAdtraceEventToken('checkout', {})).toBeNull();
    expect(
      resolveAdtraceEventToken('checkout', {
        config: { eventTokens: { checkout: 'not valid!' } },
      }),
    ).toBeNull();
  });

  /** Builds `AdtraceEvents` with test doubles for the document and the SDK loader. */
  function eventsTestBed(options: {
    document?: Document;
    platformId?: string;
    loadSdk?: () => Promise<AdtraceSdk>;
  }): AdtraceEvents {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: options.platformId ?? 'browser' },
        { provide: DOCUMENT, useValue: options.document ?? null },
        {
          provide: ADTRACE_SDK_LOADER,
          useValue:
            options.loadSdk ?? (() => Promise.reject(new Error('offline'))),
        },
      ],
    });
    return TestBed.inject(AdtraceEvents);
  }

  it('tracks an event through the SDK service with IRR revenue', async () => {
    const trackEvent = vi.fn<NonNullable<AdtraceSdk['trackEvent']>>();
    const loadSdk = vi
      .fn<() => Promise<AdtraceSdk>>()
      .mockResolvedValue({ initSdk: () => undefined, trackEvent });
    const events = eventsTestBed({
      document: createMockDocument({
        eventMetas: { 'adtrace-event-purchase': 'amta45' },
      }),
      loadSdk,
    });

    events.track('purchase', {
      revenueRial: 2490000,
      deduplicationId: 'order-1',
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(trackEvent).toHaveBeenCalledWith({
      eventToken: 'amta45',
      revenue: 2490000,
      currency: 'IRR',
      deduplicationId: 'order-1',
    });
    expect(loadSdk).toHaveBeenCalledTimes(1);
  });

  it('stays silent without a configured token', async () => {
    const loadSdk = vi.fn<() => Promise<AdtraceSdk>>();
    const events = eventsTestBed({
      document: createMockDocument(),
      loadSdk,
    });
    events.track('signup');
    await Promise.resolve();
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it('never sends events on the server (SSR)', () => {
    const loadSdk = vi.fn<() => Promise<AdtraceSdk>>();
    const events = eventsTestBed({
      platformId: 'server',
      document: createMockDocument({
        eventMetas: { 'adtrace-event-signup': 'lam3ej' },
      }),
      loadSdk,
    });
    events.track('signup');
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it('never throws on SDK errors', async () => {
    const events = eventsTestBed({
      document: createMockDocument({
        eventMetas: { 'adtrace-event-signup': 'lam3ej' },
      }),
      loadSdk: vi.fn().mockRejectedValue(new Error('offline')),
    });
    expect(() => events.track('signup')).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });
});
