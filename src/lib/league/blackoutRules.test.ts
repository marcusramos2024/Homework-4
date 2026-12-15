import { describe, expect, it } from "vitest";
import { addBlackoutProblems, removeBlackoutProblems, type BlackoutState } from "./blackoutRules";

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

describe("addBlackoutProblems: limit per team", () => {
  const two = ["2027-02-01", "2027-02-02"];
  const three = [...two, "2027-02-03"];

  it("accepts blackouts up to the league's maximum", () => {
    expect(addBlackoutProblems(state({ existing: two }), "2027-02-04")).toEqual([]);
  });

  it("rejects blackout N+1 once the team has the maximum", () => {
    expect(addBlackoutProblems(state({ existing: three }), "2027-02-04")).toEqual([
      { code: "BLACKOUT_LIMIT", max: 3 },
    ]);
  });

  it("uses the league's configured maximum", () => {
    expect(
      addBlackoutProblems(state({ maxBlackouts: 1, existing: ["2027-02-01"] }), "2027-02-04"),
    ).toEqual([{ code: "BLACKOUT_LIMIT", max: 1 }]);
    expect(addBlackoutProblems(state({ maxBlackouts: 5, existing: three }), "2027-02-04")).toEqual(
      [],
    );
  });

  it("rejects every blackout when the maximum is 0", () => {
    expect(addBlackoutProblems(state({ maxBlackouts: 0 }), "2027-02-04")).toEqual([
      { code: "BLACKOUT_LIMIT", max: 0 },
    ]);
  });
});

describe("addBlackoutProblems: duplicates", () => {
  it("rejects a date the team already has", () => {
    expect(addBlackoutProblems(state({ existing: ["2027-02-01"] }), "2027-02-01")).toEqual([
      { code: "BLACKOUT_DUPLICATE", date: "2027-02-01" },
    ]);
  });

  it("reports only the duplicate when the team is also at the limit", () => {
    const full = ["2027-02-01", "2027-02-02", "2027-02-03"];
    expect(addBlackoutProblems(state({ existing: full }), "2027-02-02")).toEqual([
      { code: "BLACKOUT_DUPLICATE", date: "2027-02-02" },
    ]);
  });
});

describe("blackouts are locked once the schedule is published", () => {
  it("rejects adding a blackout after publish, and reports only that", () => {
    const full = ["2027-02-01", "2027-02-02", "2027-02-03"];
    expect(addBlackoutProblems(state({ published: true }), "2027-02-10")).toEqual([
      { code: "LEAGUE_PUBLISHED" },
    ]);
    expect(addBlackoutProblems(state({ published: true, existing: full }), "2027-01-01")).toEqual([
      { code: "LEAGUE_PUBLISHED" },
    ]);
  });

  it("rejects removing a blackout after publish", () => {
    expect(removeBlackoutProblems({ published: true })).toEqual([{ code: "LEAGUE_PUBLISHED" }]);
  });

  it("allows removing a blackout before publish", () => {
    expect(removeBlackoutProblems({ published: false })).toEqual([]);
  });
});
