import {
  BadRequestException,
  type ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type JwtService } from '@nestjs/jwt';
import { AuthGuard, IS_PUBLIC, ROLES } from '@all-in-one/api/auth';
import { type PrismaService } from '@all-in-one/api/db';
import { fetch } from 'undici';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NocheAccessGuard } from './noche-access';
import {
  inspectFramingHeaders,
  NochePreviewService,
} from './noche-preview.service';

vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: vi.fn(),
}));

describe('inspectFramingHeaders (PG-053)', () => {
  it('blocks X-Frame-Options DENY and SAMEORIGIN', () => {
    expect(
      inspectFramingHeaders(new Headers({ 'x-frame-options': 'DENY' })),
    ).toEqual({
      status: 'blocked',
      reason: 'x-frame-options',
    });

    expect(
      inspectFramingHeaders(new Headers({ 'x-frame-options': 'sameorigin' })),
    ).toEqual({
      status: 'blocked',
      reason: 'x-frame-options',
    });
  });

  it('blocks restrictive CSP frame-ancestors and allows matching origins', () => {
    expect(
      inspectFramingHeaders(
        new Headers({
          'content-security-policy':
            "default-src 'self'; frame-ancestors 'self' https://*.bale.ai",
        }),
      ),
    ).toMatchObject({
      status: 'blocked',
      reason: 'csp-frame-ancestors',
    });

    expect(
      inspectFramingHeaders(
        new Headers({
          'content-security-policy': "frame-ancestors 'none'",
          'x-frame-options': 'DENY',
        }),
      ),
    ).toMatchObject({
      status: 'blocked',
      reason: 'csp-frame-ancestors',
    });

    expect(
      inspectFramingHeaders(
        new Headers({
          'content-security-policy':
            'frame-ancestors https://poshtetgarm.ir https://*.poshtetgarm.ir',
          'x-frame-options': 'DENY',
        }),
      ),
    ).toEqual({ status: 'no-block-observed' });

    expect(
      inspectFramingHeaders(
        new Headers({ 'content-security-policy': 'frame-ancestors *' }),
      ),
    ).toEqual({ status: 'no-block-observed' });
  });

  it('allows pages with no framing restrictions', () => {
    expect(inspectFramingHeaders(new Headers())).toEqual({
      status: 'no-block-observed',
    });
  });
});

describe('NochePreviewService (PG-053)', () => {
  const fetchMock = vi.mocked(fetch);
  beforeEach(() => fetchMock.mockReset());

  it('rejects non-allowlisted, http and script URLs', async () => {
    const service = new NochePreviewService();
    for (const bad of [
      'http://www.digikala.com/product/1',
      'https://evil.example.com/',
      'https://digikala.com.evil.io/',
      'javascript:alert(1)',
      'https://digikala.com:8443/',
      'https://test:secret@divar.ir/',
    ]) {
      await expect(service.check(bad)).rejects.toThrow(BadRequestException);
    }
  });

  it('uses a public-only dispatcher and does not share results between different listings', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          headers: {
            'x-frame-options': 'DENY',
            'content-security-policy': "frame-ancestors 'none'",
          },
        }),
      )
      .mockResolvedValueOnce(new Response());

    const service = new NochePreviewService();
    const first = await service.check('https://divar.ir/v/AAA1');
    expect(first).toEqual({
      host: 'divar.ir',
      status: 'blocked',
      reason: 'csp-frame-ancestors',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://divar.ir/v/AAA1',
      expect.objectContaining({
        redirect: 'manual',
        dispatcher: expect.anything(),
      }),
    );
    expect(await service.check('https://divar.ir/v/AAA1#details')).toEqual(
      first,
    );
    expect(await service.check('https://divar.ir/v/BBB2')).toEqual({
      host: 'divar.ir',
      status: 'no-block-observed',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('checks allowed redirects and uses the same deadline across every hop', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.divar.ir/v/item' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, { headers: { 'x-frame-options': 'DENY' } }),
      );
    const result = await new NochePreviewService().check(
      'https://divar.ir/v/item',
    );
    expect(result).toEqual({
      host: 'divar.ir',
      status: 'blocked',
      reason: 'x-frame-options',
    });
    expect(fetchMock.mock.calls[1][0]).toBe('https://www.divar.ir/v/item');
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(
      fetchMock.mock.calls[0][1]?.signal,
    );
  });

  it('leaves unsafe redirects, network errors and HTTP rejections unverified', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.alibaba.ir:8443/' },
        }),
      )
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(new Response(null, { status: 490 }));
    const service = new NochePreviewService();
    expect(
      await service.check('https://www.alibaba.ir/flights/THR-MHD'),
    ).toEqual({
      host: 'alibaba.ir',
      status: 'unknown',
      reason: 'redirect',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const torob = 'https://torob.com/p/test/';
    expect(await service.check(torob)).toEqual({
      host: 'torob.com',
      status: 'unknown',
      reason: 'unavailable',
    });
    expect(await service.check(torob)).toEqual({
      host: 'torob.com',
      status: 'unknown',
      reason: 'http-status',
    });
  });

  it('requires an admin in the global guard independently of the Noche access setting', async () => {
    const { NocheController } = await import('./noche.controller');
    const handler = NocheController.prototype.checkPreview;
    expect(Reflect.getMetadata('__guards__', NocheController)).toContain(
      NocheAccessGuard,
    );
    expect(Reflect.getMetadata(IS_PUBLIC, handler)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES, handler)).toEqual(['ADMIN']);

    const request = { headers: { cookie: 'aio_session=test' } };
    const context = {
      getHandler: () => handler,
      getClass: () => NocheController,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const jwt = {
      verifyAsync: vi.fn().mockResolvedValue({ sub: 'account', sv: 0 }),
    };
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({ role: 'CUSTOMER', sessionVersion: 0 })
      .mockResolvedValueOnce({ role: 'ADMIN', sessionVersion: 0 });
    const guard = new AuthGuard(jwt as unknown as JwtService, new Reflector(), {
      user: { findUnique },
    } as unknown as PrismaService);
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
