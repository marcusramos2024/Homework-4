import { describe, expect, it } from "vitest";
import { isTimeZone, localToUtc } from "./zone";

const iso = (ms: number): string => new Date(ms).toISOString();

describe("isTimeZone", () => {
  it("accepts IANA zone names", () => {
    expect(isTimeZone("America/New_York")).toBe(true);
    expect(isTimeZone("Asia/Kolkata")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
  });

  it("rejects made-up zones and empty strings", () => {
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});

describe("localToUtc", () => {
  it("converts a winter evening in New York (UTC-5)", () => {
    expect(iso(localToUtc("2027-01-18", "19:00", "America/New_York"))).toBe(
      "2027-01-19T00:00:00.000Z",
    );
  });

  it("converts a summer evening in New York (UTC-4, daylight time)", () => {
    expect(iso(localToUtc("2027-07-01", "19:00", "America/New_York"))).toBe(
      "2027-07-01T23:00:00.000Z",
    );
  });

  it("handles half-hour offsets", () => {
    expect(iso(localToUtc("2027-01-18", "10:30", "Asia/Kolkata"))).toBe("2027-01-18T05:00:00.000Z");
  });

  it("leaves UTC times unchanged", () => {
    expect(iso(localToUtc("2027-03-01", "00:00", "UTC"))).toBe("2027-03-01T00:00:00.000Z");
  });

  it("is correct on the day daylight time starts, after the switch", () => {
    // 2027-03-14 02:00 New York jumps to 03:00 EDT (UTC-4).
    expect(iso(localToUtc("2027-03-14", "20:00", "America/New_York"))).toBe(
      "2027-03-15T00:00:00.000Z",
    );
  });
});
