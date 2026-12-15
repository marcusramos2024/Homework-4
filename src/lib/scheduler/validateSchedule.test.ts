import { describe, expect, it } from "vitest";
import { assignSlots } from "./assignSlots";
import { generateRoundRobin } from "./roundRobin";
import { validateSchedule, type ScheduleToCheck } from "./validateSchedule";

const teams = ["a", "b", "c", "d"];

/** A valid 4-team season from the generator, in the validator's shape. */
function validSeason(): ScheduleToCheck {
  const rounds = generateRoundRobin(teams, 1);
  if (!rounds.ok) throw new Error("bad rounds");
  const days = [4, 6, 8, 10, 12, 14].map((d) => `2027-01-${String(d).padStart(2, "0")}`);
  const result = assignSlots({
    divisions: [{ id: "d1", rounds: rounds.value }],
    venues: [
      {
        id: "v1",
        slots: days.flatMap((date) =>
          ["19:00", "21:00"].map((start) => ({ id: `${date}-${start}`, date, start })),
        ),
      },
    ],
    seed: 1,
  });
  if (!result.ok) throw new Error("expected a schedule");
  return {
    divisions: [{ id: "d1", teamIds: teams }],
    games: result.value.games.map((g) => ({
      divisionId: g.divisionId,
      homeTeamId: g.homeTeamId,
      awayTeamId: g.awayTeamId,
      slot: { venueId: g.venueId, slotId: g.slotId, date: g.date, start: g.start },
    })),
    blackouts: {},
  };
}

describe("validateSchedule", () => {
  it("accepts a schedule the generator produced for the same league", () => {
    expect(validateSchedule(validSeason())).toEqual([]);
  });

  it("flags a team added after generation, whose games are missing", () => {
    const season = validSeason();
    season.divisions[0].teamIds = [...teams, "e"];
    expect(validateSchedule(season)).toContain("EVERY_PAIR_ONCE");
  });

  it("flags a game whose team left the division", () => {
    const season = validSeason();
    season.divisions[0].teamIds = ["a", "b", "c"];
    expect(validateSchedule(season)).toContain("EVERY_PAIR_ONCE");
  });

  it("flags a game that lost its slot", () => {
    const season = validSeason();
    season.games[0].slot = null;
    expect(validateSchedule(season)).toContain("ONE_GAME_PER_VENUE_SLOT");
  });

  it("flags a blackout added on a game's date", () => {
    const season = validSeason();
    const game = season.games[0];
    season.blackouts = { [game.homeTeamId]: [game.slot?.date ?? ""] };
    expect(validateSchedule(season)).toEqual(["NO_BLACKOUT_DATES"]);
  });

  it("flags a slot moved onto the day after another game of the same team", () => {
    const season = validSeason();
    const [first] = season.games;
    const next = season.games.find(
      (g) =>
        g !== first &&
        [g.homeTeamId, g.awayTeamId].some((t) => t === first.homeTeamId || t === first.awayTeamId),
    );
    if (!next?.slot || !first.slot) throw new Error("bad fixture");
    next.slot = { ...next.slot, date: "2027-01-05" };
    first.slot = { ...first.slot, date: "2027-01-04" };
    expect(validateSchedule(season)).toContain("NO_CONSECUTIVE_DAYS");
  });

  it("flags late slots that are no longer balanced", () => {
    const season = validSeason();
    for (const game of season.games) {
      if (game.slot && [game.homeTeamId, game.awayTeamId].includes("a")) {
        game.slot = { ...game.slot, start: "22:00" };
      } else if (game.slot) {
        game.slot = { ...game.slot, start: "18:00" };
      }
    }
    expect(validateSchedule(season)).toContain("LATE_SLOT_BALANCE");
  });
});
