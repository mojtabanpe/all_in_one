import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import {
  APP_VERSION_TOKEN,
  AppVersionState,
  GrowthAnalytics,
} from '@all-in-one/web/shared';
import { Pwa } from './pwa';

describe('PWA installation', () => {
  function setup(
    userAgent = 'Chrome/140',
    standalone = false,
    maxTouchPoints = 0,
  ) {
    const media = Object.assign(new EventTarget(), { matches: standalone });
    const store = new Map<string, string>();
    const reload = vi.fn();
    const win = Object.assign(new EventTarget(), {
      navigator: { userAgent, maxTouchPoints, onLine: true },
      matchMedia: () => media,
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    const track = vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: APP_VERSION_TOKEN, useValue: '0.1.5' },
        {
          provide: DOCUMENT,
          useValue: { defaultView: win, location: { reload } },
        },
        { provide: SwUpdate, useValue: { isEnabled: false } },
        { provide: GrowthAnalytics, useValue: { track } },
      ],
    });
    return {
      pwa: TestBed.inject(Pwa),
      versionState: TestBed.inject(AppVersionState),
      win,
      media,
      track,
      reload,
    };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('captures installation before login and prompts only once', async () => {
    const { pwa, win, track } = setup();
    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = Object.assign(
      new Event('beforeinstallprompt', { cancelable: true }),
      { prompt },
    );
    win.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(pwa.installAvailable()).toBe(true);
    expect(track).not.toHaveBeenCalled();
    await pwa.install();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(pwa.canInstall()).toBe(false);
    expect(track.mock.calls).toEqual([['pwa_install_prompt']]);
    win.dispatchEvent(new Event('appinstalled'));
    expect(pwa.installAvailable()).toBe(false);
    await pwa.install();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(pwa.installGuideOpen()).toBe(false);
    expect(track.mock.calls).toEqual([
      ['pwa_install_prompt'],
      ['pwa_installed'],
    ]);
  });

  it('offers manual installation on iPhone and iPad without a browser prompt', async () => {
    const { pwa, track } = setup(
      'Mozilla/5.0 (iPhone) AppleWebKit/605.1 Safari/604.1',
    );
    expect(pwa.manualInstall()).toBe('ios');
    expect(pwa.installAvailable()).toBe(true);
    await pwa.install();
    expect(pwa.installGuideOpen()).toBe(true);
    expect(track).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect(
      setup(
        'Mozilla/5.0 (Macintosh) Safari/605.1',
        false,
        5,
      ).pwa.manualInstall(),
    ).toBe('ios');
  });

  it('offers Safari Add to Dock guidance but hides installation in standalone mode', () => {
    const { pwa, media } = setup(
      'Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1',
    );
    expect(pwa.manualInstall()).toBe('safari');
    expect(pwa.installAvailable()).toBe(true);
    media.matches = true;
    media.dispatchEvent(new Event('change'));
    expect(pwa.installAvailable()).toBe(false);
  });

  it('does not advertise installation when launched as an installed app', () => {
    const { pwa, win } = setup('Chrome/140', true);
    win.dispatchEvent(new Event('beforeinstallprompt'));
    expect(pwa.canInstall()).toBe(false);
    expect(pwa.installAvailable()).toBe(false);
  });

  it('opens manual recovery if the native install prompt fails', async () => {
    const { pwa, win, track } = setup();
    const event = Object.assign(new Event('beforeinstallprompt'), {
      prompt: vi.fn().mockRejectedValue(new Error('unavailable')),
    });
    win.dispatchEvent(event);
    await pwa.install();
    expect(pwa.installGuideOpen()).toBe(true);
    expect(track).not.toHaveBeenCalled();
  });

  it('surfaces newer API versions without a service worker and rate-limits reloads', async () => {
    const { pwa, versionState, reload } = setup();
    expect(pwa.updateReady()).toBe(false);
    versionState.observe('0.1.5');
    expect(pwa.updateReady()).toBe(false);
    versionState.observe('0.1.6');
    expect(pwa.updateReady()).toBe(true);
    pwa.dismissUpdate();
    expect(pwa.updateReady()).toBe(false);
    versionState.observe('0.1.7');
    expect(pwa.updateReady()).toBe(true);
    await pwa.reload();
    await pwa.reload();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('triggers SW check on newer API version, activates before reload, and never blocks a ready SW reload', async () => {
    const store = new Map<string, string>();
    const reload = vi.fn();
    const versionUpdates = new Subject<VersionEvent>();
    const unrecoverable = new Subject<unknown>();
    const checkForUpdate = vi.fn().mockResolvedValue(true);
    const activateUpdate = vi.fn().mockResolvedValue(true);
    const win = Object.assign(new EventTarget(), {
      navigator: { userAgent: 'Chrome/140', maxTouchPoints: 0, onLine: true },
      matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
      setInterval: vi.fn().mockReturnValue(1),
      clearInterval: vi.fn(),
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: APP_VERSION_TOKEN, useValue: '0.1.5' },
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: win,
            location: { reload },
            visibilityState: 'visible',
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
        },
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates,
            unrecoverable,
            checkForUpdate,
            activateUpdate,
          },
        },
        { provide: GrowthAnalytics, useValue: { track: vi.fn() } },
      ],
    });
    const pwa = TestBed.inject(Pwa);
    const versionState = TestBed.inject(AppVersionState);

    versionState.observe('0.1.6');
    TestBed.tick();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);

    // Reloading before VERSION_READY still checks and activates the SW before reloading.
    await pwa.reload();
    expect(checkForUpdate).toHaveBeenCalledTimes(2);
    expect(activateUpdate).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);

    // If VERSION_READY arrives within the cooldown window, reloading is still allowed.
    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'old' },
      latestVersion: { hash: 'new' },
    });
    expect(pwa.updateReady()).toBe(true);
    await pwa.reload();
    expect(activateUpdate).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('under a controlling service worker waits for VERSION_READY instead of reloading into the cached version', async () => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    const reload = vi.fn();
    const versionUpdates = new Subject<VersionEvent>();
    const checkForUpdate = vi.fn().mockResolvedValue(false);
    const activateUpdate = vi.fn().mockResolvedValue(true);
    const win = Object.assign(new EventTarget(), {
      navigator: {
        userAgent: 'Chrome/140',
        maxTouchPoints: 0,
        onLine: true,
        serviceWorker: { controller: {} },
      },
      matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
      setInterval: vi.fn().mockReturnValue(1),
      clearInterval: vi.fn(),
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: APP_VERSION_TOKEN, useValue: '0.1.5' },
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: win,
            location: { reload },
            visibilityState: 'visible',
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
        },
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates,
            unrecoverable: new Subject<unknown>(),
            checkForUpdate,
            activateUpdate,
          },
        },
        { provide: GrowthAnalytics, useValue: { track: vi.fn() } },
      ],
    });
    try {
      const pwa = TestBed.inject(Pwa);
      const versionState = TestBed.inject(AppVersionState);

      // The API is newer while the worker is still downloading: no bar yet.
      versionState.observe('0.1.6');
      TestBed.tick();
      expect(checkForUpdate).toHaveBeenCalledTimes(1);
      expect(pwa.updateReady()).toBe(false);

      // One miss (files not live yet) re-checks later but still shows no bar.
      versionUpdates.next({
        type: 'NO_NEW_VERSION_DETECTED',
        version: { hash: 'old' },
      });
      expect(pwa.updateReady()).toBe(false);
      vi.advanceTimersByTime(30_000);
      expect(checkForUpdate).toHaveBeenCalledTimes(2);

      // The download finished: the bar appears and reload activates it first.
      versionUpdates.next({
        type: 'VERSION_READY',
        currentVersion: { hash: 'old' },
        latestVersion: { hash: 'new' },
      });
      expect(pwa.updateReady()).toBe(true);
      await pwa.reload();
      expect(activateUpdate).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to the API header when the service worker stays stuck', () => {
    const versionUpdates = new Subject<VersionEvent>();
    const win = Object.assign(new EventTarget(), {
      navigator: {
        userAgent: 'Chrome/140',
        maxTouchPoints: 0,
        onLine: true,
        serviceWorker: { controller: {} },
      },
      matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
      setInterval: vi.fn().mockReturnValue(1),
      clearInterval: vi.fn(),
      sessionStorage: { getItem: () => null, setItem: vi.fn() },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: APP_VERSION_TOKEN, useValue: '0.1.5' },
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: win,
            location: { reload: vi.fn() },
            visibilityState: 'visible',
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
        },
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates,
            unrecoverable: new Subject<unknown>(),
            checkForUpdate: vi.fn().mockResolvedValue(false),
            activateUpdate: vi.fn().mockResolvedValue(false),
          },
        },
        { provide: GrowthAnalytics, useValue: { track: vi.fn() } },
      ],
    });
    const pwa = TestBed.inject(Pwa);
    TestBed.inject(AppVersionState).observe('0.1.6');
    expect(pwa.updateReady()).toBe(false);
    versionUpdates.next({
      type: 'VERSION_INSTALLATION_FAILED',
      version: { hash: 'new' },
      error: 'failed',
    });
    expect(pwa.updateReady()).toBe(true);
  });
});
