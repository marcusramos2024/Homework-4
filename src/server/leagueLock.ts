import type { Prisma } from "@/generated/prisma/client";

export type LockedLeague = { publishedAt: Date | null };

/**
 * Locks the league row until the transaction ends, so setup edits, blackout edits,
 * generating and publishing for one league run one at a time. Returns the league's
 * publishedAt as read under the lock, or null if the league doesn't exist. Anything that
 * must not change after publish checks publishedAt from here, inside the same transaction.
 * Tagged template: Prisma parameterizes leagueId.
 */
export async function lockLeague(
  tx: Prisma.TransactionClient,
  leagueId: string,
): Promise<LockedLeague | null> {
  const rows = await tx.$queryRaw<LockedLeague[]>`
    SELECT "publishedAt" FROM "League" WHERE id = ${leagueId} FOR UPDATE`;
  return rows[0] ?? null;
}
