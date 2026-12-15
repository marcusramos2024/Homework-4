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
};

export type AssignedGame = {
  divisionId: string;
  /** 1-based round number from the round robin. */
  round: number;
  homeTeamId: string;
  awayTeamId: string;
  venueId: string;
  slotId: string;
  date: DateString;
  start: TimeString;
};

/** A team sitting out a round (odd team counts only). */
export type Bye = { divisionId: string; round: number; teamId: string };

export type SeasonSchedule = { games: AssignedGame[]; byes: Bye[] };

export type AssignError = { code: "NO_VALID_SCHEDULE" };

/** A slot is late when it starts at or after 21:00. */
export const LATE_START_MINUTES = 21 * 60;

/** `rank` is a seeded random tie-breaker between otherwise equal slots. */
type Slot = SlotInput & { venueId: string; day: number; late: boolean; rank: number };

type Pairing = { divisionId: string; round: number; homeTeamId: string; awayTeamId: string };

type TeamState = {
  divisionId: string;
  days: Set<number>;
  blackouts: Set<number>;
  late: number;
  remaining: number;
};

/**
 * Places every round robin game in a venue slot, by depth-first search with backtracking.
 * Games are placed in round order; for each one the search tries the free slots that keep
 * every rule, earliest date first, preferring late slots for teams that have had fewer.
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

  const teams = new Map<string, TeamState>();
  const divisionTeams = new Map<string, TeamState[]>();
  for (const pairing of pairings) {
    for (const id of [pairing.homeTeamId, pairing.awayTeamId]) {
      let team = teams.get(id);
      if (!team) {
        team = {
          divisionId: pairing.divisionId,
          days: new Set(),
          blackouts: new Set((input.blackouts?.[id] ?? []).map(toDayNumber)),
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

  // A team that plays on day d blocks d-1, d and d+1 (one game a day, no back to back nights).
  const canPlay = (team: TeamState, day: number): boolean =>
    !team.blackouts.has(day) &&
    !team.days.has(day - 1) &&
    !team.days.has(day) &&
    !team.days.has(day + 1);

  // Late counts can only grow, by at most each team's remaining games. If the team with the
  // most late games is already more than 1 ahead of what the lowest team can still reach,
  // no completion can balance the division.
  const lateStillBalanceable = (divisionId: string): boolean => {
    const group = divisionTeams.get(divisionId) ?? [];
    const most = Math.max(...group.map((t) => t.late));
    const leastReachable = Math.min(...group.map((t) => t.late + t.remaining));
    return most <= leastReachable + 1;
  };

  const used = new Set<Slot>();
  const chosen: Slot[] = [];

  const place = (index: number): boolean => {
    if (index === pairings.length) return true;
    const pairing = pairings[index];
    const home = teams.get(pairing.homeTeamId)!;
    const away = teams.get(pairing.awayTeamId)!;
    const group = divisionTeams.get(pairing.divisionId) ?? [];
    const fewestLate = Math.min(...group.map((t) => t.late));
    // Late slots suit teams at the division's minimum; teams ahead should avoid them.
    const latePreference = (slot: Slot): number =>
      slot.late ? home.late + away.late - 2 * fewestLate : 0.5;

    const candidates = slots
      .filter((slot) => !used.has(slot) && canPlay(home, slot.day) && canPlay(away, slot.day))
      .sort((a, b) => a.day - b.day || latePreference(a) - latePreference(b) || a.rank - b.rank);

    for (const slot of candidates) {
      used.add(slot);
      chosen[index] = slot;
      for (const team of [home, away]) {
        team.days.add(slot.day);
        team.remaining--;
        if (slot.late) team.late++;
      }
      if (lateStillBalanceable(pairing.divisionId) && place(index + 1)) return true;
      for (const team of [home, away]) {
        team.days.delete(slot.day);
        team.remaining++;
        if (slot.late) team.late--;
      }
      used.delete(slot);
    }
    return false;
  };

  if (!place(0)) return err({ code: "NO_VALID_SCHEDULE" });

  const games: AssignedGame[] = pairings.map((pairing, i) => ({
    ...pairing,
    venueId: chosen[i].venueId,
    slotId: chosen[i].id,
    date: chosen[i].date,
    start: chosen[i].start,
  }));
  const byes: Bye[] = input.divisions.flatMap((division) =>
    division.rounds.flatMap((round, r) =>
      round.bye === null ? [] : [{ divisionId: division.id, round: r + 1, teamId: round.bye }],
    ),
  );
  return ok({ games, byes });
}
