import { describe, expect, it } from "vitest";
import { checkScheduleSize, SCHEDULE_LIMITS } from "./limits";

describe("checkScheduleSize", () => {
  it("accepts a league at the limits", () => {
    expect(
      checkScheduleSize({
        teamsPerDivision: [SCHEDULE_LIMITS.teamsPerDivision, 10],
        slots: SCHEDULE_LIMITS.slots,
      }),
    ).toEqual({ ok: true, value: undefined });
  });

  it("rejects a division with too many teams", () => {
    expect(checkScheduleSize({ teamsPerDivision: [4, 65], slots: 100 })).toEqual({
      ok: false,
      error: { code: "TOO_LARGE", limit: "TEAMS_PER_DIVISION", max: 64, actual: 65 },
    });
  });

  it("rejects too many time slots", () => {
    expect(checkScheduleSize({ teamsPerDivision: [4], slots: 5001 })).toEqual({
      ok: false,
      error: { code: "TOO_LARGE", limit: "SLOTS", max: 5000, actual: 5001 },
    });
  });

  it("rejects too many games across divisions", () => {
    // 5 divisions of 64 teams: 5 * 2016 = 10,080 games.
    expect(checkScheduleSize({ teamsPerDivision: [64, 64, 64, 64, 64], slots: 100 })).toEqual({
      ok: false,
      error: { code: "TOO_LARGE", limit: "GAMES", max: 10000, actual: 10080 },
    });
  });
});
