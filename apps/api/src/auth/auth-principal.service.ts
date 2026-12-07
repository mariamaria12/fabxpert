import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUserCache } from './auth-user-cache.service';
import type { AuthenticatedUser } from './jwt.strategy';

/** Resolves a user id to the account allowed to act, for every kind of credential. */
@Injectable()
export class AuthPrincipalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthUserCache,
  ) {}

  /** Null when the account is missing, inactive or deleted. */
  async resolve(userId: string): Promise<AuthenticatedUser | null> {
    const cached = this.cache.get(userId);
    if (cached !== undefined) {
      return cached;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true, deletedAt: true },
    });

    const principal =
      user && user.isActive && !user.deletedAt ? { id: user.id, role: user.role } : null;
    this.cache.set(userId, principal);
    return principal;
  }
}
