import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NocheAccessGuard } from './noche-access';
import {
  inspectFramingHeaders,
  NochePreviewService,
} from './noche-preview.service';

describe('inspectFramingHeaders (PG-053)', () => {
  it('blocks X-Frame-Options DENY and SAMEORIGIN', () => {
    expect(
      inspectFramingHeaders(new Headers({ 'x-frame-options': 'DENY' })),
    ).toEqual({
      frameable: false,
      reason: 'x-frame-options',
      detail: 'DENY',
    });

    expect(
      inspectFramingHeaders(new Headers({ 'x-frame-options': 'sameorigin' })),
    ).toEqual({
      frameable: false,
      reason: 'x-frame-options',
      detail: 'sameorigin',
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
      frameable: false,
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
      frameable: false,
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
    ).toEqual({ frameable: true });

    expect(
      inspectFramingHeaders(
        new Headers({ 'content-security-policy': 'frame-ancestors *' }),
      ),
    ).toEqual({ frameable: true });
  });

  it('allows pages with no framing restrictions', () => {
    expect(inspectFramingHeaders(new Headers())).toEqual({ frameable: true });
  });
});

describe('NochePreviewService (PG-053)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('rejects non-allowlisted, http and script URLs', async () => {
    const service = new NochePreviewService();
    for (const bad of [
      'http://www.digikala.com/product/1',
      'https://evil.example.com/',
      'https://digikala.com.evil.io/',
      'javascript:alert(1)',
    ]) {
      await expect(service.check(bad)).rejects.toThrow(BadRequestException);
    }
  });

  it('detects framing blocks, caches per host/section, and falls back from HEAD to GET on 405', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 200,
          headers: {
            'x-frame-options': 'DENY',
            'content-security-policy': "frame-ancestors 'none'",
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const service = new NochePreviewService();
    const first = await service.check('https://divar.ir/v/AAA1');
    expect(first).toMatchObject({
      host: 'divar.ir',
      frameable: false,
      reason: 'csp-frame-ancestors',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].method).toBe('HEAD');
    expect(fetchMock.mock.calls[1][1].method).toBe('GET');

    // Second check on same host/first path segment uses cache.
    const second = await service.check('https://divar.ir/v/BBB2');
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not follow redirects outside the allowlist and stays frameable on network errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/internal' },
        }),
      )
      .mockRejectedValueOnce(new Error('timeout'));
    vi.stubGlobal('fetch', fetchMock);

    const service = new NochePreviewService();
    expect(
      await service.check('https://www.alibaba.ir/flights/THR-MHD'),
    ).toEqual({ host: 'alibaba.ir', frameable: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(
      await service.check('https://www.digikala.com/product/dkp-1/'),
    ).toEqual({ host: 'digikala.com', frameable: true });
  });

  it('keeps the admin lock on POST /noche/preview-check', async () => {
    const { NocheController } = await import('./noche.controller');
    expect(Reflect.getMetadata('__guards__', NocheController)).toContain(
      NocheAccessGuard,
    );
    expect(
      Reflect.getMetadata('isPublic', NocheController.prototype.checkPreview),
    ).toBeUndefined();
  });
});
