import type { Prisma } from '@all-in-one/api/db';

/** Serialize summary and comeback claims for one account, with no network calls under the lock. */
export async function lockAccountNotices(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  await tx.$queryRaw`SELECT 1 FROM "users" WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
}
