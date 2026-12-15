import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addDays, toDayNumber } from "../league/time";
import { assignSlots, type AssignInput, type SeasonSchedule } from "./assignSlots";
import { generateRoundRobin } from "./roundRobin";
import { validateSchedule } from "./validateSchedule";

const SEASON_START = "2027-01-04";
const STARTS = ["18:00", "19:00", "20:00", "21:00", "22:00"];

type League = { input: AssignInput; divisions: string[][] };

function pairKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

function buildInput(
  teamCounts: number[],
  venueDays: { day: number; starts: number[] }[][],
  blackoutDays: number[][],
  seed: number,
): League {
  const divisions = teamCounts.map((count, d) =>
    Array.from({ length: count }, (_, t) => `d${d}t${t}`),
  );
  const blackouts: Record<string, string[]> = {};
  divisions.flat().forEach((team, i) => {
    const days = blackoutDays[i % blackoutDays.length] ?? [];
    blackouts[team] = days.map((day) => addDays(SEASON_START, day));
  });
  return {
    divisions,
    input: {
      divisions: divisions.map((teamIds, d) => {
        const rounds = generateRoundRobin(teamIds, seed);
        if (!rounds.ok) throw new Error("bad generated division");
        return { id: `d${d}`, rounds: rounds.value };
      }),
      venues: venueDays.map((days, v) => ({
        id: `v${v}`,
        slots: days.flatMap(({ day, starts }) =>
          [...new Set(starts)].map((s) => {
            const date = addDays(SEASON_START, day);
            return { id: `v${v}-${date}-${STARTS[s]}`, date, start: STARTS[s] };
          }),
        ),
      })),
      blackouts,
      seed,
      maxSteps: 5_000,
    },
  };
}

/** Random small leagues; some have no valid schedule, which the generator must say. */
const anyLeague = fc
  .record({
    teamCounts: fc.array(fc.integer({ min: 2, max: 6 }), { minLength: 1, maxLength: 2 }),
    venueDays: fc.array(
      fc.uniqueArray(
        fc.record({
          day: fc.integer({ min: 0, max: 40 }),
          starts: fc.array(fc.integer({ min: 0, max: STARTS.length - 1 }), {
            minLength: 1,
            maxLength: 3,
          }),
        }),
        { selector: (d) => d.day, minLength: 1, maxLength: 25 },
      ),
      { minLength: 1, maxLength: 3 },
    ),
    blackoutDays: fc.array(fc.array(fc.integer({ min: 0, max: 40 }), { maxLength: 3 }), {
      minLength: 1,
      maxLength: 4,
    }),
    seed: fc.integer(),
  })
  .map(({ teamCounts, venueDays, blackoutDays, seed }) =>
    buildInput(teamCounts, venueDays, blackoutDays, seed),
  );

/** Leagues with room to spare: a slot at 19:00 and 21:00 on every other day, few blackouts. */
const roomyLeague = fc
  .record({
    teamCounts: fc.array(fc.integer({ min: 2, max: 6 }), { minLength: 1, maxLength: 2 }),
    blackoutDays: fc.array(fc.array(fc.integer({ min: 0, max: 60 }), { maxLength: 2 }), {
      minLength: 1,
      maxLength: 4,
    }),
    seed: fc.integer(),
  })
  .map(({ teamCounts, blackoutDays, seed }) => {
    const days = Array.from({ length: 31 }, (_, i) => ({ day: i * 2, starts: [1, 3] }));
    return buildInput(teamCounts, [days, days], blackoutDays, seed);
  });

/** Every US-3 rule; throws with the first one broken. */
function expectValid({ input, divisions }: League, schedule: SeasonSchedule): void {
  const slotIds = new Set(input.venues.flatMap((v) => v.slots.map((s) => `${v.id}/${s.id}`)));
  const used = schedule.games.map((g) => `${g.venueId}/${g.slotId}`);
  expect(used.every((id) => slotIds.has(id))).toBe(true);
  expect(new Set(used).size).toBe(used.length);

  divisions.forEach((teamIds, d) => {
    const games = schedule.games.filter((g) => g.divisionId === `d${d}`);
    const expected = teamIds.flatMap((a, i) => teamIds.slice(i + 1).map((b) => pairKey(a, b)));
    expect(games.map((g) => pairKey(g.homeTeamId, g.awayTeamId)).sort()).toEqual(expected.sort());

    const late = teamIds.map(
      (team) =>
        games.filter((g) => g.start >= "21:00" && [g.homeTeamId, g.awayTeamId].includes(team))
          .length,
    );
    expect(Math.max(...late) - Math.min(...late)).toBeLessThanOrEqual(1);

    if (teamIds.length % 2 === 1) {
      const byes = schedule.byes.filter((b) => b.divisionId === `d${d}`);
      expect(byes.map((b) => b.round).sort((a, b) => a - b)).toEqual(teamIds.map((_, i) => i + 1));
      expect(byes.map((b) => b.teamId).sort()).toEqual([...teamIds].sort());
    }
  });

  const daysByTeam = new Map<string, number[]>();
  for (const game of schedule.games) {
    for (const team of [game.homeTeamId, game.awayTeamId]) {
      expect(input.blackouts?.[team] ?? []).not.toContain(game.date);
      daysByTeam.set(team, [...(daysByTeam.get(team) ?? []), toDayNumber(game.date)]);
    }
  }
  for (const days of daysByTeam.values()) {
    days.sort((a, b) => a - b);
    for (let i = 1; i < days.length; i++) expect(days[i] - days[i - 1]).toBeGreaterThan(1);
  }
}

describe("assignSlots properties", () => {
  it("returns either a schedule that keeps every rule or the unsatisfied constraints", () => {
    fc.assert(
      fc.property(anyLeague, (league) => {
        const result = assignSlots(league.input);
        if (result.ok) {
          expectValid(league, result.value);
        } else {
          expect(result).not.toHaveProperty("value");
          expect(result.error.unsatisfied.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 150 },
    );
  });

  it("finds a valid schedule when there is room to spare", () => {
    fc.assert(
      fc.property(roomyLeague, (league) => {
        const result = assignSlots(league.input);
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        expectValid(league, result.value);
      }),
      { numRuns: 100 },
    );
  });

  it("produces schedules that validateSchedule accepts", () => {
    fc.assert(
      fc.property(roomyLeague, ({ input, divisions }) => {
        const result = assignSlots(input);
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        expect(
          validateSchedule({
            divisions: divisions.map((teamIds, d) => ({ id: `d${d}`, teamIds })),
            games: result.value.games.map((g) => ({
              ...g,
              slot: { venueId: g.venueId, slotId: g.slotId, date: g.date, start: g.start },
            })),
            blackouts: input.blackouts ?? {},
          }),
        ).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  it("is deterministic for the same input and seed", () => {
    fc.assert(
      fc.property(anyLeague, (league) => {
        expect(assignSlots(league.input)).toEqual(assignSlots(league.input));
      }),
      { numRuns: 50 },
    );
  });
});
