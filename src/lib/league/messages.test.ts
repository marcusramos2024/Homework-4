import { describe, expect, it } from "vitest";
import { describeProblem } from "./messages";

describe("describeProblem", () => {
  it("names the field for invalid input", () => {
    expect(describeProblem({ code: "INVALID_INPUT", path: "seasonEnd", message: "bad" })).toBe(
      "Season end: bad",
    );
    expect(describeProblem({ code: "INVALID_INPUT", path: "", message: "bad" })).toBe("bad");
  });

  it("explains slots outside the season", () => {
    expect(describeProblem({ code: "SLOT_OUTSIDE_SEASON", venueId: "v", slotId: "s" })).toBe(
      "That slot is outside the season dates.",
    );
  });

  it("explains overlapping slots", () => {
    expect(describeProblem({ code: "SLOT_OVERLAP", venueId: "v", slotIds: ["a", "b"] })).toBe(
      "That slot overlaps another slot at this venue.",
    );
  });

  it("explains every other rule", () => {
    expect(
      describeProblem({
        code: "SEASON_END_BEFORE_START",
        seasonStart: "2027-03-01",
        seasonEnd: "2027-02-01",
      }),
    ).toBe("The season must end on or after the day it starts.");
    expect(describeProblem({ code: "SLOT_CROSSES_MIDNIGHT", venueId: "v", slotId: "s" })).toBe(
      "A slot has to end by midnight.",
    );
    expect(describeProblem({ code: "DUPLICATE_ID", kind: "team", id: "t" })).toBe(
      "Duplicate team.",
    );
  });

  it("explains a name that is already taken", () => {
    expect(describeProblem({ code: "DUPLICATE_NAME", kind: "division", name: "open" })).toBe(
      'There is already a division called "open".',
    );
  });
});
