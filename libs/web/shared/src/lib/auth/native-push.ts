import { AioLocale } from '@all-in-one/ui';
import {
  HttpClient,
  HttpResponse,
  type HttpInterceptorFn,
} from '@angular/common/http';
import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom, tap } from 'rxjs';
import {
  LOCAL_SCHEDULE_LIMIT,
  type LocalReminder,
} from '@all-in-one/shared/schemas';
import { API_BASE_URL } from '../api/api-base-url';

interface NativeState {
  enabled: boolean;
  token?: string;
  platform: 'ANDROID' | 'MACOS';
  /** Android builds from 1.0.6 schedule reminders on the device instead of using Google's push service. */
  local?: boolean;
  guardedComeback?: boolean;
}
declare global {
  interface Window {
    PoshtetgarmNative?: {
      request(method: string, data?: unknown): Promise<NativeState>;
    };
  }
}
/** Changes made in a burst (several requests) resync the device schedule once. */
const LOCAL_RESYNC_DELAY_MS = 1500;
/**
 * Android reminders are on by default (directive 180): the app asks for them once by itself; after that, only the
 * account page turns them on or off. Kept per device.
 */
const AUTO_ENABLE_KEY = 'aio-native-reminders-asked';
/** Requests that can add, move or remove a reminder: planner, notification settings, English, the assistant. */
const SCHEDULE_PATHS = /\/api\/(planner|push|english|assistant)\//;

/** The shell only provides OS permission/token; all API calls use our session cookie. */
@Injectable({ providedIn: 'root' })
export class NativePush {
  private readonly locale = inject(AioLocale);
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly userId = signal<string | null>(null);
  readonly available = signal(
    typeof window !== 'undefined' && !!window.PoshtetgarmNative,
  );
  readonly enabled = signal(false);
  private endpoint?: string;
  private pendingSync?: Promise<void>;
  private paused = false;
  private local = false;
  private guardedComeback = false;
  private scheduleVersion = 0;
  private resync?: ReturnType<typeof setTimeout>;

  /** A change was saved: reschedule the device's reminders shortly after (one resync for a burst). */
  changed() {
    if (!this.local) return;
    clearTimeout(this.resync);
    this.resync = setTimeout(() => void this.schedule(), LOCAL_RESYNC_DELAY_MS);
  }

  /** A foreground visit can start a new Tehran-day spell without changing any app data. */
  activityRecorded() {
    if (this.guardedComeback) void this.schedule();
  }

  constructor() {
    if (typeof window !== 'undefined') {
      // Every listener is removed with the service (directive 167).
      const listeners = new AbortController();
      inject(DestroyRef).onDestroy(() => listeners.abort());
      window.addEventListener(
        'poshtetgarm-native-ready',
        () => {
          this.available.set(true);
          void this.sync();
        },
        { signal: listeners.signal },
      );
      window.addEventListener(
        'poshtetgarm-push-token',
        () => void this.sync(),
        {
          signal: listeners.signal,
        },
      );
      // Local reminders: changes made elsewhere (Telegram, ChatGPT) are picked up when the app comes back to the
      // front; changes made in the app resync at once through `localScheduleInterceptor`.
      const refresh = () => {
        if (this.local && document.visibilityState === 'visible')
          void this.schedule();
      };
      document.addEventListener('visibilitychange', refresh, {
        signal: listeners.signal,
      });
      listeners.signal.addEventListener('abort', () =>
        clearTimeout(this.resync),
      );
    }
    effect(() => {
      this.locale.language();
      if (this.userId() && this.available()) void this.sync();
    });
  }
  setUser(userId: string | null) {
    if (userId !== this.userId()) {
      this.paused = !userId;
      this.scheduleVersion++;
    }
    this.userId.set(userId);
    if (!userId) this.enabled.set(false);
  }
  /** True only the first time on this device; storage that cannot be read never asks. */
  private firstAsk(): boolean {
    try {
      if (localStorage.getItem(AUTO_ENABLE_KEY)) return false;
      localStorage.setItem(AUTO_ENABLE_KEY, '1');
      return true;
    } catch {
      return false;
    }
  }
  private request(method: string, data?: unknown) {
    if (!window.PoshtetgarmNative)
      throw new Error('اتصال به اپ در دسترس نیست.');
    return window.PoshtetgarmNative.request(method, data);
  }
  /** The next week's reminders, from the server, scheduled on the device by the app. */
  private async schedule() {
    if (!this.local || this.paused) return;
    const version = ++this.scheduleVersion;
    const params = { language: this.locale.language() };
    const items = await firstValueFrom(
      this.http.get<LocalReminder[]>(`${this.api}/push/local-schedule`, {
        params,
      }),
    ).catch(() => null);
    if (
      !items ||
      version !== this.scheduleVersion ||
      !this.local ||
      this.paused
    )
      return;
    const comeback = this.guardedComeback
      ? await firstValueFrom(
          this.http.get<LocalReminder | null>(
            `${this.api}/push/comeback-local`,
            { params },
          ),
        ).catch(() => null)
      : null;
    if (version !== this.scheduleVersion || !this.local || this.paused) return;
    if (comeback) {
      // The guarded alarm is separate from the Flutter reminder queue.
      await this.request('schedule', [
        ...items.slice(0, LOCAL_SCHEDULE_LIMIT),
        comeback,
      ]).catch(() => undefined);
    } else {
      await this.request('schedule', items).catch(() => undefined);
    }
  }
  private async register(state: NativeState) {
    this.local = !!state.local && state.enabled;
    this.guardedComeback = !!state.guardedComeback;
    if (this.local) {
      this.enabled.set(true);
      await this.schedule();
      return;
    }
    if (!state.enabled || !state.token) return;
    const result = await firstValueFrom(
      this.http.put<{ endpoint: string }>(
        `${this.api}/push/native/subscription`,
        {
          platform: state.platform,
          token: state.token,
          language: this.locale.language(),
        },
      ),
    );
    const previous = this.endpoint;
    this.endpoint = result.endpoint;
    if (previous && previous !== result.endpoint)
      await firstValueFrom(
        this.http.post(`${this.api}/push/unsubscribe`, { endpoint: previous }),
      );
    this.enabled.set(true);
  }
  async sync() {
    if (!this.userId() || !this.available() || this.paused) return;
    return (this.pendingSync ??= this.syncDevice().finally(() => {
      this.pendingSync = undefined;
    }));
  }
  private async syncDevice() {
    const userId = this.userId();
    try {
      let state = await this.request('status');
      if (this.paused || userId !== this.userId()) return;
      if (state.local && !state.enabled && this.firstAsk()) {
        // Android 13+ shows the system permission dialog once; older versions grant it silently.
        state = await this.request('enable').catch(() => state);
        if (this.paused || userId !== this.userId()) return;
      }
      this.enabled.set(false);
      await this.register(state);
    } catch {
      // Offline/revoked sessions must never claim a successful server registration.
      this.enabled.set(false);
    }
  }
  async enable() {
    await this.pendingSync;
    this.paused = false;
    const status = await firstValueFrom(
      this.http.get<{ nativeEnabled: boolean }>(`${this.api}/push/status`),
    );
    const state = await this.request('enable');
    if (state.local) {
      if (!state.enabled) throw new Error('اجازهٔ دریافت اعلان داده نشد.');
      await this.register(state);
      return;
    }
    if (!status.nativeEnabled) {
      await this.request('disable').catch(() => undefined);
      throw new Error('اعلان‌های اپ هنوز روی سرور تنظیم نشده‌اند.');
    }
    if (!state.enabled || !state.token)
      throw new Error('اجازهٔ دریافت اعلان داده نشد.');
    try {
      await this.register(state);
    } catch (error) {
      await this.request('disable').catch(() => undefined);
      throw error;
    }
  }
  async disconnect() {
    // Finish an in-flight registration before removing it, and block token-refresh races.
    this.paused = true;
    await this.pendingSync;
    // Restore the current token after a reload, without requiring permission again.
    const state = await this.request('status');
    if (state.local) {
      await this.request('disable');
      this.local = false;
      this.enabled.set(false);
      await firstValueFrom(
        this.http.delete(`${this.api}/push/local-device`),
      ).catch(() => undefined);
      return;
    }
    const endpoint =
      this.endpoint ??
      (state.token ? `native:${await this.hash(state.token)}` : undefined);
    if (endpoint)
      await firstValueFrom(
        this.http.post(`${this.api}/push/unsubscribe`, { endpoint }),
      );
    await this.request('disable');
    this.endpoint = undefined;
    this.enabled.set(false);
  }
  async test() {
    await this.sync();
    if (this.local) {
      // A local reminder in a few seconds proves the device side without Google.
      await this.request('test');
      return;
    }
    if (!this.enabled() || !this.endpoint)
      throw new Error('ابتدا اعلان‌ها را فعال کن.');
    await firstValueFrom(
      this.http.post(`${this.api}/push/test`, { endpoint: this.endpoint }),
    );
  }
  private async hash(token: string) {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(token),
    );
    return Array.from(new Uint8Array(digest), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
  }
}

/**
 * After every successful change to the planner, notification settings, English or the assistant, the reminders
 * scheduled on the Android device are resynced (a Pomodoro start or pause included), so they match at once.
 */
export const localScheduleInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.method === 'GET' || !SCHEDULE_PATHS.test(req.url)) return next(req);
  const native = inject(NativePush);
  return next(req).pipe(
    tap((event) => {
      if (!(event instanceof HttpResponse) || !event.ok) return;
      if (req.url.endsWith('/push/comeback-activity'))
        native.activityRecorded();
      else native.changed();
    }),
  );
};
