import "server-only";
import type { Result } from "@/lib/result";
import type { Score } from "@/lib/scores/rules";
import {
  createScoreService,
  type OpenDispute,
  type ScoreError,
  type ScoreService,
  type TeamScores,
} from "./scoreService";

// auth.ts and db.ts are imported on first use, not at module load, so `next build` can
// collect pages that import these actions without DATABASE_URL (as in CI).
async function service(): Promise<ScoreService> {
  const [{ db }, { requireCaptainOf, requireRole, requireUser }] = await Promise.all([
    import("./db"),
    import("./auth"),
  ]);
  return createScoreService({ db, auth: { requireCaptainOf, requireRole, requireUser } });
}

/** Captain of the home or away team: report the final score of a game that has started. */
export async function reportScore(
  input: unknown,
): Promise<Result<{ reportId: string }, ScoreError>> {
  return (await service()).reportScore(input);
}

/** Opposing captain: confirm a pending report. Sets the game's counted score. */
export async function confirmScore(input: unknown): Promise<Result<Score, ScoreError>> {
  return (await service()).confirmScore(input);
}

/** Opposing captain: dispute a pending report. A coordinator then decides. */
export async function disputeScore(
  input: unknown,
): Promise<Result<{ reportId: string }, ScoreError>> {
  return (await service()).disputeScore(input);
}

/** Coordinator of the game's league: set the final score of a disputed report. */
export async function resolveDispute(input: unknown): Promise<Result<Score, ScoreError>> {
  return (await service()).resolveDispute(input);
}

/** A team's published games with score state; its captains, players and coordinators. */
export async function getTeamScores(teamId: unknown): Promise<Result<TeamScores, ScoreError>> {
  return (await service()).getTeamScores(teamId);
}

/** Disputed reports waiting for a decision; the league's coordinators only. */
export async function listOpenDisputes(
  leagueId: unknown,
): Promise<Result<OpenDispute[], ScoreError>> {
  return (await service()).listOpenDisputes(leagueId);
}

export type { OpenDispute, ScoreError, TeamGame, TeamScores } from "./scoreService";
