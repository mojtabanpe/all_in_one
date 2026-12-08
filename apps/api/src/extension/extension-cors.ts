import type { NextFunction, Request, Response } from 'express';

const EXTENSION_ORIGIN_RE = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i;

/**
 * Matches only Chrome/Edge (`chrome-extension://...`) and Firefox (`moz-extension://...`) origins.
 * Web origins (`http://`, `https://`, `null`, wildcards) are never matched.
 */
export function isExtensionOrigin(origin: string | undefined): boolean {
  return typeof origin === 'string' && EXTENSION_ORIGIN_RE.test(origin.trim());
}

/**
 * True when the request authenticates with a Bearer token rather than a session cookie.
 * `AuthGuard` never falls back to cookies when `Authorization` is present, so Bearer requests
 * are immune to cookie-based CSRF.
 */
export function isExtensionBearerRequest(request: {
  headers?: Record<string, unknown>;
}): boolean {
  const auth = request.headers?.['authorization'];
  return typeof auth === 'string' && /^Bearer\s+\S+$/i.test(auth.trim());
}

/**
 * True for `POST /api/extension/exchange` called from a browser extension origin.
 * That endpoint is `@Public()` and authenticates solely with a short-lived single-use
 * connect code (never cookies), so it is immune to cookie-based CSRF.
 */
export function isExtensionExchangeRequest(request: {
  method?: string;
  path?: string;
  originalUrl?: string;
  headers?: Record<string, unknown>;
}): boolean {
  if (request.method?.toUpperCase() !== 'POST') return false;
  const path = request.path ?? request.originalUrl?.split('?')[0];
  if (path !== '/api/extension/exchange') return false;
  const origin = request.headers?.['origin'];
  return isExtensionOrigin(typeof origin === 'string' ? origin : undefined);
}

/**
 * Checks whether an `Origin` header on `/api/extension/session` is safe:
 * either absent (non-CORS same-origin or extension fetch without Origin), an extension origin,
 * or matching the request Host. Arbitrary cross-site web origins are rejected.
 */
export function isAllowedSessionOrigin(
  origin: string | undefined,
  host: string | undefined,
): boolean {
  if (!origin) return true;
  if (isExtensionOrigin(origin)) return true;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Narrow CORS middleware for browser-extension Bearer requests under `/api/`.
 * Never enables `Access-Control-Allow-Credentials` and never opens CORS to web origins.
 */
export function applyExtensionCors(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const origin = request.headers.origin;
  if (request.path.startsWith('/api/') && isExtensionOrigin(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin as string);
    response.setHeader('Vary', 'Origin');
    response.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PATCH, DELETE, OPTIONS',
    );
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept-Language',
    );
    response.setHeader('Access-Control-Max-Age', '600');
    if (request.method === 'OPTIONS') {
      response.status(204).end();
      return;
    }
  }
  next();
}
