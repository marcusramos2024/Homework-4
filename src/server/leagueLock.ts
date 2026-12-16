import type { Prisma } from "@/generated/prisma/client";

export type LockedLeague = { publishedAt: Date | null };

/**
 * Locks the league row until the transaction ends, so these run one at a time per league:
 * setup edits (leagueService, via editLocked), blackout adds and removes (blackoutService),
 * adding team members (memberService, which doesn't check publishedAt: rosters stay open),
 * generating and publishing the schedule (scheduleService), and cancelling, closing a venue,
 * approving and rejecting reschedule proposals (rescheduleService). Returns publishedAt as
 * read under the lock, or null if the league doesn't exist. Each caller checks publishedAt
 * from here, in the same transaction, so nothing can slip in after publish. Anything new that
 * assigns games to slots must take this lock too.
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
