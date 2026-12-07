import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Ends every Claude connection of a user. Called when the account stops being
 * an active admin, so a connection cannot come back with the role.
 */
export async function revokeUserGrants(db: Db, userId: string): Promise<void> {
  await db.oauthGrant.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
