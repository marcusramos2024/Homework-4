import { describe, expect, it } from "vitest";
import { seasonProblems, slotProblems } from "./slotRules";
import type { TimeSlot } from "./types";

const season = { start: "2027-01-18", end: "2027-03-26" };
const slot = (id: string, date: string, start: string, durationMinutes = 60): TimeSlot => ({
  id,
  date,
  start,
  durationMinutes,
});

describe("slotProblems", () => {
  const existing = [slot("a", "2027-01-20", "19:00"), slot("b", "2027-01-20", "20:00")];

  it("accepts a slot inside the season that overlaps nothing", () => {
    expect(slotProblems(season, "v1", existing, slot("new", "2027-01-20", "21:00"))).toEqual([]);
  });

  it("rejects time slots outside the season dates", () => {
    expect(slotProblems(season, "v1", [], slot("new", "2027-01-17", "19:00"))).toEqual([
      { code: "SLOT_OUTSIDE_SEASON", venueId: "v1", slotId: "new" },
    ]);
    expect(slotProblems(season, "v1", [], slot("new", "2027-03-27", "19:00"))).toEqual([
      { code: "SLOT_OUTSIDE_SEASON", venueId: "v1", slotId: "new" },
    ]);
  });

  it("accepts slots on the first and last day of the season", () => {
    expect(slotProblems(season, "v1", [], slot("new", "2027-01-18", "19:00"))).toEqual([]);
    expect(slotProblems(season, "v1", [], slot("new", "2027-03-26", "19:00"))).toEqual([]);
  });

  it("rejects two time slots at the same venue that overlap", () => {
    expect(slotProblems(season, "v1", existing, slot("new", "2027-01-20", "19:30"))).toEqual([
      { code: "SLOT_OVERLAP", venueId: "v1", slotIds: ["new", "a"] },
      { code: "SLOT_OVERLAP", venueId: "v1", slotIds: ["new", "b"] },
    ]);
  });

  it("rejects a long slot that covers an existing one", () => {
    expect(
      slotProblems(season, "v1", existing, slot("new", "2027-01-20", "18:00", 240)),
    ).toHaveLength(2);
  });

  it("allows slots that only touch", () => {
    expect(slotProblems(season, "v1", existing, slot("new", "2027-01-20", "18:00"))).toEqual([]);
  });

  it("ignores slots on other dates", () => {
    expect(slotProblems(season, "v1", existing, slot("new", "2027-01-21", "19:00"))).toEqual([]);
  });

  it("does not compare an edited slot with its own old version", () => {
    expect(slotProblems(season, "v1", existing, slot("a", "2027-01-20", "18:30"))).toEqual([]);
  });

  it("rejects a slot that runs past midnight", () => {
    expect(slotProblems(season, "v1", [], slot("new", "2027-01-20", "23:30"))).toEqual([
      { code: "SLOT_CROSSES_MIDNIGHT", venueId: "v1", slotId: "new" },
    ]);
  });
});

describe("seasonProblems", () => {
  const venues = [
    { id: "v1", slots: [slot("a", "2027-01-20", "19:00"), slot("b", "2027-03-20", "19:00")] },
  ];

  it("accepts a season that still contains every slot", () => {
    expect(seasonProblems(season, venues)).toEqual([]);
  });

  it("rejects a season that ends before it starts", () => {
    expect(seasonProblems({ start: "2027-03-01", end: "2027-02-01" }, [])).toEqual([
      { code: "SEASON_END_BEFORE_START", seasonStart: "2027-03-01", seasonEnd: "2027-02-01" },
    ]);
  });

  it("reports existing slots that would fall outside new season dates", () => {
    expect(seasonProblems({ start: "2027-01-18", end: "2027-03-01" }, venues)).toEqual([
      { code: "SLOT_OUTSIDE_SEASON", venueId: "v1", slotId: "b" },
    ]);
  });
});
