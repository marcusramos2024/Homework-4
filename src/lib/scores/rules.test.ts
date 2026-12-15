import { describe, expect, it } from "vitest";
import {
  checkNoOpenReport,
  checkPending,
  checkReportable,
  checkResolvable,
  checkResponder,
  checkScore,
  countedScore,
  MAX_SCORE,
  nextAction,
  reportingSide,
  type ReportStatus,
} from "./rules";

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

describe("checkScore", () => {
  it("accepts non-negative integers up to the cap", () => {
    expect(checkScore(0, 0)).toEqual({ ok: true, value: { homeScore: 0, awayScore: 0 } });
    expect(checkScore(MAX_SCORE, 42)).toEqual({
      ok: true,
      value: { homeScore: MAX_SCORE, awayScore: 42 },
    });
  });

  it.each([
    [-1, 0],
    [0, -3],
    [1.5, 2],
    [2, Number.NaN],
    [Number.POSITIVE_INFINITY, 1],
    [MAX_SCORE + 1, 0],
  ])("rejects %s to %s", (home, away) => {
    expect(checkScore(home, away)).toEqual({ ok: false, error: { code: "INVALID_SCORE" } });
  });
});

describe("checkResponder", () => {
  const report = { reportingTeamId: "home" };

  it("lets the opposing captain confirm or dispute", () => {
    expect(checkResponder(game, report, "away")).toEqual({ ok: true, value: undefined });
    expect(checkResponder(game, { reportingTeamId: "away" }, "home").ok).toBe(true);
  });

  it("does not let the reporting captain confirm their own report", () => {
    expect(checkResponder(game, report, "home")).toEqual({
      ok: false,
      error: { code: "OWN_REPORT" },
    });
  });

  it("rejects a team that is not in the game", () => {
    expect(checkResponder(game, report, "other")).toEqual({
      ok: false,
      error: { code: "NOT_IN_GAME" },
    });
  });
});

describe("checkPending", () => {
  it("allows a response to a pending report", () => {
    expect(checkPending("PENDING")).toEqual({ ok: true, value: undefined });
  });

  it.each(["CONFIRMED", "DISPUTED", "RESOLVED"] as const)(
    "rejects a response to a %s report",
    (status) => {
      expect(checkPending(status)).toEqual({ ok: false, error: { code: "NOT_PENDING", status } });
    },
  );
});

describe("checkResolvable", () => {
  it("lets the coordinator resolve a disputed report", () => {
    expect(checkResolvable("DISPUTED")).toEqual({ ok: true, value: undefined });
  });

  it("treats a resolved report as final", () => {
    expect(checkResolvable("RESOLVED")).toEqual({ ok: false, error: { code: "FINAL" } });
  });

  it.each(["PENDING", "CONFIRMED"] as const)("rejects resolving a %s report", (status) => {
    expect(checkResolvable(status)).toEqual({ ok: false, error: { code: "NOT_DISPUTED", status } });
  });
});

describe("countedScore", () => {
  const report = (status: ReportStatus, homeScore = 3, awayScore = 1) => ({
    status,
    homeScore,
    awayScore,
  });

  it("is null without a report", () => {
    expect(countedScore([])).toBeNull();
  });

  it.each(["PENDING", "DISPUTED"] as const)("ignores a %s report", (status) => {
    expect(countedScore([report(status)])).toBeNull();
  });

  it("counts a confirmed report", () => {
    expect(countedScore([report("CONFIRMED", 2, 5)])).toEqual({ homeScore: 2, awayScore: 5 });
  });

  it("counts a coordinator's resolution", () => {
    expect(countedScore([report("RESOLVED", 4, 4)])).toEqual({ homeScore: 4, awayScore: 4 });
  });

  it("prefers a resolution over any other report", () => {
    expect(countedScore([report("CONFIRMED", 1, 0), report("RESOLVED", 0, 1)])).toEqual({
      homeScore: 0,
      awayScore: 1,
    });
  });
});

describe("checkNoOpenReport", () => {
  it("allows the first report for a game", () => {
    expect(checkNoOpenReport([])).toEqual({ ok: true, value: undefined });
  });

  it("rejects a second report while one is pending", () => {
    expect(checkNoOpenReport(["PENDING"])).toEqual({
      ok: false,
      error: { code: "REPORT_EXISTS", status: "PENDING" },
    });
  });

  it("rejects a new report after a dispute: the coordinator decides", () => {
    expect(checkNoOpenReport(["DISPUTED"])).toEqual({
      ok: false,
      error: { code: "REPORT_EXISTS", status: "DISPUTED" },
    });
  });

  it.each(["CONFIRMED", "RESOLVED"] as const)("rejects a new report after %s", (status) => {
    expect(checkNoOpenReport([status])).toEqual({
      ok: false,
      error: { code: "REPORT_EXISTS", status },
    });
  });
});

describe("nextAction", () => {
  const startsAt = new Date("2027-01-04T00:00:00Z");
  const after = new Date("2027-01-04T02:00:00Z");
  const played = { ...game, published: true, status: "SCHEDULED" as const, startsAt };
  const pending = { reportingTeamId: "home", status: "PENDING" as const };

  it("offers a report to either captain once the game has started", () => {
    expect(nextAction({ game: played, report: null, captainOf: "home", now: after })).toBe(
      "REPORT",
    );
    expect(nextAction({ game: played, report: null, captainOf: "away", now: after })).toBe(
      "REPORT",
    );
  });

  it("offers nothing before the game starts", () => {
    expect(nextAction({ game: played, report: null, captainOf: "home", now: startsAt })).toBe(
      "REPORT",
    );
    expect(
      nextAction({
        game: played,
        report: null,
        captainOf: "home",
        now: new Date("2027-01-03T00:00:00Z"),
      }),
    ).toBe("NONE");
  });

  it("offers nothing to a player or a captain of another team", () => {
    expect(nextAction({ game: played, report: null, captainOf: null, now: after })).toBe("NONE");
    expect(nextAction({ game: played, report: null, captainOf: "other", now: after })).toBe("NONE");
  });

  it("asks the opposing captain to confirm or dispute, and the reporter to wait", () => {
    expect(nextAction({ game: played, report: pending, captainOf: "away", now: after })).toBe(
      "RESPOND",
    );
    expect(nextAction({ game: played, report: pending, captainOf: "home", now: after })).toBe(
      "NONE",
    );
  });

  it.each(["CONFIRMED", "DISPUTED", "RESOLVED"] as const)(
    "offers nothing once a report is %s",
    (status) => {
      const report = { ...pending, status };
      expect(nextAction({ game: played, report, captainOf: "away", now: after })).toBe("NONE");
      expect(nextAction({ game: played, report, captainOf: "home", now: after })).toBe("NONE");
    },
  );
});
