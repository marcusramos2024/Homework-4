import { describe, expect, it } from "vitest";
import {
  createLeagueSchema,
  leagueBasicsSchema,
  nameInputSchema,
  splitLines,
  timeSlotInputSchema,
} from "./commands";

const basics = {
  name: "Spring Basketball",
  sport: "Basketball",
  seasonStart: "2027-01-18",
  seasonEnd: "2027-03-26",
  timeZone: "America/New_York",
};

describe("leagueBasicsSchema", () => {
  it("accepts a league with a name, sport, season start and end dates, and a time zone", () => {
    expect(leagueBasicsSchema.safeParse(basics).success).toBe(true);
  });

  it("trims the name and sport", () => {
    const parsed = leagueBasicsSchema.parse({ ...basics, name: "  Spring  ", sport: " Soccer " });
    expect(parsed.name).toBe("Spring");
    expect(parsed.sport).toBe("Soccer");
  });

  it.each(["name", "sport"] as const)("rejects an empty %s", (field) => {
    expect(leagueBasicsSchema.safeParse({ ...basics, [field]: "   " }).success).toBe(false);
  });

  it("rejects impossible season dates", () => {
    expect(leagueBasicsSchema.safeParse({ ...basics, seasonEnd: "2027-02-30" }).success).toBe(
      false,
    );
  });

  it("rejects an unknown time zone", () => {
    expect(leagueBasicsSchema.safeParse({ ...basics, timeZone: "Nowhere/Land" }).success).toBe(
      false,
    );
  });
});

describe("createLeagueSchema", () => {
  it("requires one or more divisions", () => {
    expect(createLeagueSchema.safeParse({ ...basics, divisions: [] }).success).toBe(false);
    expect(createLeagueSchema.safeParse({ ...basics, divisions: ["Open"] }).success).toBe(true);
  });

  it("rejects two divisions with the same name", () => {
    const result = createLeagueSchema.safeParse({ ...basics, divisions: ["Open", " open "] });
    expect(result.success).toBe(false);
  });
});

describe("nameInputSchema", () => {
  it("trims and requires a name of at most 100 characters", () => {
    expect(nameInputSchema.parse({ name: " Huskies " })).toEqual({ name: "Huskies" });
    expect(nameInputSchema.safeParse({ name: "" }).success).toBe(false);
    expect(nameInputSchema.safeParse({ name: "x".repeat(101) }).success).toBe(false);
  });
});

describe("timeSlotInputSchema", () => {
  it("accepts a time slot with a date, start time and duration, coercing form strings", () => {
    expect(
      timeSlotInputSchema.parse({ date: "2027-01-20", start: "19:00", durationMinutes: "60" }),
    ).toEqual({ date: "2027-01-20", start: "19:00", durationMinutes: 60 });
  });

  it("rejects malformed times and out-of-range durations", () => {
    const slot = { date: "2027-01-20", start: "19:00", durationMinutes: 60 };
    expect(timeSlotInputSchema.safeParse({ ...slot, start: "7pm" }).success).toBe(false);
    expect(timeSlotInputSchema.safeParse({ ...slot, durationMinutes: 5 }).success).toBe(false);
    expect(timeSlotInputSchema.safeParse({ ...slot, durationMinutes: "" }).success).toBe(false);
    expect(timeSlotInputSchema.safeParse({ ...slot, durationMinutes: 60.5 }).success).toBe(false);
  });
});

describe("splitLines", () => {
  it("returns trimmed, non-empty lines", () => {
    expect(splitLines(" Open \n\nCompetitive\r\n  ")).toEqual(["Open", "Competitive"]);
  });
});
