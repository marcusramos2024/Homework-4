import { describe, expect, it } from "vitest";
import { seedFromString } from "./random";

describe("seedFromString", () => {
  it("gives the same 32-bit seed for the same string", () => {
    expect(seedFromString("league-1")).toBe(seedFromString("league-1"));
    expect(Number.isInteger(seedFromString("league-1"))).toBe(true);
    expect(seedFromString("league-1")).toBeGreaterThanOrEqual(0);
    expect(seedFromString("league-1")).toBeLessThan(2 ** 32);
  });

  it("gives different seeds for different strings", () => {
    expect(seedFromString("league-1")).not.toBe(seedFromString("league-2"));
  });
});
