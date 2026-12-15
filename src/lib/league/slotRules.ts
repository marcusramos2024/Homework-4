import { MINUTES_PER_DAY, toMinutes } from "./time";
import type { DateString, LeagueError, TimeSlot } from "./types";

export type Season = { start: DateString; end: DateString };

const isOutside = (season: Season, date: DateString): boolean =>
  date < season.start || date > season.end;

/**
 * Problems with adding `candidate` to a venue that already has `existing` slots, or with
 * editing it (an existing slot with the candidate's id is its old version and is ignored).
 * Touching slots (19:00-20:00 and 20:00-21:00) do not overlap.
 */
export function slotProblems(
  season: Season,
  venueId: string,
  existing: readonly TimeSlot[],
  candidate: TimeSlot,
): LeagueError[] {
  const errors: LeagueError[] = [];
  if (isOutside(season, candidate.date)) {
    errors.push({ code: "SLOT_OUTSIDE_SEASON", venueId, slotId: candidate.id });
  }
  const start = toMinutes(candidate.start);
  const end = start + candidate.durationMinutes;
  if (end > MINUTES_PER_DAY) {
    errors.push({ code: "SLOT_CROSSES_MIDNIGHT", venueId, slotId: candidate.id });
  }
  for (const other of existing) {
    if (other.id === candidate.id || other.date !== candidate.date) continue;
    const otherStart = toMinutes(other.start);
    if (start < otherStart + other.durationMinutes && otherStart < end) {
      errors.push({ code: "SLOT_OVERLAP", venueId, slotIds: [candidate.id, other.id] });
    }
  }
  return errors;
}

/** Problems with changing a league's season dates, given the slots it already has. */
export function seasonProblems(
  season: Season,
  venues: readonly { id: string; slots: readonly TimeSlot[] }[],
): LeagueError[] {
  // YYYY-MM-DD strings sort the same way the dates do.
  if (season.end < season.start) {
    return [{ code: "SEASON_END_BEFORE_START", seasonStart: season.start, seasonEnd: season.end }];
  }
  return venues.flatMap((venue) =>
    venue.slots
      .filter((slot) => isOutside(season, slot.date))
      .map((slot): LeagueError => ({
        code: "SLOT_OUTSIDE_SEASON",
        venueId: venue.id,
        slotId: slot.id,
      })),
  );
}
