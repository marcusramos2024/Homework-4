import { toDayNumber } from "../league/time";
import type { DateString, TimeString } from "../league/types";
import { err, ok, type Result } from "../result";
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

type Slot = SlotInput & { venueId: string };

type Pairing = { divisionId: string; round: number; homeTeamId: string; awayTeamId: string };

export function assignSlots(input: AssignInput): Result<SeasonSchedule, AssignError> {
  const slots: Slot[] = input.venues.flatMap((venue) =>
    venue.slots.map((slot) => ({ ...slot, venueId: venue.id })),
  );
  const pairings: Pairing[] = input.divisions.flatMap((division) =>
    division.rounds.flatMap((round, r) =>
      round.games.map(([home, away]) => ({
        divisionId: division.id,
        round: r + 1,
        homeTeamId: home,
        awayTeamId: away,
      })),
    ),
  );
  slots.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));

  const used = new Set<Slot>();
  const playDays = new Map<string, Set<number>>();
  const daysOf = (team: string): Set<number> => {
    const days = playDays.get(team) ?? new Set<number>();
    playDays.set(team, days);
    return days;
  };
  // A team that plays on day d blocks d-1, d and d+1 (one game a day, no back to back nights).
  const free = (days: Set<number>, day: number): boolean =>
    !days.has(day - 1) && !days.has(day) && !days.has(day + 1);

  const blackoutDays = new Map<string, Set<number>>(
    Object.entries(input.blackouts ?? {}).map(([team, dates]) => [
      team,
      new Set(dates.map(toDayNumber)),
    ]),
  );
  const blackedOut = (team: string, day: number): boolean =>
    blackoutDays.get(team)?.has(day) ?? false;

  const games: AssignedGame[] = [];
  for (const pairing of pairings) {
    const home = daysOf(pairing.homeTeamId);
    const away = daysOf(pairing.awayTeamId);
    const slot = slots.find((s) => {
      const day = toDayNumber(s.date);
      return (
        !used.has(s) &&
        free(home, day) &&
        free(away, day) &&
        !blackedOut(pairing.homeTeamId, day) &&
        !blackedOut(pairing.awayTeamId, day)
      );
    });
    if (!slot) return err({ code: "NO_VALID_SCHEDULE" });
    const day = toDayNumber(slot.date);
    used.add(slot);
    home.add(day);
    away.add(day);
    games.push({
      ...pairing,
      venueId: slot.venueId,
      slotId: slot.id,
      date: slot.date,
      start: slot.start,
    });
  }

  const byes: Bye[] = input.divisions.flatMap((division) =>
    division.rounds.flatMap((round, r) =>
      round.bye === null ? [] : [{ divisionId: division.id, round: r + 1, teamId: round.bye }],
    ),
  );
  return ok({ games, byes });
}
