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
    });
  }

  // Backtracking that goes wrong early can churn for a long time, so the step budget is split
  // across a few restarts, each with a fresh seeded tie-break order. Still deterministic.
  const stepsPerAttempt = Math.ceil((input.maxSteps ?? DEFAULT_MAX_STEPS) / RESTARTS);
  const run = (relaxed: ScheduleConstraint | null): SearchResult => {
    let attempt = search(pairings, slots, input.blackouts ?? {}, relaxed, stepsPerAttempt);
    for (let i = 1; i < RESTARTS && !attempt.found && attempt.limitReached; i++) {
      const reranked = slots.map((slot) => ({ ...slot, rank: random() }));
      attempt = search(pairings, reranked, input.blackouts ?? {}, relaxed, stepsPerAttempt);
    }
    return attempt;
  };

  const result = run(null);
  if (result.found) {
    const games = pairings.map((pairing, i) => ({
      ...pairing,
      venueId: result.chosen[i].venueId,
      slotId: result.chosen[i].id,
      date: result.chosen[i].date,
      start: result.chosen[i].start,
    }));
    return ok({ games, byes });
  }

  // Diagnosis: the rules that, dropped on their own, would let a schedule through. If no
  // single rule is to blame, report every rule that turned slots away where the search stuck.
  const culprits = RELAXABLE.filter((rule) => run(rule).found);
  const unsatisfied = culprits.length > 0 ? culprits : [...result.blockers];
  return err({
    code: "NO_VALID_SCHEDULE",
    unsatisfied: CONSTRAINT_ORDER.filter((rule) => unsatisfied.includes(rule)),
    unplaced: pairings[result.deepest] ?? null,
    searchLimitReached: result.limitReached,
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
    const most = Math.max(...group.map((t) => t.late));
    const leastReachable = Math.min(...group.map((t) => t.late + t.remaining));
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

  const place = (index: number): boolean => {
    if (index === pairings.length) return true;
    if (++steps > maxSteps) {
      limitReached = true;
      return false;
    }
    deepest = Math.max(deepest, index);

    const pairing = pairings[index];
    const home = teamOf(pairing.homeTeamId);
    const away = teamOf(pairing.awayTeamId);
    const division = divisionTeams.get(pairing.divisionId) ?? [];
    const fewestLate = Math.min(...division.map((t) => t.late));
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

    let lateBlocked = false;
    for (const slot of candidates) {
      used.add(slot);
      chosen[index] = slot;
      move(home, slot, 1);
      move(away, slot, 1);
      const balanceable = lateStillBalanceable(pairing.divisionId);
      if (!balanceable) lateBlocked = true;
      if (balanceable && place(index + 1)) return true;
      move(home, slot, -1);
      move(away, slot, -1);
      used.delete(slot);
      if (limitReached) return false;
    }

    // Dead end: remember why this game had nowhere to go.
    if (candidates.length === 0) rejected.forEach((rule) => blockers.add(rule));
    if (lateBlocked) blockers.add("LATE_SLOT_BALANCE");
    return false;
  };

  if (place(0)) return { found: true, chosen };
  return { found: false, limitReached, deepest, blockers };
}
