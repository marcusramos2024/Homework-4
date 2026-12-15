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
