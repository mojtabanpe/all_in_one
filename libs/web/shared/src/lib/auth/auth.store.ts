import { PushSettings } from './push-settings';
import { NativePush } from './native-push';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal } from '@angular/core';
import type {
  AppApplet,
  ChangePasswordInput,
  LoginInput,
  MobileNavSection,
  RegisterInput,
  RegisterResult,
  SmsLoginResult,
  User,
} from '@all-in-one/shared/schemas';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../api/api-base-url';
import { GrowthAnalytics } from '../growth-analytics';

const LAST_USER = 'aio:last-user';

/** The last signed-in profile (no secrets), so the offline PWA keeps its user. */
function remember(user: User | null): void {
  try {
    if (user) localStorage.setItem(LAST_USER, JSON.stringify(user));
    else localStorage.removeItem(LAST_USER);
  } catch {
    // Storage blocked or unavailable (SSR, private mode): offline fallback is off.
  }
}

function lastUser(): User | null {
  try {
    const raw = localStorage.getItem(LAST_USER);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

/** No answer from the api at all (offline, or the service worker's 504). */
const unreachable = (error: unknown) =>
  error instanceof HttpErrorResponse &&
  (error.status === 0 || error.status === 504);

/** Session state. The session itself is an httpOnly cookie set by the api. */
@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly analytics = inject(GrowthAnalytics);
  private readonly nativePush = inject(NativePush);
  private readonly push = inject(PushSettings);
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private pending: Promise<User | null> | null = null;

  /** `undefined` until the first `load()`; `null` when logged out. */
  readonly user = signal<User | null | undefined>(undefined);
  readonly loggedIn = computed(() => !!this.user());

  constructor() {
    effect(() => {
      const userId = this.user()?.id ?? null;
      this.nativePush.setUser(userId);
      this.push.setUser(userId);
    });
  }

  /** Loads the current user once (deduplicated). */
  load(): Promise<User | null> {
    const known = this.user();
    if (known !== undefined) return Promise.resolve(known);
    this.pending ??= firstValueFrom(this.http.get<User>(`${this.api}/auth/me`))
      .then((user) => {
        remember(user);
        return user;
      })
      .catch((error: unknown) => {
        // Offline: keep the last user; the cookie is checked again once online.
        if (unreachable(error)) return lastUser();
        remember(null);
        return null;
      })
      .then((user) => {
        this.user.set(user);
        this.pending = null;
        return user;
      });
    return this.pending;
  }

  async login(input: LoginInput): Promise<User> {
    const user = await firstValueFrom(
      this.http.post<User>(`${this.api}/auth/login`, input),
    );
    this.user.set(user);
    remember(user);
    return user;
  }

  /** A phone-only account adds an email; it is stored once the emailed link is opened (directive 121). */
  addEmail(email: string): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${this.api}/auth/email`, { email }),
    );
  }

  /** Sends a sign-in code by SMS (directive 119); the same answer for any valid number. */
  requestSmsLogin(phone: string): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${this.api}/auth/sms-login/request`, { phone }),
    );
  }

  /** Signs in with the SMS code, or creates an account with the number alone. */
  async smsLogin(
    phone: string,
    code: string,
    goal?: import('@all-in-one/shared/schemas').OnboardingGoal,
  ): Promise<SmsLoginResult> {
    const result = await firstValueFrom(
      this.http.post<SmsLoginResult>(`${this.api}/auth/sms-login`, {
        phone,
        code,
        goal,
        client: this.analytics.client(),
        acquisition: this.analytics.context(),
      }),
    );
    this.user.set(result.user);
    remember(result.user);
    return result;
  }

  /** Signs in right away, or reports that a confirmation email was sent. */
  async register(input: RegisterInput): Promise<RegisterResult> {
    const result = await firstValueFrom(
      this.http.post<RegisterResult>(`${this.api}/auth/register`, {
        ...input,
        client: input.client ?? this.analytics.client(),
        acquisition: this.analytics.context(),
      }),
    );
    if (result.status === 'signed-in') {
      this.user.set(result.user);
      remember(result.user);
    }
    return result;
  }

  resendVerification(
    email: string,
    redirect?: RegisterInput['redirect'],
  ): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${this.api}/auth/resend-verification`, {
        email,
        campaign: this.analytics.campaign(),
        redirect,
      }),
    );
  }

  /** Returns whether the confirmation earned the second-contact week (directive 121). */
  verifyEmail(token: string): Promise<{ rewardedWeek: boolean }> {
    return firstValueFrom(
      this.http.post<{ rewardedWeek: boolean }>(
        `${this.api}/auth/verify-email`,
        { token },
      ),
    );
  }

  forgotPassword(email: string): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${this.api}/auth/forgot-password`, { email }),
    );
  }

  resetPassword(token: string, password: string): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${this.api}/auth/reset-password`, {
        token,
        password,
      }),
    );
  }

  /** Other devices are signed out; this session continues. */
  /** Sets the display name; a phone-only account starts without one (directive 119). */
  async updateName(name: string): Promise<void> {
    const user = await firstValueFrom(
      this.http.post<User>(`${this.api}/auth/profile`, { name }),
    );
    this.user.set(user);
    remember(user);
  }

  /** Saves which customer app sections (applets) the user wants visible. */
  async updateEnabledApplets(enabledApplets: AppApplet[]): Promise<void> {
    const user = await firstValueFrom(
      this.http.post<User>(`${this.api}/auth/applets`, { enabledApplets }),
    );
    this.user.set(user);
    remember(user);
  }

  async updateMobileNav(mobileNavSections: MobileNavSection[]): Promise<void> {
    const previous = this.user();
    const saved = await firstValueFrom(
      this.http.post<User>(`${this.api}/auth/mobile-navigation`, {
        mobileNavSections,
      }),
    );
    const current = this.user();
    if (previous?.id !== saved.id || current?.id !== saved.id) return;
    const updated = { ...current, mobileNavSections: saved.mobileNavSections };
    this.user.set(updated);
    remember(updated);
  }

  changePassword(input: ChangePasswordInput): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${this.api}/auth/password`, input),
    );
  }

  async logout(): Promise<void> {
    await this.push.disconnect();
    await firstValueFrom(
      this.http.post<void>(`${this.api}/auth/logout`, {}),
    ).catch(() => undefined);
    this.user.set(null);
    remember(null);
  }

  /** Called when the api answers 401: the session expired. */
  expire(): void {
    this.user.set(null);
    remember(null);
  }
}
