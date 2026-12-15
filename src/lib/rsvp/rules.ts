import type { Grant } from "@/lib/auth/permissions";
import { err, ok, type Result } from "@/lib/result";
import type { GameTiming } from "@/lib/scores/rules";

// Pure RSVP rules (US-6). No I/O and no clock: the caller passes memberships and "now".
//
// Decisions:
// - Captains RSVP too, like players: they play, and they count toward the yes total.
// - Coordinators don't RSVP and can't read RSVPs (unless they also hold a captain or player
//   membership for the team). The PRD only lets a team's own members see its RSVPs.
// - Responses are YES or NO. The database enum also has MAYBE, but US-6 asks for yes or no:
//   a captain counting heads needs a firm answer, so MAYBE is refused here.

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

export type RsvpClosed = {
  code: "RSVP_CLOSED";
  reason: "NOT_PUBLISHED" | "CANCELLED" | "COMPLETED" | "NO_SLOT" | "STARTED";
};

/**
 * RSVPs are open for a published, SCHEDULED game with a time slot, until it starts
 * (`now < startsAt`). A response can be changed as often as needed inside that window.
 */
export function checkRsvpOpen(game: GameTiming, now: Date): Result<void, RsvpClosed> {
  const no = (reason: RsvpClosed["reason"]) => err({ code: "RSVP_CLOSED" as const, reason });
  if (!game.published) return no("NOT_PUBLISHED");
  if (game.status === "CANCELLED") return no("CANCELLED");
  if (game.status === "COMPLETED") return no("COMPLETED");
  if (game.startsAt === null) return no("NO_SLOT");
  if (now.getTime() >= game.startsAt.getTime()) return no("STARTED");
  return ok(undefined);
}

/** The responses a player can give. MAYBE exists in the schema but is not accepted. */
export const RSVP_RESPONSES = ["YES", "NO"] as const;
export type RsvpResponse = (typeof RSVP_RESPONSES)[number];

/** Narrows an untrusted value to YES or NO. */
export function parseRsvpResponse(
  value: unknown,
): Result<RsvpResponse, { code: "INVALID_RESPONSE" }> {
  const found = RSVP_RESPONSES.find((response) => response === value);
  return found ? ok(found) : err({ code: "INVALID_RESPONSE" });
}

/** What the captain sees for one game: yes and no counts against the sport's minimum. */
export type Turnout = { yes: number; no: number; minimum: number; belowMinimum: boolean };

/**
 * Counts one team's responses for one game. Only YES counts toward the minimum roster size;
 * anything else (NO, or a MAYBE row written outside the app) does not.
 */
export function turnout(
  responses: readonly ("YES" | "NO" | "MAYBE")[],
  minRosterSize: number,
): Turnout {
  const yes = responses.filter((r) => r === "YES").length;
  const no = responses.filter((r) => r === "NO").length;
  return { yes, no, minimum: minRosterSize, belowMinimum: yes < minRosterSize };
}

export type TeamReader = "CAPTAIN" | "PLAYER";

/**
 * How the caller may read a team's schedule and RSVPs: as its captain, as one of its players,
 * or not at all. Coordinators and other teams' members get NOT_ON_TEAM.
 */
export function teamReader(
  team: { id: string; leagueId: string },
  grants: readonly Grant[],
): Result<TeamReader, NotOnTeam> {
  const on = (role: TeamReader) =>
    grants.some((g) => g.role === role && g.leagueId === team.leagueId && g.teamId === team.id);
  if (on("CAPTAIN")) return ok("CAPTAIN");
  if (on("PLAYER")) return ok("PLAYER");
  return err({ code: "NOT_ON_TEAM" });
}
