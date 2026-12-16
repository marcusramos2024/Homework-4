import { describe, expect, it } from "vitest";
import { seedBracket } from "./bracket";
import type { StandingRow } from "./standings";

function standings(count: number): StandingRow[] {
  return Array.from({ length: count }, (_, i) => ({
    teamId: `t${i + 1}`,
    teamName: `Team ${i + 1}`,
    rank: i + 1,
    played: 0,
    wins: 0,
    losses: 0,
    ties: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    pointDiff: 0,
  }));
}

describe("seedBracket", () => {
  it("pairs 1 vs K, 2 vs K-1 for the top K teams", () => {
    expect(seedBracket(standings(6), 4)).toEqual({
      ok: true,
      value: [
        { highSeed: 1, lowSeed: 4, highTeamId: "t1", lowTeamId: "t4" },
        { highSeed: 2, lowSeed: 3, highTeamId: "t2", lowTeamId: "t3" },
      ],
    });
  });

  it("seeds by rank, not by the order rows are passed in", () => {
    const shuffled = [...standings(4)].reverse();
    const result = seedBracket(shuffled, 2);
    expect(result).toEqual({
      ok: true,
      value: [{ highSeed: 1, lowSeed: 2, highTeamId: "t1", lowTeamId: "t2" }],
    });
  });

  it("can seed every team", () => {
    const result = seedBracket(standings(8), 8);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.map((m) => [m.highSeed, m.lowSeed])).toEqual([
      [1, 8],
      [2, 7],
      [3, 6],
      [4, 5],
    ]);
  });

  it.each([0, 1, 3, -2])("rejects a bracket size of %i", (k) => {
    expect(seedBracket(standings(8), k)).toEqual({
      ok: false,
      error: { code: "INVALID_BRACKET_SIZE", size: k },
    });
  });

  it("rejects a non-integer bracket size", () => {
    expect(seedBracket(standings(8), 2.5)).toEqual({
      ok: false,
      error: { code: "INVALID_BRACKET_SIZE", size: 2.5 },
    });
  });

  it("rejects a bracket larger than the number of teams", () => {
    expect(seedBracket(standings(3), 4)).toEqual({
      ok: false,
      error: { code: "NOT_ENOUGH_TEAMS", size: 4, teams: 3 },
    });
  });
});
