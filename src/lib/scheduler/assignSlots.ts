import { toDayNumber, toMinutes } from "../league/time";
import type { DateString, TimeString } from "../league/types";
import { err, ok, type Result } from "../result";
import { mulberry32 } from "./random";
import type { RoundRobinSchedule } from "./roundRobin";

export type SlotInput = { id: string; date: DateString; start: TimeString };
export type VenueInput = { id: string; slots: SlotInput[] };
export type DivisionRounds = { id: string; rounds: RoundRobinSchedule };

export type AssignInput = {
  divisions: DivisionRounds[];
  venues: VenueInput[];
  /** Dates each team can't play, keyed by team ID. */
  blackouts?: Record<string, DateString[]>;
  seed: number;
  /** Cap on search steps so a hard input can't hang the caller. */
  maxSteps?: number;
};

export type Pairing = {
  divisionId: string;
  /** 1-based round number from the round robin. */
  round: number;
  homeTeamId: string;
  awayTeamId: string;
};

export type AssignedGame = Pairing & {
  venueId: string;
  slotId: string;
  date: DateString;
  start: TimeString;
};

/** A team sitting out a round (odd team counts only). */
export type Bye = { divisionId: string; round: number; teamId: string };

export type SeasonSchedule = { games: AssignedGame[]; byes: Bye[] };

export type ScheduleConstraint =
  | "ENOUGH_SLOTS"
  | "ONE_GAME_PER_VENUE_SLOT"
  | "ONE_GAME_PER_DAY"
  | "NO_CONSECUTIVE_DAYS"
  | "NO_BLACKOUT_DATES"
  | "LATE_SLOT_BALANCE";

export type AssignError = {
  code: "NO_VALID_SCHEDULE";
  /** The rules that could not all be met, in a fixed order. */
  unsatisfied: ScheduleConstraint[];
  /** The game the search got stuck on, when there was one. */
  unplaced: Pairing | null;
  /** True if the search gave up at maxSteps rather than proving there is no schedule. */
  searchLimitReached: boolean;
  /** Search steps used by the whole call, diagnosis included; never more than maxSteps. */
  stepsUsed: number;
};

/** A slot is late when it starts at or after 21:00. */
export const LATE_START_MINUTES = 21 * 60;
export const DEFAULT_MAX_STEPS = 50_000;
const RESTARTS = 5;

const CONSTRAINT_ORDER: ScheduleConstraint[] = [
  "ENOUGH_SLOTS",
  "ONE_GAME_PER_VENUE_SLOT",
  "ONE_GAME_PER_DAY",
  "NO_CONSECUTIVE_DAYS",
  "NO_BLACKOUT_DATES",
  "LATE_SLOT_BALANCE",
];

/** Rules the diagnosis switches off one at a time. Slot capacity is physical, so it stays on. */
const RELAXABLE: ScheduleConstraint[] = [
  "ONE_GAME_PER_DAY",
  "NO_CONSECUTIVE_DAYS",
  "NO_BLACKOUT_DATES",
  "LATE_SLOT_BALANCE",
];

/** `rank` is a seeded random tie-breaker between otherwise equal slots. */
type Slot = SlotInput & { venueId: string; day: number; late: boolean; rank: number };

type TeamState = {
  divisionId: string;
  /** Day number -> games that day (more than 1 only while ONE_GAME_PER_DAY is relaxed). */
  days: Map<number, number>;
  blackouts: Set<number>;
  late: number;
  remaining: number;
};

/** Steps left for the whole assignSlots call, shared by every search run in it. */
type Budget = { remaining: number; used: number };

type SearchResult =
  | { found: true; chosen: Slot[] }
  | {
      found: false;
      limitReached: boolean;
      deepest: number;
      blockers: Set<ScheduleConstraint>;
    };

/**
 * Places every round robin game in a venue slot. Returns the whole schedule, or an error
 * naming the rules that could not all be met; never a partial schedule.
 */
export function assignSlots(input: AssignInput): Result<SeasonSchedule, AssignError> {
  const random = mulberry32(input.seed);
  const slots: Slot[] = input.venues
    .flatMap((venue) =>
      venue.slots.map((slot) => ({
        ...slot,
        venueId: venue.id,
        day: toDayNumber(slot.date),
        late: toMinutes(slot.start) >= LATE_START_MINUTES,
        rank: random(),
      })),
    )
    .sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));

  // Games in round order, interleaving divisions so every division moves through the season together.
  const pairings: Pairing[] = input.divisions
    .flatMap((division) =>
      division.rounds.flatMap((round, r) =>
        round.games.map(([home, away]) => ({
          divisionId: division.id,
          round: r + 1,
          homeTeamId: home,
          awayTeamId: away,
        })),
      ),
    )
    .sort((a, b) => a.round - b.round);

  const byes: Bye[] = input.divisions.flatMap((division) =>
    division.rounds.flatMap((round, r) =>
      round.bye === null ? [] : [{ divisionId: division.id, round: r + 1, teamId: round.bye }],
    ),
  );

  if (pairings.length > slots.length) {
    return err({
      code: "NO_VALID_SCHEDULE",
      unsatisfied: ["ENOUGH_SLOTS"],
      unplaced: null,
      searchLimitReached: false,
      stepsUsed: 0,
    });
  }

  // One budget for the whole call. Half goes to finding a schedule, the rest to diagnosis.
  const maxSteps = input.maxSteps ?? DEFAULT_MAX_STEPS;
  const budget: Budget = { remaining: maxSteps, used: 0 };
  const blackouts = input.blackouts ?? {};

  // Backtracking that goes wrong early can churn for a long time, so the search budget is
  // split across a few restarts, each with a fresh seeded tie-break order. Still deterministic.
  // Each attempt gets at least two steps per game, so long seasons get a real try.
  const searchBudget = Math.ceil(maxSteps / 2);
  const perAttempt = Math.max(Math.ceil(searchBudget / RESTARTS), 2 * pairings.length);
  let result = search(pairings, slots, blackouts, null, perAttempt, budget);
  for (let i = 1; i < RESTARTS && !result.found && result.limitReached; i++) {
    if (budget.used >= searchBudget) break;
    const reranked = slots.map((slot) => ({ ...slot, rank: random() }));
    result = search(pairings, reranked, blackouts, null, perAttempt, budget);
  }

  if (result.found) {
    const chosen = result.chosen;
    const games = pairings.map((pairing, i) => ({
      ...pairing,
      venueId: chosen[i].venueId,
      slotId: chosen[i].id,
      date: chosen[i].date,
      start: chosen[i].start,
    }));
    return ok({ games, byes });
  }

  // Diagnosis: the rules that, dropped on their own, would let a schedule through. Each run
  // gets an equal share of what is left of the budget. If no single rule is to blame, report
  // every rule that turned slots away where the search stuck.
  const culprits: ScheduleConstraint[] = [];
  RELAXABLE.forEach((rule, i) => {
    const share = Math.floor(budget.remaining / (RELAXABLE.length - i));
    if (share > 0 && search(pairings, slots, blackouts, rule, share, budget).found) {
      culprits.push(rule);
    }
  });
  const unsatisfied = culprits.length > 0 ? culprits : [...result.blockers];
  return err({
    code: "NO_VALID_SCHEDULE",
    unsatisfied: CONSTRAINT_ORDER.filter((rule) => unsatisfied.includes(rule)),
    unplaced: pairings[result.deepest] ?? null,
    searchLimitReached: result.limitReached,
    stepsUsed: budget.used,
  });
}

/**
 * Depth-first search with backtracking. Games are placed in order; for each one the search
 * tries the free slots that keep every rule: slots that keep late games balanced first, then
 * the earliest date, then the seeded rank.
 */
function search(
  pairings: Pairing[],
  slots: Slot[],
  blackouts: Record<string, DateString[]>,
  relaxed: ScheduleConstraint | null,
  maxSteps: number,
  budget: Budget,
): SearchResult {
  const enforce = (rule: ScheduleConstraint): boolean => rule !== relaxed;

  const teams = new Map<string, TeamState>();
  const divisionTeams = new Map<string, TeamState[]>();
  for (const pairing of pairings) {
    for (const id of [pairing.homeTeamId, pairing.awayTeamId]) {
      let team = teams.get(id);
      if (!team) {
        team = {
          divisionId: pairing.divisionId,
          days: new Map(),
          blackouts: new Set((blackouts[id] ?? []).map(toDayNumber)),
          late: 0,
          remaining: 0,
        };
        teams.set(id, team);
        divisionTeams.set(pairing.divisionId, [
          ...(divisionTeams.get(pairing.divisionId) ?? []),
          team,
        ]);
      }
      team.remaining++;
    }
  }
  const teamOf = (id: string): TeamState => teams.get(id) as TeamState;

  /** The first rule this slot breaks for this team, or null if the team can play in it. */
  const brokenRule = (team: TeamState, day: number): ScheduleConstraint | null => {
    if (enforce("NO_BLACKOUT_DATES") && team.blackouts.has(day)) return "NO_BLACKOUT_DATES";
    if (enforce("ONE_GAME_PER_DAY") && team.days.has(day)) return "ONE_GAME_PER_DAY";
    if (enforce("NO_CONSECUTIVE_DAYS") && (team.days.has(day - 1) || team.days.has(day + 1))) {
      return "NO_CONSECUTIVE_DAYS";
    }
    return null;
  };

  // Late counts can only grow, by at most each team's remaining games. If the team with the
  // most late games is already more than 1 ahead of what the lowest team can still reach,
  // no completion can balance the division.
  const lateStillBalanceable = (divisionId: string): boolean => {
    if (!enforce("LATE_SLOT_BALANCE")) return true;
    const group = divisionTeams.get(divisionId) ?? [];
    const most = group.reduce((max, t) => Math.max(max, t.late), 0);
    const leastReachable = group.reduce((min, t) => Math.min(min, t.late + t.remaining), Infinity);
    return most <= leastReachable + 1;
  };

  const used = new Set<Slot>();
  const chosen: Slot[] = [];
  const blockers = new Set<ScheduleConstraint>();
  let steps = 0;
  let limitReached = false;
  let deepest = 0;

  const move = (team: TeamState, slot: Slot, direction: 1 | -1): void => {
    const count = (team.days.get(slot.day) ?? 0) + direction;
    if (count === 0) team.days.delete(slot.day);
    else team.days.set(slot.day, count);
    team.remaining -= direction;
    if (slot.late) team.late += direction;
  };

  /** Candidate slots for one game, best first, and the rules that ruled the others out. */
  const candidatesFor = (
    index: number,
  ): { candidates: Slot[]; rejected: Set<ScheduleConstraint> } => {
    const pairing = pairings[index];
    const home = teamOf(pairing.homeTeamId);
    const away = teamOf(pairing.awayTeamId);
    const division = divisionTeams.get(pairing.divisionId) ?? [];
    const fewestLate = division.reduce((min, t) => Math.min(min, t.late), Infinity);
    // A late slot is only "free" for two teams that both sit at the division's fewest late
    // games: giving it to them keeps max - min <= 1 with no lookahead. Anyone else tries every
    // other slot first, even on a later day, and only falls back to a late one if they must.
    // On the same day, two such teams take the late slot, so late slots get used steadily
    // through the season instead of piling up at the end.
    const bothAtFewest = home.late === fewestLate && away.late === fewestLate;
    const lateCost = (slot: Slot): number => (slot.late && !bothAtFewest ? 1 : 0);
    const sameDayOrder = (slot: Slot): number => (slot.late && bothAtFewest ? 0 : 1);

    const rejected = new Set<ScheduleConstraint>();
    const candidates = slots.filter((slot) => {
      const broken =
        (used.has(slot) ? "ONE_GAME_PER_VENUE_SLOT" : null) ??
        brokenRule(home, slot.day) ??
        brokenRule(away, slot.day);
      if (broken) rejected.add(broken);
      return broken === null;
    });
    candidates.sort(
      (a, b) =>
        lateCost(a) - lateCost(b) ||
        a.day - b.day ||
        sameDayOrder(a) - sameDayOrder(b) ||
        a.rank - b.rank,
    );
    return { candidates, rejected };
  };

  // Iterative depth-first search with an explicit stack, so a long season can't overflow the
  // call stack. Each frame is one game: its candidates, the next one to try, and whether
  // a slot is currently placed for it.
  type Frame = {
    index: number;
    candidates: Slot[];
    rejected: Set<ScheduleConstraint>;
    next: number;
    placed: boolean;
    lateBlocked: boolean;
  };
  const stack: Frame[] = [];

  /** Takes a step for game `index`; false when the budget is spent. */
  const enter = (index: number): boolean => {
    if (steps >= maxSteps || budget.remaining <= 0) {
      limitReached = true;
      return false;
    }
    steps++;
    budget.remaining--;
    budget.used++;
    deepest = Math.max(deepest, index);
    stack.push({ index, ...candidatesFor(index), next: 0, placed: false, lateBlocked: false });
    return true;
  };

  if (pairings.length === 0) return { found: true, chosen };
  if (!enter(0)) return { found: false, limitReached, deepest, blockers };

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const pairing = pairings[frame.index];
    const home = teamOf(pairing.homeTeamId);
    const away = teamOf(pairing.awayTeamId);

    if (frame.placed) {
      const slot = chosen[frame.index];
      move(home, slot, -1);
      move(away, slot, -1);
      used.delete(slot);
      frame.placed = false;
    }

    if (frame.next < frame.candidates.length) {
      const slot = frame.candidates[frame.next++];
      used.add(slot);
      chosen[frame.index] = slot;
      move(home, slot, 1);
      move(away, slot, 1);
      frame.placed = true;
      if (!lateStillBalanceable(pairing.divisionId)) {
        frame.lateBlocked = true;
        continue; // undone at the top of the next loop
      }
      if (frame.index + 1 === pairings.length) return { found: true, chosen };
      if (!enter(frame.index + 1)) return { found: false, limitReached, deepest, blockers };
      continue;
    }

    // Dead end: remember why this game had nowhere to go, then backtrack.
    if (frame.candidates.length === 0) frame.rejected.forEach((rule) => blockers.add(rule));
    if (frame.lateBlocked) blockers.add("LATE_SLOT_BALANCE");
    stack.pop();
  }
  return { found: false, limitReached, deepest, blockers };
}
