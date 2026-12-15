import { describe, expect, it } from "vitest";
import { checkReportable, reportingSide } from "./rules";

const game = { homeTeamId: "home", awayTeamId: "away" };

describe("reportingSide", () => {
  it("lets the home captain report", () => {
    expect(reportingSide(game, "home")).toEqual({ ok: true, value: "HOME" });
  });

  it("lets the away captain report", () => {
    expect(reportingSide(game, "away")).toEqual({ ok: true, value: "AWAY" });
  });

  it("rejects a team that is not in the game", () => {
    expect(reportingSide(game, "other")).toEqual({ ok: false, error: { code: "NOT_IN_GAME" } });
  });
});

describe("checkReportable", () => {
  const startsAt = new Date("2027-01-04T00:00:00Z");
  const scheduled = { published: true, status: "SCHEDULED" as const, startsAt };

  it("allows a report once the game has started", () => {
    expect(checkReportable(scheduled, startsAt)).toEqual({ ok: true, value: undefined });
    expect(checkReportable(scheduled, new Date("2027-01-05T00:00:00Z")).ok).toBe(true);
  });

  it("rejects a report before the game starts", () => {
    expect(checkReportable(scheduled, new Date("2027-01-03T23:59:59Z"))).toEqual({
      ok: false,
      error: { code: "NOT_REPORTABLE", reason: "NOT_STARTED" },
    });
  });

  it("rejects an unpublished game", () => {
    expect(checkReportable({ ...scheduled, published: false }, startsAt)).toEqual({
      ok: false,
      error: { code: "NOT_REPORTABLE", reason: "NOT_PUBLISHED" },
    });
  });

  it("rejects a cancelled game", () => {
    expect(checkReportable({ ...scheduled, status: "CANCELLED" }, startsAt)).toEqual({
      ok: false,
      error: { code: "NOT_REPORTABLE", reason: "CANCELLED" },
    });
  });

  it("rejects a game without a time slot", () => {
    expect(checkReportable({ ...scheduled, startsAt: null }, startsAt)).toEqual({
      ok: false,
      error: { code: "NOT_REPORTABLE", reason: "NO_SLOT" },
    });
  });
});
