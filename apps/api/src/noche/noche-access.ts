import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '@all-in-one/api/auth';
import { PrismaService } from '@all-in-one/api/db';
import {
  canAccessNocheRole,
  NOCHE_ACCESS_MODES,
  type NocheAccessMode,
  type Role,
} from '@all-in-one/shared/schemas';

const NOCHE_FORBIDDEN_MESSAGE =
  'دسترسی به دستیار نوچه فعلاً فقط برای مدیر فعال است.';

/**
 * Centralized access policy for Noocheh ("نوچه").
 * Phase 1 defaults to `admin_only` and can be expanded later via env
 * (`NOCHE_ACCESS_MODE=beta` + `NOCHE_BETA_USER_IDS`, or `public`) without changing call sites.
 */
@Injectable()
export class NocheAccessService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  mode(): NocheAccessMode {
    const raw = this.config.get<string>('NOCHE_ACCESS_MODE')?.trim();
    return (NOCHE_ACCESS_MODES as readonly string[]).includes(raw ?? '')
      ? (raw as NocheAccessMode)
      : 'admin_only';
  }

  private betaUserIds(): Set<string> {
    const raw = this.config.get<string>('NOCHE_BETA_USER_IDS') ?? '';
    return new Set(
      raw
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
  }

  canAccessRole(role: Role | null | undefined): boolean {
    return canAccessNocheRole(role, this.mode());
  }

  canAccessUser(user: { id: string; role: Role } | null | undefined): boolean {
    if (!user) return false;
    const mode = this.mode();
    if (mode === 'public') return true;
    if (user.role === 'ADMIN') return true;
    if (mode === 'beta') return this.betaUserIds().has(user.id);
    return false;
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
      throw new ForbiddenException(NOCHE_FORBIDDEN_MESSAGE);
    }
  }
}

@Injectable()
export class NocheAccessGuard implements CanActivate {
  constructor(private readonly access: NocheAccessService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    if (!this.access.canAccessUser(request.user)) {
      throw new ForbiddenException(NOCHE_FORBIDDEN_MESSAGE);
    }
    return true;
  }
}
