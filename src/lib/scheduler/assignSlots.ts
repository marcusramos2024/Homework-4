import type { DateString, TimeString } from "../league/types";
import { err, ok, type Result } from "../result";
import type { RoundRobinSchedule } from "./roundRobin";

export type SlotInput = { id: string; date: DateString; start: TimeString };
export type VenueInput = { id: string; slots: SlotInput[] };
export type DivisionRounds = { id: string; rounds: RoundRobinSchedule };

export type AssignInput = {
  divisions: DivisionRounds[];
  venues: VenueInput[];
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
  const playDates = new Map<string, Set<DateString>>();
  const datesOf = (team: string): Set<DateString> => {
    const dates = playDates.get(team) ?? new Set<DateString>();
    playDates.set(team, dates);
    return dates;
  };

  const games: AssignedGame[] = [];
  for (const pairing of pairings) {
    const home = datesOf(pairing.homeTeamId);
    const away = datesOf(pairing.awayTeamId);
    const slot = slots.find((s) => !used.has(s) && !home.has(s.date) && !away.has(s.date));
    if (!slot) return err({ code: "NO_VALID_SCHEDULE" });
    used.add(slot);
    home.add(slot.date);
    away.add(slot.date);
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
