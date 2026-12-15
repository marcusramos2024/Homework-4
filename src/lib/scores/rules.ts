import { err, ok, type Result } from "@/lib/result";

// Pure score reporting rules (US-5). No I/O and no clock: the caller passes "now".

export type Side = "HOME" | "AWAY";
export type TeamsOfGame = { homeTeamId: string; awayTeamId: string };

/** Which side of the game `teamId` is on. Only the home or away team can report its score. */
export function reportingSide(
  game: TeamsOfGame,
  teamId: string,
): Result<Side, { code: "NOT_IN_GAME" }> {
  if (teamId === game.homeTeamId) return ok("HOME");
  if (teamId === game.awayTeamId) return ok("AWAY");
  return err({ code: "NOT_IN_GAME" });
}

export type GameStatus = "SCHEDULED" | "CANCELLED" | "COMPLETED";
export type GameTiming = { published: boolean; status: GameStatus; startsAt: Date | null };
export type NotReportable = {
  code: "NOT_REPORTABLE";
  reason: "NOT_PUBLISHED" | "CANCELLED" | "NO_SLOT" | "NOT_STARTED";
};

/** A score can be reported only for a published, slotted, not cancelled game that has started. */
export function checkReportable(_game: GameTiming, _now: Date): Result<void, NotReportable> {
  throw new Error("not implemented");
}
