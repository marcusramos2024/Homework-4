import type { Result } from "@/lib/result";

// Pure score reporting rules (US-5). No I/O and no clock: the caller passes "now".

export type Side = "HOME" | "AWAY";
export type TeamsOfGame = { homeTeamId: string; awayTeamId: string };

/** Which side of the game `teamId` is on. Only the home or away team can report its score. */
export function reportingSide(
  _game: TeamsOfGame,
  _teamId: string,
): Result<Side, { code: "NOT_IN_GAME" }> {
  throw new Error("not implemented");
}
