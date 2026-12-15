import type { DateString, TimeString } from "../league/types";
import { ok, type Result } from "../result";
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

export type SeasonSchedule = { games: AssignedGame[] };

export type AssignError = { code: "NO_VALID_SCHEDULE" };

export function assignSlots(input: AssignInput): Result<SeasonSchedule, AssignError> {
  const [venue] = input.venues;
  const [slot] = venue.slots;
  const games = input.divisions.flatMap((division) =>
    division.rounds.flatMap((round, r) =>
      round.games.map(([home, away]) => ({
        divisionId: division.id,
        round: r + 1,
        homeTeamId: home,
        awayTeamId: away,
        venueId: venue.id,
        slotId: slot.id,
        date: slot.date,
        start: slot.start,
      })),
    ),
  );
  return ok({ games });
}
