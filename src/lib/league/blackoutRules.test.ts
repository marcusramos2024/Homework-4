import { describe, expect, it } from "vitest";
import { addBlackoutProblems, type BlackoutState } from "./blackoutRules";

const season = { start: "2027-01-18", end: "2027-03-26" };
const state = (overrides: Partial<BlackoutState> = {}): BlackoutState => ({
  season,
  maxBlackouts: 3,
  published: false,
  existing: [],
  ...overrides,
});

describe("addBlackoutProblems", () => {
  it("accepts a date inside the season", () => {
    expect(addBlackoutProblems(state(), "2027-02-10")).toEqual([]);
  });

  it("rejects a blackout date outside the season", () => {
    expect(addBlackoutProblems(state(), "2027-01-17")).toEqual([
      { code: "BLACKOUT_OUTSIDE_SEASON", date: "2027-01-17", season },
    ]);
    expect(addBlackoutProblems(state(), "2027-03-27")).toEqual([
      { code: "BLACKOUT_OUTSIDE_SEASON", date: "2027-03-27", season },
    ]);
  });

  it("accepts the first and last day of the season", () => {
    expect(addBlackoutProblems(state(), "2027-01-18")).toEqual([]);
    expect(addBlackoutProblems(state(), "2027-03-26")).toEqual([]);
  });
});
