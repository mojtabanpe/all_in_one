import { createHash } from 'node:crypto';
import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  fetch as undiciFetch,
  type RequestInfo as UndiciRequestInfo,
  type RequestInit as UndiciRequestInit,
} from 'undici';
import { proxyAgent } from '@all-in-one/api/ai';
import type { AuthUser } from '@all-in-one/api/auth';
import {
  LEARNKIT_ORIGIN,
  LEARNKIT_PLAN_REQUIRED_CODE,
  LEARNKIT_SESSION_TTL_SECONDS,
  LEARNKIT_UID_PATTERN,
  type LearnkitSessionResponse,
} from '@all-in-one/shared/schemas';
import { BillingService } from '../billing/billing.service';
import { normalizeHttpProxyUrl } from '../config/env';

const SESSION_TIMEOUT_MS = 10_000;
const LEARNKIT_SLOT = 'poshtetgarm';

/** Optional override for the proxied fetch used by LearnKit session requests. */
export const LEARNKIT_PROXY_FETCH = Symbol('LEARNKIT_PROXY_FETCH');

export type LearnkitFetchFn = typeof fetch;

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    return ['127.0.0.1', '[::1]', 'localhost'].includes(
      new URL(rawUrl).hostname,
    );
  } catch {
    return false;
  }
}

export function createLearnkitProxyFetch(proxyUrl: string): LearnkitFetchFn {
  const dispatcher = proxyAgent(proxyUrl);
  return (input, init) =>
    undiciFetch(input as UndiciRequestInfo, {
      ...(init as UndiciRequestInit),
      dispatcher,
    }) as unknown as Promise<Response>;
}

/**
 * Derives a stable, non-personal host user ID for LearnKit (`pg_` + 32 hex chars = 35 chars).
 * Strictly matches `^[a-z0-9_-]{1,48}$` and never leaks email, phone, name or raw internal UUIDs.
 */
export function deriveLearnkitUid(userId: string): string {
  const digest = createHash('sha256')
    .update(`poshtetgarm-learnkit:${userId}`)
    .digest('hex')
    .slice(0, 32);
  const uid = `pg_${digest}`;
  if (!LEARNKIT_UID_PATTERN.test(uid)) {
    throw new Error('Derived LearnKit UID failed format validation');
  }
  return uid;
}

@Injectable()
export class LearnkitService {
  private readonly logger = new Logger(LearnkitService.name);

  constructor(
    private readonly billing: BillingService,
    private readonly config: ConfigService,
    @Optional()
    @Inject(LEARNKIT_PROXY_FETCH)
    private readonly proxyFetchFn?: LearnkitFetchFn,
  ) {}

  async issueSession(user: AuthUser): Promise<LearnkitSessionResponse> {
    if (user.role !== 'ADMIN' && !(await this.billing.isPaid(user.id))) {
      throw new HttpException(
        {
          code: LEARNKIT_PLAN_REQUIRED_CODE,
          message: 'برای دسترسی به دوره‌های آموزشی، یک اشتراک فعال لازم است.',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const serverKey = this.config.get<string>('LEARNKIT_SERVER_KEY')?.trim();
    if (!serverKey) {
      this.logger.warn('LEARNKIT_SERVER_KEY is not configured');
      throw new ServiceUnavailableException(
        'سرویس آموزش موقتاً در دسترس نیست.',
      );
    }

    const baseUrl = (
      this.config.get<string>('LEARNKIT_BASE_URL')?.trim() || LEARNKIT_ORIGIN
    ).replace(/\/+$/, '');
    const proxyUrl = isLoopbackUrl(baseUrl)
      ? null
      : normalizeHttpProxyUrl(this.config.get<string>('LEARNKIT_PROXY_URL'));
    const uid = deriveLearnkitUid(user.id);
    const endpoint = `${baseUrl}/api/v2/${LEARNKIT_SLOT}/session/${encodeURIComponent(uid)}`;
    const transport = proxyUrl ? 'proxy' : 'direct';
    const requestFetch = proxyUrl
      ? (this.proxyFetchFn ?? createLearnkitProxyFetch(proxyUrl))
      : fetch;

    let response: Response;
    try {
      response = await requestFetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serverKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown';
      this.logger.warn(
        `LearnKit session request failed (${transport}): ${reason}`,
      );
      throw new ServiceUnavailableException(
        'ارتباط با سرویس آموزش برقرار نشد. دوباره تلاش کنید.',
      );
    }

    if (!response.ok) {
      this.logger.warn(
        `LearnKit session endpoint responded with HTTP ${response.status}`,
      );
      throw new BadGatewayException(
        'دریافت نشست آموزش انجام نشد. دوباره تلاش کنید.',
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      this.logger.warn('LearnKit session endpoint returned invalid JSON');
      throw new BadGatewayException(
        'پاسخ سرویس آموزش معتبر نبود. دوباره تلاش کنید.',
      );
    }

    const data = payload as { token?: unknown; expires_in?: unknown } | null;
    const token = typeof data?.token === 'string' ? data.token.trim() : '';
    const expiresRaw = Number(data?.expires_in);
    const expiresIn =
      Number.isFinite(expiresRaw) && expiresRaw > 0
        ? Math.min(Math.floor(expiresRaw), LEARNKIT_SESSION_TTL_SECONDS)
        : LEARNKIT_SESSION_TTL_SECONDS;

    if (!token || /[\s#]/.test(token)) {
      this.logger.warn(
        'LearnKit session response did not include a valid token',
      );
      throw new BadGatewayException(
        'پاسخ سرویس آموزش معتبر نبود. دوباره تلاش کنید.',
      );
    }

    return { token, expiresIn };
  }
}
