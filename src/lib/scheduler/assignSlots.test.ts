import { describe, expect, it } from "vitest";
import { assignSlots, type AssignInput, type SeasonSchedule, type VenueInput } from "./assignSlots";
import { generateRoundRobin } from "./roundRobin";

const SEED = 7;

function teams(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `t${i}`);
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

/** January 2027 dates, day 1 to 31. */
function jan(day: number): string {
  return `2027-01-${String(day).padStart(2, "0")}`;
}

/** One venue with a slot at each start time on every listed day. */
function venue(id: string, days: number[], starts: string[] = ["19:00"]): VenueInput {
  return {
    id,
    slots: days.flatMap((day) =>
      starts.map((start) => ({ id: `${id}-${jan(day)}-${start}`, date: jan(day), start })),
    ),
  };
}

/** Every other day of January (1, 3, 5, ...), so consecutive-day rules never bite. */
const ALTERNATE_DAYS = Array.from({ length: 16 }, (_, i) => 1 + i * 2);

function division(id: string, teamIds: string[], seed = SEED) {
  const rounds = generateRoundRobin(teamIds, seed);
  if (!rounds.ok) throw new Error("bad test division");
  return { id, rounds: rounds.value };
}

/** Sorted dates each team plays on. */
function datesByTeam(schedule: SeasonSchedule): Map<string, string[]> {
  const dates = new Map<string, string[]>();
  for (const game of schedule.games) {
    for (const team of [game.homeTeamId, game.awayTeamId]) {
      dates.set(team, [...(dates.get(team) ?? []), game.date].sort());
    }
  }
  return dates;
}

/** Late games (start at or after 21:00) per team, including teams with none. */
function lateCounts(schedule: SeasonSchedule, teamIds: string[]): number[] {
  return teamIds.map(
    (team) =>
      schedule.games.filter(
        (g) => g.start >= "21:00" && (g.homeTeamId === team || g.awayTeamId === team),
      ).length,
  );
}

function scheduled(input: AssignInput): SeasonSchedule {
  const result = assignSlots(input);
  if (!result.ok) throw new Error(`expected a schedule, got ${JSON.stringify(result.error)}`);
  return result.value;
}

describe("assignSlots", () => {
  it("plays every pair of teams in a division exactly once", () => {
    const schedule = scheduled({
      divisions: [division("d1", teams(6))],
      venues: [venue("v1", ALTERNATE_DAYS, ["18:00", "19:00", "20:00"])],
      seed: SEED,
    });

    const meetings = schedule.games.map((g) => pairKey(g.homeTeamId, g.awayTeamId));
    const expected = teams(6).flatMap((a, i) =>
      teams(6)
        .slice(i + 1)
        .map((b) => pairKey(a, b)),
    );
    expect([...meetings].sort()).toEqual([...expected].sort());
    expect(schedule.games.every((g) => g.divisionId === "d1")).toBe(true);
  });

  it("puts at most one game in each venue slot", () => {
    const schedule = scheduled({
      divisions: [
        division("d1", teams(4)),
        division(
          "d2",
          teams(4).map((t) => `${t}b`),
        ),
      ],
      venues: [venue("v1", ALTERNATE_DAYS), venue("v2", ALTERNATE_DAYS, ["18:00", "20:00"])],
      seed: SEED,
    });

    const slotIds = schedule.games.map((g) => g.slotId);
    expect(new Set(slotIds).size).toBe(slotIds.length);
    for (const game of schedule.games) {
      expect(game.slotId).toBe(`${game.venueId}-${game.date}-${game.start}`);
    }
  });

  it("gives exactly one bye per round and one bye per team with an odd team count", () => {
    const schedule = scheduled({
      divisions: [division("d1", teams(5))],
      venues: [venue("v1", ALTERNATE_DAYS, ["18:00", "19:00"])],
      seed: SEED,
    });

    const rounds = [1, 2, 3, 4, 5];
    for (const round of rounds) {
      const byes = schedule.byes.filter((b) => b.divisionId === "d1" && b.round === round);
      expect(byes).toHaveLength(1);
      const playing = schedule.games
        .filter((g) => g.round === round)
        .flatMap((g) => [g.homeTeamId, g.awayTeamId]);
      expect(playing).not.toContain(byes[0].teamId);
    }
    expect(schedule.byes.map((b) => b.teamId).sort()).toEqual(teams(5));
  });

  it("never schedules a team twice on the same day", () => {
    const schedule = scheduled({
      divisions: [division("d1", teams(4))],
      venues: [venue("v1", ALTERNATE_DAYS, ["18:00", "19:00", "20:00"])],
      seed: SEED,
    });

    for (const dates of datesByTeam(schedule).values()) {
      expect(new Set(dates).size).toBe(dates.length);
    }
  });

  it("never schedules a team on consecutive days", () => {
    const everyDay = Array.from({ length: 31 }, (_, i) => i + 1);
    const schedule = scheduled({
      divisions: [division("d1", teams(4))],
      venues: [venue("v1", everyDay, ["18:00", "19:00"])],
      seed: SEED,
    });

    for (const dates of datesByTeam(schedule).values()) {
      const days = dates.map((d) => Number(d.slice(8)));
      for (let i = 1; i < days.length; i++) expect(days[i] - days[i - 1]).toBeGreaterThan(1);
    }
  });

  it("never places a game on a team's blackout date", () => {
    const blackouts = { t0: [jan(1), jan(5)], t1: [jan(3)], t2: [jan(1), jan(9)] };
    const schedule = scheduled({
      divisions: [division("d1", teams(4))],
      venues: [venue("v1", ALTERNATE_DAYS, ["18:00", "19:00"])],
      blackouts,
      seed: SEED,
    });

    const dates = datesByTeam(schedule);
    for (const [team, blocked] of Object.entries(blackouts)) {
      for (const date of blocked) expect(dates.get(team)).not.toContain(date);
    }
  });

  it("spreads late slots so the most and fewest late games differ by at most 1", () => {
    const schedule = scheduled({
      divisions: [division("d1", teams(6))],
      venues: [venue("v1", ALTERNATE_DAYS, ["19:00", "21:00", "21:30"])],
      seed: SEED,
    });

    const counts = lateCounts(schedule, teams(6));
    expect(counts.reduce((a, b) => a + b)).toBeGreaterThan(0);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });

  it("balances late slots within each division", () => {
    const small = teams(4);
    const large = teams(6).map((t) => `${t}x`);
    const schedule = scheduled({
      divisions: [division("small", small), division("large", large)],
      venues: [
        venue("v1", ALTERNATE_DAYS, ["21:00", "22:00"]),
        venue("v2", ALTERNATE_DAYS, ["19:00", "20:00", "21:15"]),
      ],
      seed: SEED,
    });

    for (const group of [small, large]) {
      const counts = lateCounts(schedule, group);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }
  });
});

describe("assignSlots determinism", () => {
  const input = (seed: number): AssignInput => ({
    divisions: [division("d1", teams(5))],
    venues: [
      venue("v1", ALTERNATE_DAYS, ["19:00", "21:00"]),
      venue("v2", ALTERNATE_DAYS, ["19:00", "21:00"]),
    ],
    blackouts: { t1: [jan(3)] },
    seed,
  });

  it("generates the same schedule for the same input and seed", () => {
    expect(assignSlots(input(42))).toEqual(assignSlots(input(42)));
  });

  it("uses the seed to choose between equally good slots", () => {
    const venuesBySeed = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
      scheduled(input(seed))
        .games.map((g) => g.venueId)
        .join(","),
    );
    expect(new Set(venuesBySeed).size).toBeGreaterThan(1);
  });
});

describe("assignSlots when no valid schedule exists", () => {
  function failure(input: AssignInput) {
    const result = assignSlots(input);
    if (result.ok) throw new Error("expected NO_VALID_SCHEDULE, got a schedule");
    expect(result).not.toHaveProperty("value");
    expect(result.error.code).toBe("NO_VALID_SCHEDULE");
    return result.error;
  }

  it("reports ENOUGH_SLOTS when there are fewer slots than games", () => {
    const error = failure({
      divisions: [division("d1", teams(4))],
      venues: [venue("v1", [1, 3, 5])],
      seed: SEED,
    });
    expect(error.unsatisfied).toEqual(["ENOUGH_SLOTS"]);
  });

  it("reports NO_BLACKOUT_DATES and the game it could not place", () => {
    const error = failure({
      divisions: [division("d1", ["a", "b"])],
      venues: [venue("v1", [1])],
      blackouts: { a: [jan(1)] },
      seed: SEED,
    });
    expect(error.unsatisfied).toEqual(["NO_BLACKOUT_DATES"]);
    expect(error.unplaced).toMatchObject({ divisionId: "d1", round: 1 });
  });

  it("reports NO_CONSECUTIVE_DAYS when the only days are back to back", () => {
    // 3 games on 3 days in a row: whichever game is on day 2 shares a team with another game.
    const error = failure({
      divisions: [division("d1", teams(3))],
      venues: [venue("v1", [1, 2, 3])],
      seed: SEED,
    });
    expect(error.unsatisfied).toEqual(["NO_CONSECUTIVE_DAYS"]);
  });

  it("reports ONE_GAME_PER_DAY when every slot is on one day", () => {
    const error = failure({
      divisions: [division("d1", teams(3))],
      venues: [venue("v1", [1], ["18:00", "19:00", "20:00"])],
      seed: SEED,
    });
    expect(error.unsatisfied).toContain("ONE_GAME_PER_DAY");
  });

  it("reports LATE_SLOT_BALANCE when the late slots can't be spread evenly", () => {
    // 4 teams on 3 days: every team plays once a day, so each day holds one of the three
    // round robin matchings, and any choice of one late game per day leaves a 2-game gap.
    const error = failure({
      divisions: [division("d1", teams(4))],
      venues: [venue("v1", [1, 3, 5], ["19:00", "21:00"])],
      seed: SEED,
    });
    // Letting a team play twice a day would also unlock it, so that rule is named too.
    expect(error.unsatisfied).toContain("LATE_SLOT_BALANCE");
    expect(error.unsatisfied).not.toContain("NO_BLACKOUT_DATES");
    expect(error.unsatisfied).not.toContain("NO_CONSECUTIVE_DAYS");
  });

  it("stops at the step limit and says so instead of returning part of a schedule", () => {
    const error = failure({
      divisions: [division("d1", teams(6))],
      venues: [venue("v1", ALTERNATE_DAYS, ["18:00", "19:00", "20:00"])],
      seed: SEED,
      maxSteps: 3,
    });
    expect(error.searchLimitReached).toBe(true);
  });
});

describe("assignSlots search budget", () => {
  it("keeps the whole call, diagnosis runs included, within maxSteps", () => {
    // Needs a full search plus diagnosis runs to prove there is no schedule.
    const result = assignSlots({
      divisions: [division("d1", teams(6))],
      venues: [venue("v1", [1, 3, 5, 7, 9], ["19:00", "21:00", "22:00"])],
      seed: SEED,
      maxSteps: 40,
    });
    if (result.ok) throw new Error("expected NO_VALID_SCHEDULE");
    expect(result.error.stepsUsed).toBeGreaterThan(0);
    expect(result.error.stepsUsed).toBeLessThanOrEqual(40);
  });

  it("places a 5,000-game season without overflowing the stack", () => {
    const count = 5000;
    const result = assignSlots({
      divisions: Array.from({ length: count }, (_, d) => ({
        id: `d${d}`,
        rounds: [{ games: [[`a${d}`, `b${d}`]] as [string, string][], bye: null }],
      })),
      venues: [
        {
          id: "v1",
          slots: Array.from({ length: count }, (_, i) => ({
            id: `s${i}`,
            date: jan(4),
            start: "19:00",
          })),
        },
      ],
      seed: SEED,
    });
    expect(result.ok && result.value.games).toHaveLength(count);
  }, 60_000);
});
