import { toDayNumber, toMinutes } from "../league/time";
import type { DateString, TimeString } from "../league/types";
import { LATE_START_MINUTES, type ScheduleConstraint } from "./assignSlots";

export type ScheduleToCheck = {
  /** The league's divisions and teams as they are now. */
  divisions: { id: string; teamIds: string[] }[];
  /** The stored games, with their slots as they are now (null if a game has no slot). */
  games: {
    divisionId: string;
    homeTeamId: string;
    awayTeamId: string;
    slot: { venueId: string; slotId: string; date: DateString; start: TimeString } | null;
  }[];
  /** Current blackout dates, keyed by team ID. */
  blackouts: Record<string, DateString[]>;
};

export type ScheduleProblem = "EVERY_PAIR_ONCE" | Exclude<ScheduleConstraint, "ENOUGH_SLOTS">;

const PROBLEM_ORDER: ScheduleProblem[] = [
  "EVERY_PAIR_ONCE",
  "ONE_GAME_PER_VENUE_SLOT",
  "ONE_GAME_PER_DAY",
  "NO_CONSECUTIVE_DAYS",
  "NO_BLACKOUT_DATES",
  "LATE_SLOT_BALANCE",
];

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Checks a stored schedule against the league as it is now, with the same US-3 rules the
 * generator keeps. Teams, slots or blackouts that changed after generation show up here.
 * Returns the broken rules in a fixed order; an empty list means the schedule still holds.
 */
export function validateSchedule({
  divisions,
  games,
  blackouts,
}: ScheduleToCheck): ScheduleProblem[] {
  const problems = new Set<ScheduleProblem>();

  // Every pair of current teams in each division meets exactly once, and nobody else plays.
  for (const division of divisions) {
    const expected = new Set<string>();
    division.teamIds.forEach((a, i) =>
      division.teamIds.slice(i + 1).forEach((b) => expected.add(pairKey(a, b))),
    );
    const played = games
      .filter((g) => g.divisionId === division.id)
      .map((g) => pairKey(g.homeTeamId, g.awayTeamId));
    if (
      played.length !== expected.size ||
      new Set(played).size !== played.length ||
      played.some((key) => !expected.has(key))
    ) {
      problems.add("EVERY_PAIR_ONCE");
    }
  }
  const divisionIds = new Set(divisions.map((d) => d.id));
  if (games.some((g) => !divisionIds.has(g.divisionId))) problems.add("EVERY_PAIR_ONCE");

  // Each game has a slot of its own.
  const slotKeys = games.map((g) => (g.slot ? `${g.slot.venueId}/${g.slot.slotId}` : null));
  if (slotKeys.includes(null) || new Set(slotKeys).size !== slotKeys.length) {
    problems.add("ONE_GAME_PER_VENUE_SLOT");
  }

  const days = new Map<string, number[]>();
  const late = new Map<string, number>();
  for (const game of games) {
    if (!game.slot) continue;
    const day = toDayNumber(game.slot.date);
    const isLate = toMinutes(game.slot.start) >= LATE_START_MINUTES;
    for (const team of [game.homeTeamId, game.awayTeamId]) {
      if ((blackouts[team] ?? []).includes(game.slot.date)) problems.add("NO_BLACKOUT_DATES");
      days.set(team, [...(days.get(team) ?? []), day]);
      if (isLate) late.set(team, (late.get(team) ?? 0) + 1);
    }
  }
  for (const teamDays of days.values()) {
    const sorted = [...teamDays].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === sorted[i - 1]) problems.add("ONE_GAME_PER_DAY");
      else if (sorted[i] - sorted[i - 1] === 1) problems.add("NO_CONSECUTIVE_DAYS");
    }
  }

  // Late slots stay balanced within each division (max - min <= 1).
  for (const division of divisions) {
    if (division.teamIds.length === 0) continue;
    const counts = division.teamIds.map((team) => late.get(team) ?? 0);
    if (Math.max(...counts) - Math.min(...counts) > 1) problems.add("LATE_SLOT_BALANCE");
  }

  return PROBLEM_ORDER.filter((problem) => problems.has(problem));
}
