import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Team } from "../league/types";
import { computeStandings, type ConfirmedGame, type StandingRow } from "./standings";

type Season = { teams: Team[]; games: ConfirmedGame[] };

// Few names so that duplicate names, and so the final team-id fallback, come up often.
const NAMES = ["Aces", "Bears", "Comets", "Ducks"];

const season: fc.Arbitrary<Season> = fc.integer({ min: 1, max: 7 }).chain((teamCount) => {
  const teams = fc.array(fc.constantFrom(...NAMES), {
    minLength: teamCount,
    maxLength: teamCount,
  });
  const game = fc.record({
    home: fc.integer({ min: 0, max: teamCount - 1 }),
    offset: fc.integer({ min: 1, max: Math.max(1, teamCount - 1) }),
    homeScore: fc.integer({ min: 0, max: 5 }),
    awayScore: fc.integer({ min: 0, max: 5 }),
  });
  // One team cannot play anyone.
  const games = fc.array(game, { maxLength: teamCount > 1 ? 25 : 0 });
  return fc.record({ names: teams, games }).map(({ names, games }): Season => ({
    teams: names.map((name, i) => ({ id: `t${i}`, name })),
    games: games.map((g, i) => ({
      id: `g${i}`,
      homeTeamId: `t${g.home}`,
      awayTeamId: `t${(g.home + g.offset) % teamCount}`,
      homeScore: g.homeScore,
      awayScore: g.awayScore,
    })),
  }));
});

/** Fisher-Yates driven by fast-check's random keys, so shrinking still works. */
function shuffle<T>(items: T[], keys: number[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = (keys[i % Math.max(1, keys.length)] ?? 0) % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function table(teams: Team[], games: ConfirmedGame[]): StandingRow[] {
  const result = computeStandings(teams, games);
  if (!result.ok) throw new Error(`unexpected ${result.error.code}`);
  return result.value;
}

const keys = fc.array(fc.nat({ max: 1000 }), { minLength: 1, maxLength: 30 });

describe("computeStandings properties", () => {
  it("does not depend on the order of games or teams", () => {
    fc.assert(
      fc.property(season, keys, keys, ({ teams, games }, teamKeys, gameKeys) => {
        const expected = table(teams, games);
        const actual = table(shuffle(teams, teamKeys), shuffle(games, gameKeys));
        expect(actual).toEqual(expected);
      }),
    );
  });

  it("gives ranks exactly 1..n in order", () => {
    fc.assert(
      fc.property(season, ({ teams, games }) => {
        const rows = table(teams, games);
        expect(rows.map((r) => r.rank)).toEqual(teams.map((_, i) => i + 1));
        expect(new Set(rows.map((r) => r.teamId)).size).toBe(teams.length);
      }),
    );
  });

  it("has as many wins as losses across the table", () => {
    fc.assert(
      fc.property(season, ({ teams, games }) => {
        const rows = table(teams, games);
        const sum = (pick: (r: StandingRow) => number): number =>
          rows.reduce((total, r) => total + pick(r), 0);
        expect(sum((r) => r.wins)).toBe(sum((r) => r.losses));
        expect(sum((r) => r.played)).toBe(2 * games.length);
      }),
    );
  });

  it("never ranks a team with fewer wins above one with more", () => {
    fc.assert(
      fc.property(season, ({ teams, games }) => {
        const rows = table(teams, games);
        for (let i = 1; i < rows.length; i++) {
          expect(rows[i - 1].wins).toBeGreaterThanOrEqual(rows[i].wins);
        }
      }),
    );
  });
});
