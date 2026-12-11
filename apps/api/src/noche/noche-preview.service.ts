import { BadRequestException, Injectable } from '@nestjs/common';
import { guardedAgent } from '@all-in-one/api/ai';
import { fetch } from 'undici';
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
  | { status: 'no-block-observed' }
  | { status: 'blocked'; reason: NochePreviewBlockReason };
type ProbeVerdict =
  | Omit<Extract<NochePreviewCheckResult, { status: 'unknown' }>, 'host'>
  | HeaderVerdict;

function originAllows(token: string, origin: URL): boolean {
  const lower = token.toLowerCase();
  if (lower === '*' || lower === origin.protocol) return true;
  const source =
    /^(?:(https?):\/\/)?(\*|(?:\*\.)?[a-z0-9.-]+)(?::(\*|\d+))?\/?$/.exec(
      lower,
    );
  if (!source) return false;
  const [, scheme, host, port] = source;
  if (scheme === 'https' && origin.protocol !== 'https:') return false;
  const defaultPort = origin.protocol === 'https:' ? '443' : '80';
  if (port !== '*' && (port ?? defaultPort) !== (origin.port || defaultPort))
    return false;
  return (
    host === '*' ||
    host === origin.hostname ||
    (host.startsWith('*.') && origin.hostname.endsWith(host.slice(1)))
  );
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
    let hasAncestors = false;
    // Multiple policies may be comma-separated; every policy applies independently.
    for (const policy of csp.split(',')) {
      const directive = policy
        .split(';')
        .map((part) => part.trim())
        .find((part) => /^frame-ancestors(?:\s|$)/i.test(part));
      if (!directive) continue;
      hasAncestors = true;
      if (
        !directive
          .split(/\s+/)
          .slice(1)
          .some((token) => originAllows(token, origin))
      ) {
        return { status: 'blocked', reason: 'csp-frame-ancestors' };
      }
    }
    if (hasAncestors) return { status: 'no-block-observed' };
  }

  const xfo = headers.get('x-frame-options')?.toUpperCase().split(',');
  if (xfo?.some((part) => /^(DENY|SAMEORIGIN)$/.test(part.trim()))) {
    return { status: 'blocked', reason: 'x-frame-options' };
  }

  return { status: 'no-block-observed' };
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
    parsed.hash = '';
    const cacheKey = parsed.href;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }

    const result: NochePreviewCheckResult = {
      host,
      ...(await this.probe(cacheKey)),
    };
    if (result.status !== 'unknown') {
      this.cache.set(cacheKey, { result, expiresAt: now + CACHE_TTL_MS });
      if (this.cache.size > CACHE_MAX) {
        const oldest = this.cache.keys().next();
        if (!oldest.done) this.cache.delete(oldest.value);
      }
    }
    return result;
  }

  private async probe(startUrl: string): Promise<ProbeVerdict> {
    let current = startUrl;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await this.fetchHeaders(current, signal);
      if (!response) return { status: 'unknown', reason: 'unavailable' };

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        const next = location && URL.parse(location, current);
        const safeNext = next && nochePreviewUrl(next.href);
        if (!safeNext) return { status: 'unknown', reason: 'redirect' };
        current = safeNext;
        continue;
      }

      if (!response.ok || response.status === 204 || response.status === 205)
        return { status: 'unknown', reason: 'http-status' };

      return inspectFramingHeaders(response.headers);
    }
    return { status: 'unknown', reason: 'redirect' };
  }

  private async fetchHeaders(url: string, signal: AbortSignal) {
    try {
      // Use the iframe's navigation method. HEAD can return a different framing policy.
      const res = await fetch(url, {
        redirect: 'manual',
        dispatcher: guardedAgent(false),
        headers: {
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'sec-fetch-dest': 'iframe',
          'sec-fetch-site': 'cross-site',
          'user-agent': USER_AGENT,
        },
        signal,
      });
      void res.body?.cancel().catch(() => undefined);
      return res;
    } catch {
      return null;
    }
  }
}
