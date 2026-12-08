import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import * as z from 'zod/mini';
import {
  AuthService,
  type AuthUser,
  CurrentUser,
  Public,
} from '@all-in-one/api/auth';
import { isAllowedSessionOrigin, isExtensionOrigin } from './extension-cors';
import {
  type ExtensionNewTabSummary,
  ExtensionService,
  isValidConnectState,
} from './extension.service';

const exchangeCodeSchema = z.object({
  code: z.string().check(z.minLength(16), z.maxLength(256)),
  state: z.string().check(z.minLength(16), z.maxLength(128)),
});

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function renderConnectHtml(code: string, state: string): string {
  return `<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>اتصال افزونهٔ تب جدید پشتت‌گرم</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        background: #f5f7f8;
        color: #111827;
      }
      main {
        max-width: 420px;
        width: 100%;
        background: #ffffff;
        border: 1px solid #e5e7eb;
        border-radius: 16px;
        padding: 24px;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
        text-align: center;
      }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; line-height: 1.7; color: #4b5563; margin: 0; }
    </style>
  </head>
  <body>
    <main
      id="poshtetgarm-extension-connect"
      data-code="${escapeHtmlAttr(code)}"
      data-state="${escapeHtmlAttr(state)}"
    >
      <h1>اتصال به افزونهٔ پشتت‌گرم</h1>
      <p id="connect-status">در حال تکمیل اتصال امن به افزونهٔ تب جدید پشتت‌گرم…</p>
    </main>
  </body>
</html>`;
}

@Controller('extension')
export class ExtensionController {
  constructor(
    private readonly extension: ExtensionService,
    private readonly auth: AuthService,
  ) {}

  /**
   * First-party top-level handoff page for the browser extension.
   * Because top-level GET navigations carry the `SameSite=Lax` `aio_session` cookie,
   * signed-in users immediately receive a 120s single-use connect code for the extension's
   * content script; signed-out users are redirected to `/app/login` and returned here.
   */
  @Public()
  @Get('connect')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async connect(
    @Query('state') state: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (!isValidConnectState(state)) {
      throw new BadRequestException('پارامتر اتصال معتبر نیست.');
    }
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );

    const user = await this.auth.verifySessionCookie(request.headers.cookie);
    if (!user) {
      const returnPath = `/extension-connect?state=${encodeURIComponent(state)}`;
      response.redirect(
        302,
        `/app/login?redirect=${encodeURIComponent(returnPath)}`,
      );
      return;
    }

    const code = this.extension.createConnectCode(user.id, state);
    response
      .type('text/html; charset=utf-8')
      .send(renderConnectHtml(code, state));
  }

  /**
   * Exchanges a short-lived single-use connect code for a scoped extension Bearer token.
   * Restricted to browser extension origins (`chrome-extension://` or `moz-extension://`).
   */
  @Public()
  @Post('exchange')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  exchange(
    @Body({ schema: exchangeCodeSchema })
    body: z.infer<typeof exchangeCodeSchema>,
    @Req() request: Request,
  ) {
    if (!isExtensionOrigin(request.headers.origin)) {
      throw new ForbiddenException('Request origin is not allowed.');
    }
    return this.extension.exchangeConnectCode(body.code, body.state);
  }

  /**
   * Exchanges an active Poshtetgarm session (same-origin cookie or existing extension bearer token)
   * for a fresh scoped extension bearer token. Never exposes CORS to web origins.
   */
  @Get('session')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  session(@CurrentUser() user: AuthUser, @Req() request: Request) {
    if (!isAllowedSessionOrigin(request.headers.origin, request.headers.host)) {
      throw new ForbiddenException('Request origin is not allowed.');
    }
    return this.extension.session(user.id);
  }

  /** Lightweight aggregated payload for the browser New Tab extension. */
  @Get('newtab')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  newTab(@CurrentUser() user: AuthUser): Promise<ExtensionNewTabSummary> {
    return this.extension.newTabSummary(user.id);
  }
}
