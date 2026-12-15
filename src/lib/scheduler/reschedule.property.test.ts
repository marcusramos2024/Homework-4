import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addDays } from "../league/time";
import { assignSlots } from "./assignSlots";
import { suggestReschedule, type RescheduleInput, type SlotRef } from "./reschedule";
import { generateRoundRobin } from "./roundRobin";
import { validateSchedule } from "./validateSchedule";

const SEASON_START = "2027-01-04";
const STARTS = ["19:00", "21:00"];

type Case = { input: RescheduleInput; closedSlots: SlotRef[] };

/**
 * A valid generated season (slots at 19:00 and 21:00 on each of 61 days, two venues,
 * a few blackouts), then either one cancelled game or one venue closed for a day.
 */
const anyCase = fc
  .record({
    teamCounts: fc.array(fc.integer({ min: 2, max: 6 }), { minLength: 1, maxLength: 2 }),
    blackoutDays: fc.array(fc.array(fc.integer({ min: 0, max: 60 }), { maxLength: 2 }), {
      minLength: 1,
      maxLength: 4,
    }),
    seed: fc.integer({ min: 0, max: 2 ** 31 }),
    rescheduleSeed: fc.integer({ min: 0, max: 2 ** 31 }),
    closeVenue: fc.boolean(),
    pick: fc.nat(),
  })
  .map(({ teamCounts, blackoutDays, seed, rescheduleSeed, closeVenue, pick }): Case | null => {
    const divisions = teamCounts.map((count, d) => ({
      id: `d${d}`,
      teamIds: Array.from({ length: count }, (_, t) => `d${d}t${t}`),
    }));
    const blackouts: Record<string, string[]> = {};
    divisions
      .flatMap((d) => d.teamIds)
      .forEach((team, i) => {
        const days = blackoutDays[i % blackoutDays.length] ?? [];
        blackouts[team] = days.map((day) => addDays(SEASON_START, day));
      });
    const slots: SlotRef[] = ["v0", "v1"].flatMap((venueId) =>
      Array.from({ length: 61 }, (_, i) => addDays(SEASON_START, i)).flatMap((date) =>
        STARTS.map((start) => ({ venueId, slotId: `${venueId}-${date}-${start}`, date, start })),
      ),
    );

    const season = assignSlots({
      divisions: divisions.map((d) => {
        const rounds = generateRoundRobin(d.teamIds, seed);
        if (!rounds.ok) throw new Error("bad division");
        return { id: d.id, rounds: rounds.value };
      }),
      venues: ["v0", "v1"].map((id) => ({
        id,
        slots: slots
          .filter((s) => s.venueId === id)
          .map((s) => ({ id: s.slotId, date: s.date, start: s.start })),
      })),
      blackouts,
      seed,
      maxSteps: 5_000,
    });
    if (!season.ok) return null;

    const games = season.value.games.map((g, i) => ({
      id: `g${i}`,
      divisionId: g.divisionId,
      homeTeamId: g.homeTeamId,
      awayTeamId: g.awayTeamId,
      slot: { venueId: g.venueId, slotId: g.slotId, date: g.date, start: g.start },
    }));
    const target = games[pick % games.length];
    const closedSlots = closeVenue
      ? slots.filter((s) => s.venueId === target.slot.venueId && s.date === target.slot.date)
      : [];
    const affected = closeVenue
      ? games.filter((g) => closedSlots.some((s) => s.slotId === g.slot.slotId))
      : [target];
    const held = new Set(games.map((g) => g.slot.slotId));
    const closed = new Set(closedSlots.map((s) => s.slotId));
    return {
      closedSlots,
      input: {
        divisions,
        games,
        affectedGameIds: affected.map((g) => g.id),
        freeSlots: slots.filter((s) => !held.has(s.slotId) && !closed.has(s.slotId)),
        blackouts,
        seed: rescheduleSeed,
        maxSteps: 5_000,
      },
    };
  })
  .filter((c): c is Case => c !== null);

describe("suggestReschedule properties", () => {
  it("moves only the cancelled games: every other game keeps its slot", () => {
    fc.assert(
      fc.property(anyCase, ({ input }) => {
        const result = suggestReschedule(input);
        if (!result.ok) return;
        expect(result.value.map((m) => m.gameId).sort()).toEqual([...input.affectedGameIds].sort());
        const moved = new Map(result.value.map((m) => [m.gameId, m.to]));
        const after = input.games.map((g) => ({ ...g, slot: moved.get(g.id) ?? g.slot }));
        for (const [i, game] of after.entries()) {
          if (!moved.has(game.id)) expect(game.slot).toEqual(input.games[i].slot);
        }
      }),
      { numRuns: 150 },
    );
  });

  it("suggests only free, open slots, and the whole schedule keeps every US-3 rule", () => {
    let suggested = 0;
    fc.assert(
      fc.property(anyCase, ({ input, closedSlots }) => {
        const result = suggestReschedule(input);
        if (!result.ok) {
          if (result.error.code !== "NO_VALID_RESCHEDULE") throw new Error(result.error.code);
          expect(result.error.unsatisfied.length > 0 || result.error.searchLimitReached).toBe(true);
          return;
        }
        suggested++;
        const free = new Set(input.freeSlots.map((s) => s.slotId));
        const closed = new Set(closedSlots.map((s) => s.slotId));
        for (const move of result.value) {
          expect(free.has(move.to.slotId)).toBe(true);
          expect(closed.has(move.to.slotId)).toBe(false);
        }
        const moved = new Map(result.value.map((m) => [m.gameId, m.to]));
        const after = input.games.map((g) => ({ ...g, slot: moved.get(g.id) ?? g.slot }));
        expect(validateSchedule({ ...input, games: after })).toEqual([]);
      }),
      { numRuns: 150 },
    );
    // The generated leagues have room to spare, so most cases must get a suggestion.
    expect(suggested).toBeGreaterThan(75);
  });

  it("is deterministic: the same input and seed give the same answer", () => {
    fc.assert(
      fc.property(anyCase, ({ input }) => {
        expect(suggestReschedule(input)).toEqual(suggestReschedule(structuredClone(input)));
      }),
      { numRuns: 50 },
    );
  });
});
