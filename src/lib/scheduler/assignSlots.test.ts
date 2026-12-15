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
      divisions: [division("d1", teams(4)), division("d2", teams(4).map((t) => `${t}b`))],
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
});
