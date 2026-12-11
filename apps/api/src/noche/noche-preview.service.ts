import { BadRequestException, Injectable } from '@nestjs/common';
import {
  type NochePreviewBlockReason,
  type NochePreviewCheckResult,
  nochePreviewHost,
  nochePreviewUrl,
} from '@all-in-one/shared/schemas';

const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const DEFAULT_ORIGIN = 'https://poshtetgarm.ir';
const CACHE_TTL_MS = 15 * 60_000;
const CACHE_MAX = 200;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 5000;

type HeaderVerdict =
  | { frameable: true }
  | { frameable: false; reason: NochePreviewBlockReason; detail: string };

function originAllows(token: string, origin: URL): boolean {
  const lower = token.toLowerCase();
  if (lower === '*' || lower === `${origin.protocol}`) return true;
  if (lower === `'self'` || lower === `'none'`) return false;
  if (lower === origin.origin.toLowerCase()) return true;
  const host = origin.hostname.toLowerCase();
  // Match host-source expressions like `poshtetgarm.ir`, `https://poshtetgarm.ir`, `https://*.poshtetgarm.ir`.
  const stripped = lower.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (stripped === host) return true;
  if (stripped.startsWith('*.')) {
    const suffix = stripped.slice(2);
    return host.endsWith(`.${suffix}`);
  }
  return false;
}

/**
 * Inspects `Content-Security-Policy` (`frame-ancestors`) and `X-Frame-Options` response headers
 * to tell whether a browser will block embedding the page inside our iframe (PG-053).
 */
export function inspectFramingHeaders(
  headers: Pick<Headers, 'get'>,
  allowedOrigin = DEFAULT_ORIGIN,
): HeaderVerdict {
  const origin = new URL(allowedOrigin);
  const csp = headers.get('content-security-policy');
  if (csp) {
    // Multiple policies may be comma-separated; every policy applies independently.
    for (const policy of csp.split(',')) {
      for (const rawDirective of policy.split(';')) {
        const directive = rawDirective.trim();
        if (!/^frame-ancestors(?:\s|$)/i.test(directive)) continue;
        const tokens = directive.split(/\s+/).slice(1);
        const allowed =
          tokens.length > 0 &&
          !tokens.some((t) => t.toLowerCase() === `'none'`) &&
          tokens.some((t) => originAllows(t, origin));
        if (!allowed) {
          return {
            frameable: false,
            reason: 'csp-frame-ancestors',
            detail: directive.slice(0, 120),
          };
        }
      }
    }
    // Per CSP spec, if a frame-ancestors directive was present and allowed us, it supersedes X-Frame-Options.
    if (/(?:^|[;,])\s*frame-ancestors(?:\s|$)/i.test(csp)) {
      return { frameable: true };
    }
  }

  const xfo = headers.get('x-frame-options');
  if (xfo) {
    const upper = xfo.trim().toUpperCase();
    const parts = upper.split(',').map((p) => p.trim());
    for (const part of parts) {
      if (part === 'DENY' || part === 'SAMEORIGIN') {
        return {
          frameable: false,
          reason: 'x-frame-options',
          detail: xfo.trim().slice(0, 120),
        };
      }
      if (part.startsWith('ALLOW-FROM ')) {
        const target = part.slice('ALLOW-FROM '.length).trim();
        if (target !== origin.origin.toUpperCase()) {
          return {
            frameable: false,
            reason: 'x-frame-options',
            detail: xfo.trim().slice(0, 120),
          };
        }
      }
    }
  }

  return { frameable: true };
}

interface CacheEntry {
  result: NochePreviewCheckResult;
  expiresAt: number;
}

/**
 * Probes an allowlisted Noocheh URL's framing headers so the customer app can detect sites that
 * refuse iframe embedding (which browsers otherwise hide behind cross-origin restrictions) and
 * report them to GlitchTip (PG-053).
 */
@Injectable()
export class NochePreviewService {
  private readonly cache = new Map<string, CacheEntry>();

  async check(rawUrl: string): Promise<NochePreviewCheckResult> {
    const safeUrl = nochePreviewUrl(rawUrl);
    const host = nochePreviewHost(rawUrl);
    if (!safeUrl || !host) {
      throw new BadRequestException('نشانی برای پیش‌نمایش مجاز نیست.');
    }

    const parsed = new URL(safeUrl);
    const firstSegment = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    const cacheKey = `${parsed.hostname.toLowerCase()}/${firstSegment}`;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }

    const verdict = await this.probe(safeUrl);
    const result: NochePreviewCheckResult = verdict.frameable
      ? { host, frameable: true }
      : {
          host,
          frameable: false,
          reason: verdict.reason,
          detail: verdict.detail,
        };

    this.cache.set(cacheKey, { result, expiresAt: now + CACHE_TTL_MS });
    if (this.cache.size > CACHE_MAX) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    return result;
  }

  private async probe(startUrl: string): Promise<HeaderVerdict> {
    let current = startUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await this.fetchHeaders(current);
      if (!response) return { frameable: true };

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return { frameable: true };
        try {
          const next = new URL(location, current).toString();
          const safeNext = nochePreviewUrl(next);
          if (!safeNext) return { frameable: true };
          current = safeNext;
          continue;
        } catch {
          return { frameable: true };
        }
      }

      return inspectFramingHeaders(response.headers);
    }
    return { frameable: true };
  }

  private async fetchHeaders(url: string): Promise<Response | null> {
    for (const method of ['HEAD', 'GET'] as const) {
      try {
        const res = await fetch(url, {
          method,
          redirect: 'manual',
          headers: { 'user-agent': USER_AGENT },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        void res.body?.cancel().catch(() => undefined);
        if (method === 'HEAD' && (res.status === 405 || res.status === 501)) {
          continue;
        }
        return res;
      } catch {
        return null;
      }
    }
    return null;
  }
}
