import { describe, expect, it } from "vitest";
import {
  blackoutInputSchema,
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

  it("trims the name, sport, and time zone", () => {
    const parsed = leagueBasicsSchema.parse({
      ...basics,
      name: "  Spring  ",
      sport: " Soccer ",
      timeZone: " America/New_York ",
    });
    expect(parsed.name).toBe("Spring");
    expect(parsed.sport).toBe("Soccer");
    expect(parsed.timeZone).toBe("America/New_York");
  });

  it.each(["name", "sport"] as const)("rejects an empty %s", (field) => {
    expect(leagueBasicsSchema.safeParse({ ...basics, [field]: "   " }).success).toBe(false);
  });

  it("rejects impossible season dates", () => {
    expect(leagueBasicsSchema.safeParse({ ...basics, seasonEnd: "2027-02-30" }).success).toBe(
      false,
    );
  });

  it("rejects an unknown time zone with a readable message", () => {
    const result = leagueBasicsSchema.safeParse({ ...basics, timeZone: "Nowhere/Land" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe("must be a known time zone");
    }
  });
});

describe("createLeagueSchema", () => {
  it("requires one or more divisions and accepts multiple distinct divisions", () => {
    const empty = createLeagueSchema.safeParse({ ...basics, divisions: [] });
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe("a league needs at least one division");
    }
    expect(createLeagueSchema.safeParse({ ...basics, divisions: ["Open"] }).success).toBe(true);
    expect(
      createLeagueSchema.safeParse({ ...basics, divisions: ["Open", "Competitive"] }).success,
    ).toBe(true);
  });

  it("rejects two divisions with the same name", () => {
    const result = createLeagueSchema.safeParse({ ...basics, divisions: ["Open", " open "] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe("division names must be different");
    }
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

describe("blackoutInputSchema", () => {
  it("accepts a real YYYY-MM-DD date and rejects invalid dates", () => {
    expect(blackoutInputSchema.parse({ date: "2027-02-15" })).toEqual({ date: "2027-02-15" });
    expect(blackoutInputSchema.safeParse({ date: "2027-02-30" }).success).toBe(false);
    expect(blackoutInputSchema.safeParse({ date: "" }).success).toBe(false);
  });
});
