import { BadGatewayException, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { NotebooksController } from './notebooks.controller';

function mockResponse(): Response & { headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  const res = {
    headers,
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    end: () => undefined,
  };
  return res as never;
}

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
      controller.stream('bad id!', {} as Request, mockResponse()),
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

    const res = mockResponse();
    await controller.stream(
      '1qkq_DCL5upSqETPLjN0lhcKaNh-M96Wh',
      { headers: { range: 'bytes=0-1023' } } as unknown as Request,
      res,
    );

    expect(calledUrl).toContain('drive.google.com/uc?export=download&id=');
    expect(calledRange).toBe('bytes=0-1023');
    expect(res.statusCode).toBe(206);
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.headers['content-range']).toBe('bytes 0-1023/1000');
    expect(res.headers['content-disposition']).toBe('inline');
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
        '1qkq_DCL5upSqETPLjN0lhcKaNh-M96Wh',
        { headers: {} } as unknown as Request,
        mockResponse(),
      ),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });
});
