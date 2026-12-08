import {
  ForbiddenException,
  type ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '@all-in-one/api/db';
import { IS_PUBLIC, ROLES } from './auth.decorators';
import {
  AuthGuard,
  EXTENSION_TOKEN_AUDIENCE,
  readCookie,
  SESSION_COOKIE,
} from './auth.guard';
import { AuthService } from './auth.service';

const jwt = new JwtService({ secret: 'test-secret-test-secret-test-secret' });

function context(
  cookie: string | undefined,
  meta: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
) {
  const headers: Record<string, string> = { ...extraHeaders };
  if (cookie) headers['cookie'] = cookie;
  const request: Record<string, unknown> = { headers };
  const handler = () => undefined;
  for (const [key, value] of Object.entries(meta))
    Reflect.defineMetadata(key, value, handler);
  const ctx = {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { ctx, request };
}

/** Users the guard can look up: u1 is a customer whose password was changed once. */
const users: Record<string, { role: string; sessionVersion: number }> = {
  u1: { role: 'CUSTOMER', sessionVersion: 1 },
};
const prisma = {
  user: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      users[where.id] ?? null,
  },
} as unknown as PrismaService;

describe('AuthGuard', () => {
  const guard = new AuthGuard(jwt, new Reflector(), prisma);

  it('lets public routes through without a session', async () => {
    await expect(
      guard.canActivate(context(undefined, { [IS_PUBLIC]: true }).ctx),
    ).resolves.toBe(true);
  });

  it('rejects requests without a session cookie', async () => {
    await expect(
      guard.canActivate(context(undefined).ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a forged token', async () => {
    await expect(
      guard.canActivate(context(`${SESSION_COOKIE}=a.b.c`).ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('sets request.user from a valid session', async () => {
    const token = await jwt.signAsync({ sub: 'u1', role: 'CUSTOMER', sv: 1 });
    const { ctx, request } = context(`theme=dark; ${SESSION_COOKIE}=${token}`);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request['user']).toEqual({ id: 'u1', role: 'CUSTOMER' });
  });

  it('enforces @Roles', async () => {
    const token = await jwt.signAsync({ sub: 'u1', role: 'CUSTOMER', sv: 1 });
    await expect(
      guard.canActivate(
        context(`${SESSION_COOKIE}=${token}`, { [ROLES]: ['ADMIN'] }).ctx,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects a session from before the last password change', async () => {
    const token = await jwt.signAsync({ sub: 'u1', role: 'CUSTOMER', sv: 0 });
    await expect(
      guard.canActivate(context(`${SESSION_COOKIE}=${token}`).ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a session of a deleted user', async () => {
    const token = await jwt.signAsync({ sub: 'gone', role: 'CUSTOMER', sv: 0 });
    await expect(
      guard.canActivate(context(`${SESSION_COOKIE}=${token}`).ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts a valid browser extension bearer token', async () => {
    const token = await jwt.signAsync({
      sub: 'u1',
      role: 'CUSTOMER',
      sv: 1,
      aud: EXTENSION_TOKEN_AUDIENCE,
    });
    const { ctx, request } = context(
      undefined,
      {},
      { authorization: `Bearer ${token}` },
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request['user']).toEqual({ id: 'u1', role: 'CUSTOMER' });
  });

  it('rejects a regular session JWT sent as Bearer token', async () => {
    const token = await jwt.signAsync({ sub: 'u1', role: 'CUSTOMER', sv: 1 });
    const { ctx } = context(
      undefined,
      {},
      { authorization: `Bearer ${token}` },
    );
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('does not fall back to the session cookie when Authorization header is invalid', async () => {
    const cookieToken = await jwt.signAsync({
      sub: 'u1',
      role: 'CUSTOMER',
      sv: 1,
    });
    const { ctx } = context(
      `${SESSION_COOKIE}=${cookieToken}`,
      {},
      { authorization: 'Bearer invalid.token.here' },
    );
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects an extension JWT placed inside the session cookie', async () => {
    const extToken = await jwt.signAsync({
      sub: 'u1',
      role: 'CUSTOMER',
      sv: 1,
      aud: EXTENSION_TOKEN_AUDIENCE,
    });
    await expect(
      guard.canActivate(context(`${SESSION_COOKIE}=${extToken}`).ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revokes an extension bearer token when sessionVersion changes', async () => {
    const token = await jwt.signAsync({
      sub: 'u1',
      role: 'CUSTOMER',
      sv: 0,
      aud: EXTENSION_TOKEN_AUDIENCE,
    });
    const { ctx } = context(
      undefined,
      {},
      { authorization: `Bearer ${token}` },
    );
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('treats malformed percent-encoded session cookies as signed out instead of throwing URIError (regression F3)', async () => {
    const authService = new AuthService(prisma, jwt, {} as never, {} as never);
    for (const bad of ['%', '%2', '%ZZ']) {
      const header = `${SESSION_COOKIE}=${bad}`;
      expect(readCookie(header, SESSION_COOKIE)).toBeUndefined();
      await expect(authService.verifySessionCookie(header)).resolves.toBeNull();
      await expect(
        guard.canActivate(context(header).ctx),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(
      readCookie(`foo=bar; ${SESSION_COOKIE}=abc%20123`, SESSION_COOKIE),
    ).toBe('abc 123');
  });
});
