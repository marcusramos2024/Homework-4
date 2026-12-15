import { toDayNumber, toMinutes } from "../league/time";
import type { DateString, TimeString } from "../league/types";
import { err, ok, type Result } from "../result";
import { LATE_START_MINUTES, type ScheduleConstraint } from "./assignSlots";
import { mulberry32 } from "./random";
import { validateSchedule, type ScheduleProblem } from "./validateSchedule";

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
  /** Cap on search steps so a hard input can't hang the caller. */
  maxSteps?: number;
};

export type Move = { gameId: string; from: SlotRef | null; to: SlotRef };

export type RescheduleError = NoValidReschedule | TooManyAffected;

/** More games to move at once than one call will take on, so it can't tie up the server. */
export type TooManyAffected = {
  code: "TOO_LARGE";
  limit: "AFFECTED_GAMES";
  max: number;
  actual: number;
};

export type NoValidReschedule = {
  code: "NO_VALID_RESCHEDULE";
  /** The rules that could not all be met, in a fixed order. */
  unsatisfied: ScheduleConstraint[];
  /** The affected game the search got stuck on, when there was one. */
  unplaced: string | null;
  /** True if the search gave up at maxSteps rather than proving there is no answer. */
  searchLimitReached: boolean;
};

export const DEFAULT_RESCHEDULE_MAX_STEPS = 20_000;
/**
 * Most games one cancel or closure may move. A venue holds a handful of games a day, so this
 * is far above real use and only bounds the search.
 */
export const MAX_AFFECTED_GAMES = 50;

const CONSTRAINT_ORDER: ScheduleConstraint[] = [
  "ENOUGH_SLOTS",
  "ONE_GAME_PER_VENUE_SLOT",
  "ONE_GAME_PER_DAY",
  "NO_CONSECUTIVE_DAYS",
  "NO_BLACKOUT_DATES",
  "LATE_SLOT_BALANCE",
];

/** Plain code-unit order, the same in every locale. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const slotKey = (slot: SlotRef): string => `${slot.venueId}/${slot.slotId}`;
const isLate = (slot: SlotRef): boolean => toMinutes(slot.start) >= LATE_START_MINUTES;

/** A rule a slot assignment can break; every US-3 rule but the pairings and slot count. */
export type SlotProblem = Exclude<ScheduleProblem, "EVERY_PAIR_ONCE">;

export type ScheduleSnapshot = Pick<RescheduleInput, "divisions" | "games" | "blackouts">;

/**
 * The US-3 rules the slotted games break, with validateSchedule. Games without a slot (cancelled
 * ones) are left out, so the pairing rule is not judged here: moving games never changes who
 * plays whom.
 */
export function slotProblems(schedule: ScheduleSnapshot): SlotProblem[] {
  return validateSchedule({
    divisions: schedule.divisions,
    games: schedule.games.filter((game) => game.slot !== null),
    blackouts: schedule.blackouts,
  }).filter((problem): problem is SlotProblem => problem !== "EVERY_PAIR_ONCE");
}

/**
 * Rules `after` breaks that `before` did not. Moves are judged by this: a schedule that was
 * valid must stay valid, and one already broken (say, by a blackout added before the change)
 * must not get worse in a new way.
 */
export function introducedProblems(
  before: ScheduleSnapshot,
  after: ScheduleSnapshot,
): SlotProblem[] {
  const already = new Set(slotProblems(before));
  return slotProblems(after).filter((problem) => !already.has(problem));
}

/** A free slot, with its key, day number and lateness for the rules. */
type Candidate = { slot: SlotRef; key: string; day: number; late: boolean; rank: number };

/**
 * Suggests a new slot for each affected game. Every other game keeps its slot. Returns a
 * suggestion for every affected game, or an error naming the rules that could not be met;
 * never a partial one.
 */
export function suggestReschedule(input: RescheduleInput): Result<Move[], RescheduleError> {
  const affectedIds = new Set(input.affectedGameIds);
  // Sorted by ID, so the answer doesn't depend on the order the caller listed things in.
  const affected = input.games
    .filter((game) => affectedIds.has(game.id))
    .sort((a, b) => compare(a.id, b.id));
  const fixed = input.games.filter((game) => !affectedIds.has(game.id));

  // Every slot a game holds now is taken, the affected games' old slots included: those are
  // the slots that were cancelled or closed.
  const taken = new Set(input.games.flatMap((game) => (game.slot ? [slotKey(game.slot)] : [])));
  const free = new Map<string, Candidate>();
  for (const slot of input.freeSlots) {
    if (input.affectedGameIds.length > MAX_AFFECTED_GAMES) {
      return err({
        code: "TOO_LARGE",
        limit: "AFFECTED_GAMES",
        max: MAX_AFFECTED_GAMES,
        actual: input.affectedGameIds.length,
      });
    }
    if (!taken.has(slotKey(slot))) {
      free.set(slotKey(slot), {
        slot,
        key: slotKey(slot),
        day: toDayNumber(slot.date),
        late: isLate(slot),
        rank: 0,
      });
    }
  }
  // Seeded tie-break between otherwise equal slots, given out in key order.
  const random = mulberry32(input.seed);
  const candidates = [...free.values()].sort((a, b) => compare(a.key, b.key));
  for (const candidate of candidates) candidate.rank = random();
  if (candidates.length < affected.length) {
    return err({
      code: "NO_VALID_RESCHEDULE",
      unsatisfied: ["ENOUGH_SLOTS"],
      unplaced: null,
      searchLimitReached: false,
    });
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

  /** The schedule with every placed affected game in its chosen slot. */
  const withMoves = (): ScheduleSnapshot => ({
    ...input,
    games: input.games.map((game) => {
      const i = affected.indexOf(game);
      return i === -1 ? game : { ...game, slot: chosen[i].slot };
    }),
  });

  /**
   * Best slots first for each game, sorted once before the search: the same lateness as its
   * old slot (keeps late counts as they were), then the earliest date, then the seeded rank.
   * There are only two orders, one for games that were late and one for the rest.
   */
  const orderBy = (wasLate: boolean): Candidate[] => {
    const cost = (c: Candidate): number => (c.late === wasLate ? 0 : 1);
    return [...candidates].sort((a, b) => cost(a) - cost(b) || a.day - b.day || a.rank - b.rank);
  };
  const lateOrder = orderBy(true);
  const earlyOrder = orderBy(false);
  const orders = affected.map((game) => (game.slot && isLate(game.slot) ? lateOrder : earlyOrder));

  const maxSteps = input.maxSteps ?? DEFAULT_RESCHEDULE_MAX_STEPS;
  let steps = 0;
  let limitReached = false;
  let deepest = 0;

  /**
   * Depth-first search over the affected games, one slot each, backtracking when a game has
   * nowhere to go. Each slot tried for a game is one step.
   */
  const place = (index: number): boolean => {
    if (index === affected.length) {
      // The date rules were kept slot by slot; late balance is a whole-division rule. The
      // whole-schedule check costs steps in proportion to the schedule's size, so a big league
      // with many dead ends can't run up an unbounded number of them.
      steps += Math.floor(input.games.length / 100);
      const introduced = introducedProblems(input, withMoves());
      introduced.forEach((problem) => blockers.add(problem));
      return introduced.length === 0;
    }
    const game = affected[index];
    deepest = Math.max(deepest, index);
    const rejected = new Set<ScheduleConstraint>();
    let tried = 0;
    for (const candidate of orders[index]) {
      if (steps >= maxSteps) {
        limitReached = true;
        return false;
      }
      steps++;
      const broken =
        (used.has(candidate.key) ? "ONE_GAME_PER_VENUE_SLOT" : null) ??
        brokenRule(game.homeTeamId, candidate.day) ??
        brokenRule(game.awayTeamId, candidate.day);
      if (broken) {
        rejected.add(broken);
        continue;
      }
      tried++;
      used.add(candidate.key);
      play(game.homeTeamId, candidate.day);
      play(game.awayTeamId, candidate.day);
      chosen[index] = candidate;
      if (place(index + 1)) return true;
      used.delete(candidate.key);
      unplay(game.homeTeamId, candidate.day);
      unplay(game.awayTeamId, candidate.day);
      if (limitReached) return false;
    }
    // Dead end: remember why this game had nowhere to go.
    if (tried === 0) rejected.forEach((rule) => blockers.add(rule));
    return false;
  };

  if (!place(0)) {
    return err({
      code: "NO_VALID_RESCHEDULE",
      unsatisfied: CONSTRAINT_ORDER.filter((rule) => blockers.has(rule)),
      unplaced: affected[deepest]?.id ?? null,
      searchLimitReached: limitReached,
    });
  }
  return ok(affected.map((game, i) => ({ gameId: game.id, from: game.slot, to: chosen[i].slot })));
}
