import { Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { AuthUser } from '@all-in-one/api/auth';

/** Runs after authentication; the global IP limiter also protects unauthenticated traffic. */
@Injectable()
export class NocheThrottleGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
  ) {
    super([{ name: 'noche', ttl: 60_000, limit: 120 }], storage, reflector);
  }

  protected override async getTracker(request: {
    user: AuthUser;
  }): Promise<string> {
    return request.user.id;
  }
}
