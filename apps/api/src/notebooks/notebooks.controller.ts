import {
  BadGatewayException,
  Controller,
  Get,
  NotFoundException,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { Roles } from '@all-in-one/api/auth';

const DRIVE_ID = /^[A-Za-z0-9_-]{20,}$/;
// Bytes media elements may need for one seek; passed straight to Drive.
const PASSTHROUGH_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
];

/**
 * Admin-only proxy for the private notebooks gallery: streams a Drive file
 * with Range support so native <video>/<audio> players in the apps get
 * seeking and fullscreen. Browsers refuse Drive's own download responses
 * inside media elements, hence this same-origin hop. The id is validated
 * and the host is fixed, so this cannot be used as an open proxy.
 */
@Roles('ADMIN')
@Controller('notebooks')
export class NotebooksController {
  @Get('stream')
  async stream(
    @Query('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (!id || !DRIVE_ID.test(id)) {
      throw new NotFoundException();
    }
    const range = request.headers.range;
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
        { redirect: 'follow', headers: range ? { Range: range } : {} },
      );
    } catch {
      throw new BadGatewayException();
    }
    if (upstream.status !== 200 && upstream.status !== 206) {
      throw new BadGatewayException();
    }
    response.status(upstream.status);
    for (const header of PASSTHROUGH_HEADERS) {
      const value = upstream.headers.get(header);
      if (value) response.setHeader(header, value);
    }
    // Same-origin media element: must be inline, never an attachment.
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Cache-Control', 'private, max-age=3600');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (upstream.body) {
      Readable.fromWeb(upstream.body as never).pipe(response);
    } else {
      response.end();
    }
  }
}
