import {
  BadGatewayException,
  Controller,
  Get,
  NotFoundException,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { Roles } from '@all-in-one/api/auth';

const DRIVE_ID = /^[A-Za-z0-9_-]{20,}$/;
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
  // Media players legitimately open many ranged requests per page (metadata +
  // seeks), so this path gets a higher limit than the global default.
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Get('stream')
  async stream(
    @Query('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (!id || !DRIVE_ID.test(id)) {
      throw new NotFoundException();
    }
    const abort = new AbortController();
    // Hear the client leave from the first moment, not only once Drive has answered.
    response.on('close', () => abort.abort());
    const range = request.headers.range;
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
        {
          redirect: 'follow',
          headers: range ? { Range: range } : {},
          signal: abort.signal,
        },
      );
    } catch (error) {
      // Client went away while we were still connecting: nothing to report.
      if (abort.signal.aborted) return;
      throw new BadGatewayException();
    }
    if (upstream.status !== 200 && upstream.status !== 206) {
      throw new BadGatewayException();
    }
    if (abort.signal.aborted || response.destroyed) {
      // Client left while Drive was answering: drop the body so its socket is released.
      await upstream.body?.cancel().catch(() => undefined);
      return;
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
    if (!upstream.body) {
      response.end();
      return;
    }
    const upstreamStream = Readable.fromWeb(upstream.body as never);
    // Client disconnect (aborted media request) or an upstream failure must
    // cancel the Drive fetch and release its socket: never leak, never crash.
    const cancel = () => {
      if (!abort.signal.aborted) abort.abort();
      upstreamStream.destroy();
    };
    response.on('close', cancel);
    response.on('error', cancel);
    upstreamStream.on('error', () => {
      cancel();
      response.destroy();
    });
    upstreamStream.pipe(response);
  }
}
