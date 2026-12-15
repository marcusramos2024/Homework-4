import { toDayNumber } from "../league/time";
import type { DateString, TimeString } from "../league/types";
import { err, ok, type Result } from "../result";
import type { ScheduleConstraint } from "./assignSlots";

export type SlotRef = { venueId: string; slotId: string; date: DateString; start: TimeString };

export type ScheduledGame = {
  id: string;
  divisionId: string;
  homeTeamId: string;
  awayTeamId: string;
  /** Where the game is now; null if it has no slot. */
  slot: SlotRef | null;
};

export type RescheduleInput = {
  /** The league's divisions and teams, for the late-slot balance. */
  divisions: { id: string; teamIds: string[] }[];
  /** Every game on the schedule, the affected ones still at their old slots. */
  games: ScheduledGame[];
  /** The games to move: a cancelled game, or every game at a closed venue on that day. */
  affectedGameIds: string[];
  /** Slots the affected games may move to. Closed slots must already be left out. */
  freeSlots: SlotRef[];
  /** Blackout dates, keyed by team ID. */
  blackouts: Record<string, DateString[]>;
  seed: number;
};

export type Move = { gameId: string; from: SlotRef | null; to: SlotRef };

export type RescheduleError = {
  code: "NO_VALID_RESCHEDULE";
  unsatisfied: ScheduleConstraint[];
};

const slotKey = (slot: SlotRef): string => `${slot.venueId}/${slot.slotId}`;

/** A free slot, with its key and day number for the rules. */
type Candidate = { slot: SlotRef; key: string; day: number };

/**
 * Suggests a new slot for each affected game. Every other game keeps its slot. Returns a
 * suggestion for every affected game, or an error naming the rules that could not be met;
 * never a partial one.
 */
export function suggestReschedule(input: RescheduleInput): Result<Move[], RescheduleError> {
  const affectedIds = new Set(input.affectedGameIds);
  const affected = input.games.filter((game) => affectedIds.has(game.id));
  const fixed = input.games.filter((game) => !affectedIds.has(game.id));

  // Every slot a game holds now is taken, the affected games' old slots included: those are
  // the slots that were cancelled or closed.
  const taken = new Set(input.games.flatMap((game) => (game.slot ? [slotKey(game.slot)] : [])));
  const free = new Map<string, Candidate>();
  for (const slot of input.freeSlots) {
    if (!taken.has(slotKey(slot))) {
      free.set(slotKey(slot), { slot, key: slotKey(slot), day: toDayNumber(slot.date) });
    }
  }
  const candidates = [...free.values()].sort((a, b) => a.day - b.day);
  if (candidates.length < affected.length) {
    return err({ code: "NO_VALID_RESCHEDULE", unsatisfied: ["ENOUGH_SLOTS"] });
  }

  // Days each team plays on: the unaffected games, then each placed affected game.
  const days = new Map<string, number[]>();
  const play = (team: string, day: number): void => {
    days.set(team, [...(days.get(team) ?? []), day]);
  };
  const unplay = (team: string, day: number): void => {
    const list = days.get(team) ?? [];
    list.splice(list.indexOf(day), 1);
  };
  for (const game of fixed) {
    if (!game.slot) continue;
    const day = toDayNumber(game.slot.date);
    play(game.homeTeamId, day);
    play(game.awayTeamId, day);
  }

  const blackouts = new Map(
    Object.entries(input.blackouts).map(([team, dates]) => [team, new Set(dates.map(toDayNumber))]),
  );

  /** The first rule this slot breaks for this team, or null if the team can play in it. */
  const brokenRule = (team: string, day: number): ScheduleConstraint | null => {
    const teamDays = days.get(team) ?? [];
    if (blackouts.get(team)?.has(day)) return "NO_BLACKOUT_DATES";
    if (teamDays.includes(day)) return "ONE_GAME_PER_DAY";
    if (teamDays.includes(day - 1) || teamDays.includes(day + 1)) return "NO_CONSECUTIVE_DAYS";
    return null;
  };

  const used = new Set<string>();
  const chosen: Candidate[] = [];
  const blockers = new Set<ScheduleConstraint>();

  /** Depth-first search over the affected games, one slot each. */
  const place = (index: number): boolean => {
    if (index === affected.length) return true;
    const game = affected[index];
    for (const candidate of candidates) {
      const broken =
        (used.has(candidate.key) ? "ONE_GAME_PER_VENUE_SLOT" : null) ??
        brokenRule(game.homeTeamId, candidate.day) ??
        brokenRule(game.awayTeamId, candidate.day);
      if (broken) {
        blockers.add(broken);
        continue;
      }
      used.add(candidate.key);
      play(game.homeTeamId, candidate.day);
      play(game.awayTeamId, candidate.day);
      chosen[index] = candidate;
      if (place(index + 1)) return true;
      used.delete(candidate.key);
      unplay(game.homeTeamId, candidate.day);
      unplay(game.awayTeamId, candidate.day);
    }
    return false;
  };

  if (!place(0)) {
    return err({ code: "NO_VALID_RESCHEDULE", unsatisfied: [...blockers] });
  }
  return ok(affected.map((game, i) => ({ gameId: game.id, from: game.slot, to: chosen[i].slot })));
}
