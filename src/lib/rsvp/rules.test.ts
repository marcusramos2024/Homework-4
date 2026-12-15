import { describe, expect, it } from "vitest";
import {
  checkRsvpOpen,
  parseRsvpResponse,
  rsvpTeam,
  teamReader,
  turnout,
} from "./rules";

const game = { leagueId: "league", homeTeamId: "home", awayTeamId: "away" };

describe("rsvpTeam", () => {
  it("lets a player of the home team RSVP for their team", () => {
    const grants = [{ leagueId: "league", role: "PLAYER" as const, teamId: "home" }];
    expect(rsvpTeam(game, grants)).toEqual({ ok: true, value: "home" });
  });

  it("lets a player of the away team RSVP for their team", () => {
    const grants = [{ leagueId: "league", role: "PLAYER" as const, teamId: "away" }];
    expect(rsvpTeam(game, grants)).toEqual({ ok: true, value: "away" });
  });

  it("lets a captain RSVP too, since captains play", () => {
    const grants = [{ leagueId: "league", role: "CAPTAIN" as const, teamId: "home" }];
    expect(rsvpTeam(game, grants)).toEqual({ ok: true, value: "home" });
  });

  it("refuses a player or captain of a team that isn't in the game", () => {
    const grants = [
      { leagueId: "league", role: "PLAYER" as const, teamId: "other" },
      { leagueId: "league", role: "CAPTAIN" as const, teamId: "other" },
    ];
    expect(rsvpTeam(game, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });

  it("refuses a coordinator, who has no team", () => {
    const grants = [{ leagueId: "league", role: "COORDINATOR" as const, teamId: null }];
    expect(rsvpTeam(game, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });

  it("ignores a coordinator row even if it carries a team ID", () => {
    const grants = [{ leagueId: "league", role: "COORDINATOR" as const, teamId: "home" }];
    expect(rsvpTeam(game, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });

  it("ignores a membership in another league with the same team ID", () => {
    const grants = [{ leagueId: "elsewhere", role: "PLAYER" as const, teamId: "home" }];
    expect(rsvpTeam(game, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });

  it("refuses a caller with no memberships", () => {
    expect(rsvpTeam(game, [])).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });
});

describe("checkRsvpOpen", () => {
  const now = new Date("2027-02-01T12:00:00Z");
  const later = new Date("2027-02-01T19:00:00Z");
  const open = { published: true, status: "SCHEDULED" as const, startsAt: later };
  const closed = (reason: string) => ({ ok: false, error: { code: "RSVP_CLOSED", reason } });

  it("accepts a published, scheduled game that hasn't started", () => {
    expect(checkRsvpOpen(open, now)).toEqual({ ok: true, value: undefined });
  });

  it("still accepts a change a minute before the start", () => {
    expect(checkRsvpOpen(open, new Date(later.getTime() - 60_000)).ok).toBe(true);
  });

  it("closes at the start time", () => {
    expect(checkRsvpOpen(open, later)).toEqual(closed("STARTED"));
  });

  it("refuses a game that has already started", () => {
    expect(checkRsvpOpen(open, new Date(later.getTime() + 60_000))).toEqual(closed("STARTED"));
  });

  it("refuses an unpublished game", () => {
    expect(checkRsvpOpen({ ...open, published: false }, now)).toEqual(closed("NOT_PUBLISHED"));
  });

  it("refuses a cancelled game", () => {
    expect(checkRsvpOpen({ ...open, status: "CANCELLED" }, now)).toEqual(closed("CANCELLED"));
  });

  it("refuses a completed game", () => {
    expect(checkRsvpOpen({ ...open, status: "COMPLETED" }, now)).toEqual(closed("COMPLETED"));
  });

  it("refuses a game with no time slot", () => {
    expect(checkRsvpOpen({ ...open, startsAt: null }, now)).toEqual(closed("NO_SLOT"));
  });
});

describe("parseRsvpResponse", () => {
  it("accepts yes and no", () => {
    expect(parseRsvpResponse("YES")).toEqual({ ok: true, value: "YES" });
    expect(parseRsvpResponse("NO")).toEqual({ ok: true, value: "NO" });
  });

  it("refuses maybe: a captain needs a yes or no to count heads", () => {
    expect(parseRsvpResponse("MAYBE")).toEqual({ ok: false, error: { code: "INVALID_RESPONSE" } });
  });

  it("refuses anything else", () => {
    for (const value of ["yes", "", null, undefined, 1, { response: "YES" }]) {
      expect(parseRsvpResponse(value)).toEqual({ ok: false, error: { code: "INVALID_RESPONSE" } });
    }
  });
});

describe("turnout", () => {
  const answers = (yes: number, no: number) => [
    ...Array.from({ length: yes }, () => "YES" as const),
    ...Array.from({ length: no }, () => "NO" as const),
  ];

  it("counts yes and no responses against the minimum roster size", () => {
    expect(turnout(answers(3, 2), 5)).toEqual({
      yes: 3,
      no: 2,
      minimum: 5,
      belowMinimum: true,
    });
  });

  it("warns when the yes count is below the minimum", () => {
    expect(turnout(answers(4, 0), 5).belowMinimum).toBe(true);
  });

  it("doesn't warn when the yes count reaches the minimum", () => {
    expect(turnout(answers(5, 1), 5).belowMinimum).toBe(false);
    expect(turnout(answers(7, 0), 5).belowMinimum).toBe(false);
  });

  it("warns when nobody has answered yet", () => {
    expect(turnout([], 5)).toEqual({ yes: 0, no: 0, minimum: 5, belowMinimum: true });
  });

  it("doesn't count no answers toward the minimum", () => {
    expect(turnout(answers(1, 9), 2)).toMatchObject({ yes: 1, no: 9, belowMinimum: true });
  });

  it("never counts a stray maybe from the database as a yes", () => {
    expect(turnout(["YES", "MAYBE", "MAYBE"], 2)).toEqual({
      yes: 1,
      no: 0,
      minimum: 2,
      belowMinimum: true,
    });
  });
});

describe("teamReader", () => {
  const team = { id: "home", leagueId: "league" };

  it("lets the team's captain read its RSVPs, as captain", () => {
    const grants = [{ leagueId: "league", role: "CAPTAIN" as const, teamId: "home" }];
    expect(teamReader(team, grants)).toEqual({ ok: true, value: "CAPTAIN" });
  });

  it("lets the team's players read its RSVPs, as player", () => {
    const grants = [{ leagueId: "league", role: "PLAYER" as const, teamId: "home" }];
    expect(teamReader(team, grants)).toEqual({ ok: true, value: "PLAYER" });
  });

  it("reads as captain when the caller is both captain and player of the team", () => {
    const grants = [
      { leagueId: "league", role: "PLAYER" as const, teamId: "home" },
      { leagueId: "league", role: "CAPTAIN" as const, teamId: "home" },
    ];
    expect(teamReader(team, grants)).toEqual({ ok: true, value: "CAPTAIN" });
  });

  it("refuses players and captains of other teams", () => {
    const grants = [
      { leagueId: "league", role: "PLAYER" as const, teamId: "away" },
      { leagueId: "league", role: "CAPTAIN" as const, teamId: "away" },
    ];
    expect(teamReader(team, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });

  it("refuses the league's coordinator: RSVPs are for the team only", () => {
    const grants = [{ leagueId: "league", role: "COORDINATOR" as const, teamId: null }];
    expect(teamReader(team, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });

  it("ignores a membership in another league", () => {
    const grants = [{ leagueId: "elsewhere", role: "CAPTAIN" as const, teamId: "home" }];
    expect(teamReader(team, grants)).toEqual({ ok: false, error: { code: "NOT_ON_TEAM" } });
  });
});
