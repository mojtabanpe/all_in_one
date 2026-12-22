import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuthUser } from '@all-in-one/api/auth';
import {
  LEARNKIT_ORIGIN,
  LEARNKIT_PLAN_REQUIRED_CODE,
  LEARNKIT_UID_PATTERN,
} from '@all-in-one/shared/schemas';
import type { BillingService } from '../billing/billing.service';
import { LearnkitController } from './learnkit.controller';
import {
  deriveLearnkitUid,
  type LearnkitFetchFn,
  LearnkitService,
} from './learnkit.service';

const customer: AuthUser = {
  id: '0199f1f0-6a8e-7c3b-9a52-3f0c2b1e4d5a',
  email: 'learner@example.com',
  role: 'CUSTOMER',
  name: 'Learner',
};

const admin: AuthUser = {
  ...customer,
  id: '0199f1f0-6a8e-7c3b-9a52-3f0c2b1e4d5b',
  role: 'ADMIN',
};

function createService(opts: {
  isPaid?: boolean;
  hostKey?: string;
  baseUrl?: string;
  proxyUrl?: string;
  proxyFetchFn?: LearnkitFetchFn;
}) {
  const billing = {
    isPaid: vi.fn().mockResolvedValue(opts.isPaid ?? false),
  } as unknown as BillingService;
  const values: Record<string, string | undefined> = {
    LEARNKIT_SERVER_KEY: opts.hostKey,
    LEARNKIT_BASE_URL: opts.baseUrl,
    LEARNKIT_PROXY_URL: opts.proxyUrl,
  };
  const config = {
    get: vi.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  return {
    service: new LearnkitService(billing, config, opts.proxyFetchFn),
    billing,
    config,
  };
}

describe('deriveLearnkitUid', () => {
  it('returns a deterministic non-personal id matching LearnKit constraints', () => {
    const uid = deriveLearnkitUid(customer.id);
    expect(uid).toBe(deriveLearnkitUid(customer.id));
    expect(uid).not.toBe(deriveLearnkitUid(admin.id));
    expect(LEARNKIT_UID_PATTERN.test(uid)).toBe(true);
    expect(uid).not.toContain(customer.email);
    expect(uid).not.toContain(customer.id);
  });
});

describe('LearnkitService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects free customers with 403 LEARNKIT_PLAN_REQUIRED without calling LearnKit', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { service, billing } = createService({
      isPaid: false,
      hostKey: 's'.repeat(40),
    });

    await expect(service.issueSession(customer)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HttpException &&
        err.getStatus() === HttpStatus.FORBIDDEN &&
        (err.getResponse() as { code?: string }).code ===
          LEARNKIT_PLAN_REQUIRED_CODE,
    );
    expect(billing.isPaid).toHaveBeenCalledWith(customer.id);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('issues a session token for paid customers with Bearer auth and returns expiresIn', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'lk_tok_123', expires_in: 1800 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const key = 'secret-key-' + 'x'.repeat(32);
    const { service } = createService({ isPaid: true, hostKey: key });

    const result = await service.issueSession(customer);
    expect(result).toEqual({ token: 'lk_tok_123', expiresIn: 1800 });

    const expectedUid = deriveLearnkitUid(customer.id);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${LEARNKIT_ORIGIN}/api/v2/poshtetgarm/session/${expectedUid}`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
        }),
      }),
    );
  });

  it('allows admins without checking isPaid', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'lk_admin', expires_in: 900 }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const { service, billing } = createService({
      isPaid: false,
      hostKey: 'k'.repeat(32),
      baseUrl: 'http://127.0.0.1:8787/',
    });

    const result = await service.issueSession(admin);
    expect(result).toEqual({ token: 'lk_admin', expiresIn: 900 });
    expect(billing.isPaid).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith(
      `http://127.0.0.1:8787/api/v2/poshtetgarm/session/${deriveLearnkitUid(admin.id)}`,
      expect.anything(),
    );
  });

  it('returns 503 when LEARNKIT_SERVER_KEY is missing', async () => {
    const { service } = createService({ isPaid: true, hostKey: '   ' });
    await expect(service.issueSession(customer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('maps upstream HTTP errors to 502 without leaking secrets', async () => {
    const key = 'super-secret-host-key-1234567890';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('forbidden', { status: 403 })),
    );
    const { service } = createService({ isPaid: true, hostKey: key });

    await expect(service.issueSession(customer)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof BadGatewayException && !err.message.includes(key),
    );
  });

  it('maps invalid JSON or missing token to 502 and network failures to 503', async () => {
    const { service } = createService({
      isPaid: true,
      hostKey: 'k'.repeat(32),
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ token: '' }), { status: 200 }),
        ),
    );
    await expect(service.issueSession(customer)).rejects.toBeInstanceOf(
      BadGatewayException,
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValueOnce(new TypeError('network down')),
    );
    await expect(service.issueSession(customer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('routes non-loopback requests through LEARNKIT_PROXY_URL when configured', async () => {
    const directFetch = vi.fn();
    vi.stubGlobal('fetch', directFetch);
    const proxyFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'lk_proxied', expires_in: 1800 }), {
        status: 200,
      }),
    );
    const key = 'k'.repeat(32);
    const { service } = createService({
      isPaid: true,
      hostKey: key,
      proxyUrl: 'http://127.0.0.1:7890',
      proxyFetchFn: proxyFetch as unknown as LearnkitFetchFn,
    });

    const result = await service.issueSession(customer);
    expect(result).toEqual({ token: 'lk_proxied', expiresIn: 1800 });
    expect(directFetch).not.toHaveBeenCalled();
    expect(proxyFetch).toHaveBeenCalledWith(
      `${LEARNKIT_ORIGIN}/api/v2/poshtetgarm/session/${deriveLearnkitUid(customer.id)}`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
        }),
      }),
    );
  });

  it('bypasses proxy for loopback LEARNKIT_BASE_URL', async () => {
    const directFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'lk_local', expires_in: 600 }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', directFetch);
    const proxyFetch = vi.fn();
    const { service } = createService({
      isPaid: true,
      hostKey: 'k'.repeat(32),
      baseUrl: 'http://127.0.0.1:8787',
      proxyUrl: 'http://127.0.0.1:7890',
      proxyFetchFn: proxyFetch as unknown as LearnkitFetchFn,
    });

    const result = await service.issueSession(customer);
    expect(result).toEqual({ token: 'lk_local', expiresIn: 600 });
    expect(proxyFetch).not.toHaveBeenCalled();
    expect(directFetch).toHaveBeenCalledOnce();
  });

  it('does not leak proxy details or secrets when proxied request fails', async () => {
    const warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const proxySecret = 'http://proxy-user:super-secret@127.0.0.1:17890';
    const key = 'host-key-' + 'z'.repeat(32);
    const proxyFetch = vi
      .fn()
      .mockRejectedValue(new TypeError(`connect failed via ${proxySecret}`));
    const { service } = createService({
      isPaid: true,
      hostKey: key,
      proxyUrl: proxySecret,
      proxyFetchFn: proxyFetch as unknown as LearnkitFetchFn,
    });

    await expect(service.issueSession(customer)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(warnSpy).toHaveBeenCalledWith(
      'LearnKit session request failed (proxy): TypeError',
    );
    const logged = JSON.stringify(warnSpy.mock.calls);
    expect(logged).not.toContain(proxySecret);
    expect(logged).not.toContain(key);
  });

  it('exposes session endpoint with no-store headers and requires auth', () => {
    const isPublic = Reflect.getMetadata(
      'isPublic',
      LearnkitController.prototype.issueSession,
    );
    expect(isPublic).toBeFalsy();
    const headers = Reflect.getMetadata(
      '__headers__',
      LearnkitController.prototype.issueSession,
    ) as Array<{ name: string; value: string }>;
    expect(headers).toEqual(
      expect.arrayContaining([
        { name: 'Cache-Control', value: 'no-store' },
        { name: 'Pragma', value: 'no-cache' },
      ]),
    );
  });
});
