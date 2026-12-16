import { describe, expect, it } from "vitest";
import type { Team } from "../league/types";
import { computeStandings, type ConfirmedGame, type StandingRow } from "./standings";

const teams: Team[] = [
  { id: "a", name: "Aces" },
  { id: "b", name: "Bears" },
  { id: "c", name: "Comets" },
];

function game(
  id: string,
  home: string,
  away: string,
  homeScore: number,
  awayScore: number,
): ConfirmedGame {
  return { id, homeTeamId: home, awayTeamId: away, homeScore, awayScore };
}

function rows(teamList: Team[], games: ConfirmedGame[]): StandingRow[] {
  const result = computeStandings(teamList, games);
  if (!result.ok) throw new Error(`expected standings, got ${result.error.code}`);
  return result.value;
}

function row(all: StandingRow[], teamId: string): StandingRow {
  const found = all.find((r) => r.teamId === teamId);
  if (!found) throw new Error(`no row for ${teamId}`);
  return found;
}

describe("computeStandings table", () => {
  it("counts wins, losses, ties and points for each team", () => {
    const table = rows(teams, [game("g1", "a", "b", 3, 1), game("g2", "b", "c", 2, 2)]);

    expect(row(table, "a")).toMatchObject({
      teamName: "Aces",
      played: 1,
      wins: 1,
      losses: 0,
      ties: 0,
      pointsFor: 3,
      pointsAgainst: 1,
      pointDiff: 2,
    });
    expect(row(table, "b")).toMatchObject({
      played: 2,
      wins: 0,
      losses: 1,
      ties: 1,
      pointsFor: 3,
      pointsAgainst: 5,
      pointDiff: -2,
    });
    expect(row(table, "c")).toMatchObject({
      played: 1,
      wins: 0,
      losses: 0,
      ties: 1,
      pointsFor: 2,
      pointsAgainst: 2,
      pointDiff: 0,
    });
  });

  it("lists teams with no games with zeros", () => {
    const table = rows(teams, [game("g1", "a", "b", 1, 0)]);

    expect(table).toHaveLength(3);
    expect(row(table, "c")).toEqual({
      teamId: "c",
      teamName: "Comets",
      rank: 2,
      played: 0,
      wins: 0,
      losses: 0,
      ties: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
    });
  });

  it("ranks by wins, highest first, with ranks 1..n", () => {
    const table = rows(teams, [
      game("g1", "c", "a", 2, 0),
      game("g2", "c", "b", 2, 0),
      game("g3", "b", "a", 1, 0),
    ]);

    expect(table.map((r) => [r.teamId, r.rank])).toEqual([
      ["c", 1],
      ["b", 2],
      ["a", 3],
    ]);
  });

  it("returns an empty table for no teams", () => {
    expect(rows([], [])).toEqual([]);
  });
});

describe("computeStandings input errors", () => {
  it("rejects a game that references a team not in the list", () => {
    expect(computeStandings(teams, [game("g1", "a", "zz", 1, 0)])).toEqual({
      ok: false,
      error: { code: "UNKNOWN_TEAM", gameId: "g1", teamId: "zz" },
    });
    expect(computeStandings(teams, [game("g2", "yy", "a", 1, 0)])).toEqual({
      ok: false,
      error: { code: "UNKNOWN_TEAM", gameId: "g2", teamId: "yy" },
    });
  });

  it.each([
    ["negative", -1, 0],
    ["non-integer", 1.5, 0],
    ["NaN", Number.NaN, 0],
    ["non-finite", Number.POSITIVE_INFINITY, 0],
    ["negative away", 0, -2],
  ])("rejects a %s score", (_label, homeScore, awayScore) => {
    expect(computeStandings(teams, [game("g1", "a", "b", homeScore, awayScore)])).toEqual({
      ok: false,
      error: { code: "INVALID_SCORE", gameId: "g1" },
    });
  });

  it("rejects a team playing itself", () => {
    expect(computeStandings(teams, [game("g1", "a", "a", 1, 0)])).toEqual({
      ok: false,
      error: { code: "SELF_GAME", gameId: "g1", teamId: "a" },
    });
  });

  it("rejects duplicate team ids", () => {
    expect(computeStandings([...teams, { id: "b", name: "Bees" }], [])).toEqual({
      ok: false,
      error: { code: "DUPLICATE_TEAM_ID", teamId: "b" },
    });
  });

  it("accepts a 0-0 game", () => {
    expect(computeStandings(teams, [game("g1", "a", "b", 0, 0)]).ok).toBe(true);
  });
});

describe("computeStandings head-to-head", () => {
  const four: Team[] = [...teams, { id: "d", name: "Ducks" }];

  it("breaks a two-team tie on wins by head-to-head, ahead of point differential", () => {
    // a and b both have 1 win; a has the better point diff, but b beat a.
    const table = rows(four, [
      game("g1", "b", "a", 1, 0),
      game("g2", "a", "c", 10, 0),
      game("g3", "b", "d", 0, 0),
      game("g4", "d", "c", 0, 0),
    ]);

    expect(row(table, "a").pointDiff).toBeGreaterThan(row(table, "b").pointDiff);
    expect(table.slice(0, 2).map((r) => r.teamId)).toEqual(["b", "a"]);
  });

  it("counts every head-to-head game when two teams met more than once", () => {
    // a and b both have 2 wins; b won 2 of their 3 meetings.
    const table = rows(teams, [
      game("g1", "a", "b", 5, 0),
      game("g2", "b", "a", 1, 0),
      game("g3", "b", "a", 1, 0),
      game("g4", "a", "c", 9, 0),
    ]);

    expect(table.slice(0, 2).map((r) => r.teamId)).toEqual(["b", "a"]);
  });
});

describe("computeStandings mini-league and fallbacks", () => {
  function order(teamList: Team[], games: ConfirmedGame[]): string[] {
    return rows(teamList, games).map((r) => r.teamId);
  }

  it("uses the mini-league of only the tied teams when three teams are level on wins", () => {
    // a, b and c have 2 wins each. Among themselves a won twice, b once, c never,
    // even though c has the best point diff thanks to big wins over d.
    const four: Team[] = [{ id: "d", name: "Ducks" }, ...teams].reverse();
    expect(
      order(four, [
        game("g1", "a", "b", 1, 0),
        game("g2", "a", "c", 1, 0),
        game("g3", "b", "c", 1, 0),
        game("g4", "b", "d", 1, 0),
        game("g5", "c", "d", 20, 0),
        game("g6", "c", "d", 20, 0),
      ]),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("falls back to overall point diff when the mini-league is level", () => {
    // a beat b, b beat c, c beat a: one mini-league win each. c has the best point diff.
    expect(
      order(teams, [
        game("g1", "a", "b", 1, 0),
        game("g2", "b", "c", 1, 0),
        game("g3", "c", "a", 5, 0),
      ]),
    ).toEqual(["c", "b", "a"]);
  });

  it("falls back to point diff for tied teams that never met", () => {
    expect(order(teams, [game("g1", "a", "c", 1, 0), game("g2", "b", "c", 4, 0)])).toEqual([
      "b",
      "a",
      "c",
    ]);
  });

  it("falls back to points for when point diff is also level", () => {
    // a and b: 1 win, diff +1 each, never met; b scored more.
    expect(order(teams, [game("g1", "a", "c", 1, 0), game("g2", "b", "c", 3, 2)])).toEqual([
      "b",
      "a",
      "c",
    ]);
  });

  it("falls back to team name A-Z when everything else is level", () => {
    const reversed = [...teams].reverse();
    expect(order(reversed, [])).toEqual(["a", "b", "c"]);
    expect(order(reversed, [game("g1", "c", "b", 0, 0)])).toEqual(["a", "b", "c"]);
  });

  it("counts raw mini-league wins when the tied teams met a different number of times", () => {
    // a, b and c have 2 wins each. a beat b twice and never met c; c beat b once.
    // Mini-league wins: a 2, c 1, b 0. Raw wins decide, not win percentage, and the
    // group is sorted once rather than re-split.
    const four: Team[] = [...teams, { id: "d", name: "Ducks" }];
    expect(
      order(four, [
        game("g1", "a", "b", 1, 0),
        game("g2", "a", "b", 1, 0),
        game("g3", "c", "b", 1, 0),
        game("g4", "b", "d", 9, 0),
        game("g5", "b", "d", 9, 0),
        game("g6", "c", "d", 1, 0),
      ]),
    ).toEqual(["a", "c", "b", "d"]);
  });

  it("drops a team from a tied group into its own rank, never sharing ranks", () => {
    const table = rows(teams, [game("g1", "a", "b", 0, 0)]);
    expect(table.map((r) => r.rank)).toEqual([1, 2, 3]);
  });
});
