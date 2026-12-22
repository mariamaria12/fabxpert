import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUserCache, type CachedPrincipal } from './auth-user-cache.service';
import type { AuthenticatedUser } from './jwt.strategy';

/** Resolves a user id to the account allowed to act, for every kind of credential. */
@Injectable()
export class AuthPrincipalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthUserCache,
  ) {}

  /**
   * Null when the account is missing, inactive or deleted, or when the login
   * token (`issuedAt`, in seconds) predates the account's `sessionsValidFrom`.
   */
  async resolve(userId: string, issuedAt?: number): Promise<AuthenticatedUser | null> {
    let principal = this.cache.get(userId);
    if (principal === undefined) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, isActive: true, deletedAt: true, sessionsValidFrom: true },
      });

      principal =
        user && user.isActive && !user.deletedAt
          ? { user: { id: user.id, role: user.role }, sessionsValidFrom: user.sessionsValidFrom }
          : null;
      this.cache.set(userId, principal);
    }

    if (!principal || isIssuedBefore(issuedAt, principal)) {
      return null;
    }
    return principal.user;
  }
}

/**
 * `iat` has whole seconds, so it is compared to the second the sessions start
 * in: a login in that same second, right after the account came back, counts.
 */
function isIssuedBefore(issuedAt: number | undefined, principal: CachedPrincipal): boolean {
  if (issuedAt === undefined || !principal.sessionsValidFrom) {
    return false;
  }
  return issuedAt < Math.floor(principal.sessionsValidFrom.getTime() / 1000);
}
