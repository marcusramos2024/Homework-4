import { describe, expect, it } from "vitest";
import { rsvpTeam } from "./rules";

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
