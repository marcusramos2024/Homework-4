import { db } from "./db";
import { createPublicRead, type PublicSchedule, type PublicStandings } from "./publicReadService";

const publicRead = createPublicRead(db);

/** Public, unauthenticated reads. Only published, non-personal data (ADR-4). */
export async function getPublishedSchedule(leagueId: unknown): Promise<PublicSchedule | null> {
  return publicRead.getPublishedSchedule(leagueId);
}

/** Public standings and playoff seeding per division. Only published leagues and confirmed scores. */
export async function getPublishedStandings(leagueId: unknown): Promise<PublicStandings | null> {
  return publicRead.getPublishedStandings(leagueId);
}

export type {
  PublicDivisionStandings,
  PublicGame,
  PublicSchedule,
  PublicStandings,
} from "./publicReadService";
