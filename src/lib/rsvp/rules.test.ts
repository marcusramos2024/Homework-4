import { describe, expect, it } from "vitest";
import { checkRsvpOpen, parseRsvpResponse, rsvpTeam } from "./rules";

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
