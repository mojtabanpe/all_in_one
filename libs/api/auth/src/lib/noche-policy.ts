import type { ConfigService } from '@nestjs/config';
import {
  canAccessNocheRole,
  DEFAULT_NOCHE_ACCESS_MODE,
  NOCHE_ACCESS_MODES,
  type NocheAccessMode,
  type Role,
} from '@all-in-one/shared/schemas';

export function nocheMode(config: ConfigService): NocheAccessMode {
  const mode = config.get<string>('NOCHE_ACCESS_MODE')?.trim();
  return (NOCHE_ACCESS_MODES as readonly string[]).includes(mode ?? '')
    ? (mode as NocheAccessMode)
    : DEFAULT_NOCHE_ACCESS_MODE;
}

export function hasNocheAccess(
  config: ConfigService,
  user: { id: string; role: Role } | null | undefined,
): boolean {
  if (!user) return false;
  const mode = nocheMode(config);
  if (canAccessNocheRole(user.role, mode)) return true;
  return (
    mode === 'beta' &&
    (config.get<string>('NOCHE_BETA_USER_IDS') ?? '')
      .split(',')
      .some((id) => id.trim() === user.id)
  );
}
