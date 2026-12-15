import { err, ok, type Result } from "@/lib/result";

// Pure score reporting rules (US-5). No I/O and no clock: the caller passes "now".

export type Side = "HOME" | "AWAY";
export type TeamsOfGame = { homeTeamId: string; awayTeamId: string };

/** Which side of the game `teamId` is on. Only the home or away team can report its score. */
export function reportingSide(
  game: TeamsOfGame,
  teamId: string,
): Result<Side, { code: "NOT_IN_GAME" }> {
  if (teamId === game.homeTeamId) return ok("HOME");
  if (teamId === game.awayTeamId) return ok("AWAY");
  return err({ code: "NOT_IN_GAME" });
}

export type GameStatus = "SCHEDULED" | "CANCELLED" | "COMPLETED";
export type GameTiming = { published: boolean; status: GameStatus; startsAt: Date | null };
export type NotReportable = {
  code: "NOT_REPORTABLE";
  reason: "NOT_PUBLISHED" | "CANCELLED" | "NO_SLOT" | "NOT_STARTED";
};

/** A score can be reported only for a published, slotted, not cancelled game that has started. */
export function checkReportable(game: GameTiming, now: Date): Result<void, NotReportable> {
  const no = (reason: NotReportable["reason"]) => err({ code: "NOT_REPORTABLE" as const, reason });
  if (!game.published) return no("NOT_PUBLISHED");
  if (game.status === "CANCELLED") return no("CANCELLED");
  if (game.startsAt === null) return no("NO_SLOT");
  if (now.getTime() < game.startsAt.getTime()) return no("NOT_STARTED");
  return ok(undefined);
}

/** Highest score one team can report. Far above any intramural game, low enough to catch typos. */
export const MAX_SCORE = 999;

export type Score = { homeScore: number; awayScore: number };

/** Both scores must be whole numbers from 0 to MAX_SCORE. */
export function checkScore(
  homeScore: number,
  awayScore: number,
): Result<Score, { code: "INVALID_SCORE" }> {
  const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= MAX_SCORE;
  if (!valid(homeScore) || !valid(awayScore)) return err({ code: "INVALID_SCORE" });
  return ok({ homeScore, awayScore });
}

export type ReportStatus = "PENDING" | "CONFIRMED" | "DISPUTED" | "RESOLVED";

/** Only the opposing captain confirms or disputes; never the team that reported. */
export function checkResponder(
  game: TeamsOfGame,
  report: { reportingTeamId: string },
  teamId: string,
): Result<void, { code: "NOT_IN_GAME" } | { code: "OWN_REPORT" }> {
  const side = reportingSide(game, teamId);
  if (!side.ok) return side;
  if (teamId === report.reportingTeamId) return err({ code: "OWN_REPORT" });
  return ok(undefined);
}

export type NotPending = { code: "NOT_PENDING"; status: ReportStatus };

/** Only a PENDING report can be confirmed or disputed, and only once. */
export function checkPending(status: ReportStatus): Result<void, NotPending> {
  return status === "PENDING" ? ok(undefined) : err({ code: "NOT_PENDING", status });
}

export type NotResolvable = { code: "FINAL" } | { code: "NOT_DISPUTED"; status: ReportStatus };

/**
 * A coordinator resolves only a DISPUTED report. RESOLVED is final: the coordinator's
 * decision can't be changed afterwards, not even by another resolution.
 */
export function checkResolvable(status: ReportStatus): Result<void, NotResolvable> {
  if (status === "DISPUTED") return ok(undefined);
  if (status === "RESOLVED") return err({ code: "FINAL" });
  return err({ code: "NOT_DISPUTED", status });
}

/**
 * The score that counts toward standings, or null if there isn't one yet. Only CONFIRMED and
 * RESOLVED reports count; a coordinator's resolution wins over anything else.
 */
export function countedScore(reports: readonly ({ status: ReportStatus } & Score)[]): Score | null {
  const counted =
    reports.find((r) => r.status === "RESOLVED") ?? reports.find((r) => r.status === "CONFIRMED");
  return counted ? { homeScore: counted.homeScore, awayScore: counted.awayScore } : null;
}

export type ReportExists = { code: "REPORT_EXISTS"; status: ReportStatus };

/**
 * One report per game. A captain can't report again while a report is pending, after a
 * dispute (the coordinator decides; a second report would let a captain route around the
 * dispute), or once a score is confirmed or resolved (both final).
 */
export function checkNoOpenReport(existing: readonly ReportStatus[]): Result<void, ReportExists> {
  const [status] = existing;
  return status === undefined ? ok(undefined) : err({ code: "REPORT_EXISTS", status });
}

export type NextAction = "REPORT" | "RESPOND" | "NONE";

/**
 * What a caller can do with one game's score, for the UI. `captainOf` is the team the caller
 * captains (from their membership), or null for anyone else. The services enforce the same
 * rules again on every write.
 */
export function nextAction({
  game,
  report,
  captainOf,
  now,
}: {
  game: TeamsOfGame & GameTiming;
  report: { reportingTeamId: string; status: ReportStatus } | null;
  captainOf: string | null;
  now: Date;
}): NextAction {
  if (captainOf === null || !reportingSide(game, captainOf).ok) return "NONE";
  if (report === null) return checkReportable(game, now).ok ? "REPORT" : "NONE";
  const canRespond = checkPending(report.status).ok && checkResponder(game, report, captainOf).ok;
  return canRespond ? "RESPOND" : "NONE";
}
