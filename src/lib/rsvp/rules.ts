import type { Grant } from "@/lib/auth/permissions";
import { err, ok, type Result } from "@/lib/result";

// Pure RSVP rules (US-6). No I/O and no clock: the caller passes memberships and "now".
//
// Decisions:
// - Captains RSVP too, like players: they play, and they count toward the yes total.
// - Coordinators don't RSVP and can't read RSVPs (unless they also hold a captain or player
//   membership for the team). The PRD only lets a team's own members see its RSVPs.

export type GameTeams = { leagueId: string; homeTeamId: string; awayTeamId: string };
export type NotOnTeam = { code: "NOT_ON_TEAM" };

const plays = (grant: Grant): boolean => grant.role === "CAPTAIN" || grant.role === "PLAYER";

/**
 * The team the caller RSVPs for: the home or away team they captain or play on, from their
 * own Membership rows in the game's league. Coordinators and other teams' members get
 * NOT_ON_TEAM.
 */
export function rsvpTeam(game: GameTeams, grants: readonly Grant[]): Result<string, NotOnTeam> {
  const grant = grants.find(
    (g) =>
      plays(g) &&
      g.leagueId === game.leagueId &&
      g.teamId !== null &&
      (g.teamId === game.homeTeamId || g.teamId === game.awayTeamId),
  );
  return grant?.teamId ? ok(grant.teamId) : err({ code: "NOT_ON_TEAM" });
}
