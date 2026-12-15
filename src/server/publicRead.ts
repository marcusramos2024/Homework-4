import type { PublicSchedule } from "./publicReadService";
import { createPublicRead } from "./publicReadService";

/**
 * Public, unauthenticated reads. Only published, non-personal data (ADR-4).
 * db is imported on first call, not at module load: `next build` collects page config for
 * this route without DATABASE_URL (CI builds have none), and db.ts throws if it is unset.
 */
export async function getPublishedSchedule(leagueId: unknown): Promise<PublicSchedule | null> {
  const { db } = await import("./db");
  return createPublicRead(db).getPublishedSchedule(leagueId);
}

export type { PublicGame, PublicSchedule } from "./publicReadService";
