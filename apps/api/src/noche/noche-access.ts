import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hasNocheAccess, nocheMode, type AuthUser } from '@all-in-one/api/auth';
import { PrismaService } from '@all-in-one/api/db';
import type { Role } from '@all-in-one/shared/schemas';

const NOCHE_FORBIDDEN = {
  code: 'NOCHE_UNAVAILABLE',
  message: 'نوچه موقتاً در دسترس نیست.',
};

@Injectable()
export class NocheAccessService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  mode() {
    return nocheMode(this.config);
  }

  canAccessUser(user: { id: string; role: Role } | null | undefined): boolean {
    return hasNocheAccess(this.config, user);
  }

  async canAccessUserId(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    return this.canAccessUser(user);
  }

  async assertCanAccessUserId(userId: string): Promise<void> {
    if (!(await this.canAccessUserId(userId))) {
      throw new ForbiddenException(NOCHE_FORBIDDEN);
    }
  }
}

@Injectable()
export class NocheAccessGuard implements CanActivate {
  constructor(private readonly access: NocheAccessService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    if (!this.access.canAccessUser(request.user)) {
      throw new ForbiddenException(NOCHE_FORBIDDEN);
    }
    return true;
  }
}
