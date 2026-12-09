import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  initAdtraceOnce,
  parseAdtraceEnvironment,
  parseAdtraceToken,
  resetAdtraceForTest,
  resolveAdtraceWebConfig,
  type AdtraceSdk,
} from './adtrace';

function createMockDocument(opts?: {
  tokenMeta?: string;
  envMeta?: string;
  hostname?: string;
  windowOverride?: { appToken?: string; environment?: string };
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
