import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '@all-in-one/api/db';
import { AuthService, toUser } from './auth.service';
import type { MailService } from './mail.service';

describe('account mobile navigation', () => {
  const account = {
    id: '0199f1f0-6a8e-7c3b-9a52-3f0c2b1e4d5a',
    role: 'CUSTOMER',
    enabledApplets: ['english', 'health'],
    mobileNavSections: null,
    passwordHash: null,
    email: null,
    phone: null,
    name: null,
    createdAt: new Date(),
  } as const;

  const setup = (role: 'ADMIN' | 'CUSTOMER') => {
    const row = { ...account, role };
    const user = {
      findUnique: vi.fn().mockResolvedValue(row),
      update: vi.fn(async ({ data }) => ({ ...row, ...data })),
    };
    const service = new AuthService(
      { user } as unknown as PrismaService,
      {} as JwtService,
      {} as MailService,
      {} as ConfigService,
    );
    return { service, user };
  };

  it('distinguishes accounts using the defaults from accounts that cleared their shortcuts', async () => {
    const { service, user } = setup('CUSTOMER');
    expect(
      toUser(account as unknown as Parameters<typeof toUser>[0]),
    ).not.toHaveProperty('mobileNavSections');
    const updated = await service.updateMobileNav(account.id, []);
    expect(user.update).toHaveBeenCalledWith({
      where: { id: account.id },
      data: { mobileNavSections: [] },
    });
    expect(toUser(updated).mobileNavSections).toEqual([]);
  });

  it('accepts Noche for admins only and rejects applets excluded from the workspace', async () => {
    const customer = setup('CUSTOMER');
    await expect(
      customer.service.updateMobileNav(account.id, ['noche']),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      customer.service.updateMobileNav(account.id, ['expenses']),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(customer.user.update).not.toHaveBeenCalled();
    const admin = setup('ADMIN');
    const updated = await admin.service.updateMobileNav(account.id, [
      'noche',
      'english',
    ]);
    expect(toUser(updated).mobileNavSections).toEqual(['noche', 'english']);
    expect(toUser({ ...updated, role: 'CUSTOMER' }).mobileNavSections).toEqual([
      'english',
    ]);
  });
});
