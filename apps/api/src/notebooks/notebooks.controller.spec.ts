import { BadGatewayException, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { NotebooksController } from './notebooks.controller';

function mockResponse() {
  const headers: Record<string, string> = {};
  const handlers: Record<string, () => void> = {};
  const res = {
    headers,
    statusCode: 200,
    destroyed: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    on(event: string, handler: () => void) {
      handlers[event] = handler;
      return this;
    },
    end: () => undefined,
    destroy() {
      this.destroyed = true;
    },
  };
  return { res: res as unknown as Response, headers, handlers, resRaw: res };
}

const ID = '1qkq_DCL5upSqETPLjN0lhcKaNh-M96Wh';

describe('NotebooksController', () => {
  let controller: NotebooksController;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    controller = new NotebooksController();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('rejects malformed ids', async () => {
    await expect(
      controller.stream('bad id!', {} as Request, mockResponse().res),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('proxies Drive with range passthrough and inline disposition', async () => {
    let calledUrl = '';
    let calledRange: string | undefined;
    globalThis.fetch = (async (
      url: unknown,
      init?: { headers?: Record<string, string> },
    ) => {
      calledUrl = String(url);
      calledRange = init?.headers?.['Range'];
      return {
        status: 206,
        headers: new Headers({
          'content-type': 'video/mp4',
          'content-range': 'bytes 0-1023/1000',
          'accept-ranges': 'bytes',
        }),
        body: null,
      } as Response;
    }) as typeof fetch;

    const { res, headers } = mockResponse();
    await controller.stream(
      ID,
      { headers: { range: 'bytes=0-1023' } } as unknown as Request,
      res,
    );

    expect(calledUrl).toContain('drive.google.com/uc?export=download&id=');
    expect(calledRange).toBe('bytes=0-1023');
    expect(headers['content-type']).toBe('video/mp4');
    expect(headers['content-range']).toBe('bytes 0-1023/1000');
    expect(headers['content-disposition']).toBe('inline');
  });

  it('aborts the upstream fetch when the client disconnects', async () => {
    let signal: AbortSignal | undefined;
    globalThis.fetch = (async (
      _url: unknown,
      init?: { signal?: AbortSignal },
    ) => {
      signal = init?.signal;
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'video/mp4' }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            // never closes: simulates a long stream
          },
        }),
      } as Response;
    }) as typeof fetch;

    const { res, handlers } = mockResponse();
    await controller.stream(ID, { headers: {} } as unknown as Request, res);

    expect(signal).toBeDefined();
    expect(signal!.aborted).toBe(false);
    handlers['close']();
    expect(signal!.aborted).toBe(true);
  });

  it('fails as bad gateway when Drive errors', async () => {
    globalThis.fetch = (async () =>
      ({
        status: 403,
        headers: new Headers(),
        body: null,
      }) as Response) as typeof fetch;
    await expect(
      controller.stream(
        ID,
        { headers: {} } as unknown as Request,
        mockResponse().res,
      ),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });
});
