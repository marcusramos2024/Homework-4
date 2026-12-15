import { db } from "./db";
import { createPublicRead, type PublicSchedule } from "./publicReadService";

const publicRead = createPublicRead(db);

/** Public, unauthenticated reads. Only published, non-personal data (ADR-4). */
export async function getPublishedSchedule(leagueId: unknown): Promise<PublicSchedule | null> {
  return publicRead.getPublishedSchedule(leagueId);
}

export type { PublicGame, PublicSchedule } from "./publicReadService";
