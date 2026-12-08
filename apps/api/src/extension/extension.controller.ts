import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { type AuthUser, CurrentUser } from '@all-in-one/api/auth';
import { isAllowedSessionOrigin } from './extension-cors';
import {
  type ExtensionNewTabSummary,
  ExtensionService,
} from './extension.service';

@Controller('extension')
export class ExtensionController {
  constructor(private readonly extension: ExtensionService) {}

  /**
   * Exchanges an active Poshtetgarm session (cookie or existing extension bearer token)
   * for a scoped extension bearer token. Never exposes CORS to web origins.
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
