import { describe, expect, it } from "vitest";
import { suggestReschedule, type RescheduleInput, type SlotRef } from "./reschedule";

/** January 2027 dates, day 1 to 31. */
function jan(day: number): string {
  return `2027-01-${String(day).padStart(2, "0")}`;
}

function slot(venueId: string, day: number, start = "19:00"): SlotRef {
  return { venueId, slotId: `${venueId}-${jan(day)}-${start}`, date: jan(day), start };
}

const teams = ["a", "b", "c", "d"];

/**
 * A valid 4-team season: three rounds on Jan 5, 8 and 11, two venues, all at 19:00.
 * Every team plays every third day, so a game moved to Jan 14 or later fits.
 */
function season(overrides: Partial<RescheduleInput> = {}): RescheduleInput {
  return {
    divisions: [{ id: "d1", teamIds: teams }],
    games: [
      { id: "g1", divisionId: "d1", homeTeamId: "a", awayTeamId: "b", slot: slot("v1", 5) },
      { id: "g2", divisionId: "d1", homeTeamId: "c", awayTeamId: "d", slot: slot("v2", 5) },
      { id: "g3", divisionId: "d1", homeTeamId: "a", awayTeamId: "c", slot: slot("v1", 8) },
      { id: "g4", divisionId: "d1", homeTeamId: "b", awayTeamId: "d", slot: slot("v2", 8) },
      { id: "g5", divisionId: "d1", homeTeamId: "a", awayTeamId: "d", slot: slot("v1", 11) },
      { id: "g6", divisionId: "d1", homeTeamId: "b", awayTeamId: "c", slot: slot("v2", 11) },
    ],
    affectedGameIds: ["g1"],
    freeSlots: [slot("v1", 14)],
    blackouts: {},
    seed: 1,
    ...overrides,
  };
}

describe("suggestReschedule", () => {
  it("moves only the cancelled game, to a free slot, and says where it came from", () => {
    const result = suggestReschedule(season());
    expect(result).toEqual({
      ok: true,
      value: [{ gameId: "g1", from: slot("v1", 5), to: slot("v1", 14) }],
    });
  });
});
