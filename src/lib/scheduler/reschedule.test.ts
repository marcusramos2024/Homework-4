import { describe, expect, it } from "vitest";
import {
  MAX_AFFECTED_GAMES,
  introducedProblems,
  suggestReschedule,
  type RescheduleInput,
  type SlotRef,
} from "./reschedule";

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

/** gameId -> suggested slot ID; throws if there is no suggestion. */
function moved(input: RescheduleInput): Record<string, string> {
  const result = suggestReschedule(input);
  if (!result.ok) throw new Error(`expected suggestions, got ${JSON.stringify(result.error)}`);
  return Object.fromEntries(result.value.map((move) => [move.gameId, move.to.slotId]));
}

describe("suggestReschedule", () => {
  it("moves only the cancelled game, to a free slot, and says where it came from", () => {
    const result = suggestReschedule(season());
    expect(result).toEqual({
      ok: true,
      value: [{ gameId: "g1", from: slot("v1", 5), to: slot("v1", 14) }],
    });
  });

  it("never suggests a slot another game holds, the game's own old slot, or one slot twice", () => {
    expect(
      moved(season({ freeSlots: [slot("v1", 5), slot("v1", 8), slot("v2", 11), slot("v1", 14)] })),
    ).toEqual({ g1: slot("v1", 14).slotId });

    const both = moved(
      season({
        affectedGameIds: ["g1", "g2"],
        freeSlots: [slot("v1", 14), slot("v1", 14), slot("v2", 14)],
      }),
    );
    expect(new Set(Object.values(both)).size).toBe(2);
  });

  it("never puts a team in two games on one day", () => {
    expect(moved(season({ freeSlots: [slot("v3", 8), slot("v1", 14)] }))).toEqual({
      g1: slot("v1", 14).slotId,
    });

    // g1 (a-b) and g3 (a-c) both moved: team a still plays once a day.
    const both = moved(
      season({
        affectedGameIds: ["g1", "g3"],
        freeSlots: [slot("v1", 14), slot("v2", 14), slot("v1", 17)],
      }),
    );
    expect(both.g1.slice(3, 13)).not.toBe(both.g3.slice(3, 13));
  });

  it("never puts a team on back-to-back days", () => {
    expect(moved(season({ freeSlots: [slot("v3", 7), slot("v3", 12), slot("v1", 14)] }))).toEqual({
      g1: slot("v1", 14).slotId,
    });

    expect(
      moved(
        season({
          affectedGameIds: ["g1", "g3"],
          freeSlots: [slot("v1", 14), slot("v1", 15), slot("v1", 17)],
        }),
      ),
    ).toEqual({ g1: slot("v1", 14).slotId, g3: slot("v1", 17).slotId });
  });

  it("never puts a game on a team's blackout date", () => {
    expect(
      moved(
        season({
          freeSlots: [slot("v1", 14), slot("v1", 17)],
          blackouts: { b: [jan(14)] },
        }),
      ),
    ).toEqual({ g1: slot("v1", 17).slotId });
  });

  it("keeps late slots balanced: no team ends up 2 or more late games ahead of another", () => {
    // Late games: a 2, b 1, c 1, d 2.
    const late = season();
    late.games = late.games.map((game) =>
      ["g3", "g4", "g5"].includes(game.id) && game.slot
        ? { ...game, slot: slot(game.slot.venueId, Number(game.slot.date.slice(8)), "21:00") }
        : game,
    );

    // g1 (a-b) in a late slot would leave a on 3 and c on 1.
    expect(
      moved({ ...late, freeSlots: [slot("v1", 14, "21:00"), slot("v1", 17, "19:00")] }),
    ).toEqual({ g1: slot("v1", 17, "19:00").slotId });

    // g3 (a-c) was late; moved to an early slot it would leave c on 0 and d on 2.
    expect(
      moved({
        ...late,
        affectedGameIds: ["g3"],
        freeSlots: [slot("v1", 14, "19:00"), slot("v1", 17, "21:00")],
      }),
    ).toEqual({ g3: slot("v1", 17, "21:00").slotId });
  });

  it("returns the rules it could not meet, and the game it got stuck on", () => {
    expect(
      suggestReschedule(
        season({
          freeSlots: [slot("v3", 8), slot("v3", 12), slot("v1", 14)],
          blackouts: { b: [jan(14)] },
        }),
      ),
    ).toEqual({
      ok: false,
      error: {
        code: "NO_VALID_RESCHEDULE",
        unsatisfied: ["ONE_GAME_PER_DAY", "NO_CONSECUTIVE_DAYS", "NO_BLACKOUT_DATES"],
        unplaced: "g1",
        searchLimitReached: false,
      },
    });
  });

  it("says when there are fewer free slots than games to move", () => {
    expect(suggestReschedule(season({ affectedGameIds: ["g1", "g2"] }))).toEqual({
      ok: false,
      error: {
        code: "NO_VALID_RESCHEDULE",
        unsatisfied: ["ENOUGH_SLOTS"],
        unplaced: null,
        searchLimitReached: false,
      },
    });
  });

  it("never returns a partial suggestion: one game that can't move fails them all", () => {
    // g1 (a-b) fits on Jan 14; g2 (c-d) only on Jan 8, when c and d already play.
    const result = suggestReschedule(
      season({ affectedGameIds: ["g1", "g2"], freeSlots: [slot("v1", 14), slot("v3", 8)] }),
    );
    if (result.ok || result.error.code !== "NO_VALID_RESCHEDULE") {
      throw new Error("expected NO_VALID_RESCHEDULE");
    }
    expect(result.error.unsatisfied).toContain("ONE_GAME_PER_DAY");
    expect(result.error.unplaced).toBe("g2");
  });

  it("refuses to move more than MAX_AFFECTED_GAMES games at once, before any search", () => {
    const many = Array.from({ length: MAX_AFFECTED_GAMES + 1 }, (_, i) => `x${i}`);
    expect(suggestReschedule(season({ affectedGameIds: many }))).toEqual({
      ok: false,
      error: {
        code: "TOO_LARGE",
        limit: "AFFECTED_GAMES",
        max: MAX_AFFECTED_GAMES,
        actual: MAX_AFFECTED_GAMES + 1,
      },
    });
  });

  it("stops at maxSteps and says the search gave up", () => {
    const result = suggestReschedule(
      season({
        affectedGameIds: ["g1", "g2"],
        freeSlots: [slot("v1", 14), slot("v2", 14)],
        maxSteps: 1,
      }),
    );
    expect(result).toMatchObject({ ok: false, error: { searchLimitReached: true } });
  });

  it("is deterministic for the same seed, and the seed breaks ties between equal slots", () => {
    const venues = ["v3", "v4", "v5", "v6", "v7", "v8"];
    const input = (seed: number) =>
      season({ seed, freeSlots: venues.map((venue) => slot(venue, 14)) });

    expect(suggestReschedule(input(42))).toEqual(suggestReschedule(input(42)));
    const picks = new Set(Array.from({ length: 20 }, (_, seed) => moved(input(seed)).g1));
    expect(picks.size).toBeGreaterThan(1);
  });

  it("gives the same answer whatever order the games and slots come in", () => {
    const input = season({
      affectedGameIds: ["g2", "g1"],
      freeSlots: [slot("v2", 14), slot("v1", 14), slot("v1", 17), slot("v2", 17)],
    });
    const shuffledInput = {
      ...input,
      games: [...input.games].reverse(),
      affectedGameIds: ["g1", "g2"],
      freeSlots: [...input.freeSlots].reverse(),
    };
    expect(moved(shuffledInput)).toEqual(moved(input));
  });
});

describe("introducedProblems", () => {
  const withSlot = (input: RescheduleInput, gameId: string, to: SlotRef | null) => ({
    ...input,
    games: input.games.map((g) => (g.id === gameId ? { ...g, slot: to } : g)),
  });

  it("is empty when a move keeps every rule", () => {
    const before = season();
    expect(introducedProblems(before, withSlot(before, "g1", slot("v1", 14)))).toEqual([]);
  });

  it("names the rules a move breaks", () => {
    const before = season();
    expect(introducedProblems(before, withSlot(before, "g1", slot("v3", 8)))).toEqual([
      "ONE_GAME_PER_DAY",
    ]);
    expect(introducedProblems(before, withSlot(before, "g1", slot("v2", 11)))).toEqual([
      "ONE_GAME_PER_VENUE_SLOT",
      "ONE_GAME_PER_DAY",
    ]);
  });

  it("ignores games with no slot and problems that were there before", () => {
    const before = withSlot(season(), "g2", null);
    expect(introducedProblems(before, before)).toEqual([]);
    const broken = { ...season(), blackouts: { a: [jan(5)] } };
    expect(introducedProblems(broken, withSlot(broken, "g2", slot("v2", 14)))).toEqual([]);
  });
});
