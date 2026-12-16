import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { err, ok, type Result } from "@/lib/result";
import {
  checkNoOpenReport,
  checkPending,
  checkReportable,
  checkResolvable,
  checkResponder,
  checkScore,
  nextAction,
  reportingSide,
  type NextAction,
  type NotPending,
  type NotReportable,
  type NotResolvable,
  type ReportExists,
  type ReportStatus,
  type Score,
  type Side,
} from "@/lib/scores/rules";
import type { Auth, AuthError } from "./authCore";

// US-5 score reporting. One captain reports, the opposing captain confirms or disputes, and
// a coordinator resolves disputes. Every mutation:
// 1. parses its input with Zod,
// 2. loads the game (or report) and takes the league ID from that row, never from the caller,
// 3. calls a require* helper for that league, and takes the caller's team from the membership,
// 4. writes in a transaction that re-checks the report status, so concurrent confirm and
//    dispute calls can't both win.
// The pure rules live in src/lib/scores/rules.ts.

const id = z.string().trim().min(1).max(64);

export const reportScoreInput = z.object({
  gameId: id,
  homeScore: z.number(),
  awayScore: z.number(),
});
export const respondInput = z.object({ reportId: id });
export const disputeScoreInput = z.object({
  reportId: id,
  note: z.string().trim().max(500).optional(),
});
export const resolveDisputeInput = z.object({
  reportId: id,
  homeScore: z.number(),
  awayScore: z.number(),
});

export type ScoreError =
  | AuthError
  | { code: "INVALID_INPUT" }
  | { code: "INVALID_SCORE" }
  | NotReportable
  | ReportExists
  | NotPending
  | NotResolvable;

type ServiceResult<T> = Promise<Result<T, ScoreError>>;

/** Audit line (A09) for every score change: IDs and time only, nothing personal. */
export type ScoreLogEntry =
  | {
      event: "score.reported" | "score.confirmed" | "score.disputed";
      leagueId: string;
      gameId: string;
      reportId: string;
      userId: string;
      at: string;
    }
  | {
      event: "score.resolved";
      leagueId: string;
      gameId: string;
      reportId: string;
      userId: string;
      at: string;
      /** The disputed claim, kept here because resolving overwrites the report's score. */
      reported: Score;
      final: Score;
    };

/** One game on a team's page, with its score state and what the caller can do. */
export type TeamGame = {
  gameId: string;
  /** Local date (YYYY-MM-DD) and start (HH:MM), or null if the game has no slot. */
  date: string | null;
  start: string | null;
  venue: string | null;
  status: "SCHEDULED" | "CANCELLED" | "COMPLETED";
  side: Side;
  homeTeam: { id: string; name: string };
  awayTeam: { id: string; name: string };
  report: {
    id: string;
    status: ReportStatus;
    homeScore: number;
    awayScore: number;
    reportingTeamName: string;
    note: string | null;
  } | null;
  /** The score that counts (from a CONFIRMED or RESOLVED report), or null. */
  finalScore: Score | null;
  action: NextAction;
};

export type TeamScores = {
  team: { id: string; name: string; leagueId: string };
  games: TeamGame[];
};

export type OpenDispute = {
  reportId: string;
  gameId: string;
  date: string | null;
  start: string | null;
  homeTeam: string;
  awayTeam: string;
  reportingTeam: string;
  reported: Score;
  disputingTeam: string;
  /** Display name of the disputing captain; never an email. */
  disputedBy: string | null;
  disputedAt: Date | null;
  note: string | null;
};

export type ScoreService = {
  reportScore(input: unknown): ServiceResult<{ reportId: string }>;
  confirmScore(input: unknown): ServiceResult<Score>;
  disputeScore(input: unknown): ServiceResult<{ reportId: string }>;
  resolveDispute(input: unknown): ServiceResult<Score>;
  /** A team's published games. Its captains, its players and the league's coordinators. */
  getTeamScores(teamId: unknown): ServiceResult<TeamScores>;
  /** Disputed reports waiting for a decision. The league's coordinators only. */
  listOpenDisputes(leagueId: unknown): ServiceResult<OpenDispute[]>;
};

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireUser" | "requireRole" | "requireCaptainOf">;
  now?: () => Date;
  log?: (entry: ScoreLogEntry) => void;
};

const FORBIDDEN = { code: "FORBIDDEN" } as const;
const INVALID_INPUT = { code: "INVALID_INPUT" } as const;

/** Sentinel thrown to roll a transaction back with a typed error. */
class Abort {
  constructor(readonly error: ScoreError) {}
}

/** YYYY-MM-DD of a Postgres DATE column (Prisma returns it as UTC midnight). */
const toDateString = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Holds the game row until the transaction ends, so reports, confirmations and resolutions
 * for one game run in turn. Always taken before touching the game's reports.
 */
async function lockGame(tx: Prisma.TransactionClient, gameId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Game" WHERE id = ${gameId} FOR UPDATE`;
}

const reportWithGame = {
  id: true,
  status: true,
  reportingTeamId: true,
  reportedById: true,
  homeScore: true,
  awayScore: true,
  game: { select: { id: true, leagueId: true, homeTeamId: true, awayTeamId: true } },
} as const;

export function createScoreService({
  db,
  auth,
  now = () => new Date(),
  log = (entry) => console.info(JSON.stringify(entry)),
}: Deps): ScoreService {
  /** A target row that doesn't exist is answered like one in someone else's league. */
  async function missingRow(): ServiceResult<never> {
    const user = await auth.requireUser();
    return user.ok ? err(FORBIDDEN) : user;
  }

  async function run<T>(write: () => Promise<T>): ServiceResult<T> {
    try {
      return ok(await write());
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }
  }

  async function reportScore(input: unknown): ServiceResult<{ reportId: string }> {
    const parsed = reportScoreInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const { gameId } = parsed.data;

    const game = await db.game.findUnique({
      where: { id: gameId },
      select: { id: true, leagueId: true, homeTeamId: true, awayTeamId: true },
    });
    if (!game) return missingRow();

    const caller = await auth.requireRole(game.leagueId, "CAPTAIN");
    if (!caller.ok) return caller;
    // The reporting team is the caller's own team, from their membership; never client input.
    const teamId = caller.value.membership.teamId;
    if (teamId === null || !reportingSide(game, teamId).ok) return err(FORBIDDEN);

    const score = checkScore(parsed.data.homeScore, parsed.data.awayScore);
    if (!score.ok) return score;
    const at = now();

    const result = await run(() =>
      db.$transaction(async (tx) => {
        await lockGame(tx, gameId);
        const current = await tx.game.findUniqueOrThrow({
          where: { id: gameId },
          select: {
            published: true,
            status: true,
            timeSlot: { select: { startsAt: true } },
            scoreReports: { select: { status: true } },
          },
        });
        const reportable = checkReportable(
          {
            published: current.published,
            status: current.status,
            startsAt: current.timeSlot?.startsAt ?? null,
          },
          at,
        );
        if (!reportable.ok) throw new Abort(reportable.error);
        const single = checkNoOpenReport(current.scoreReports.map((r) => r.status));
        if (!single.ok) throw new Abort(single.error);

        const report = await tx.scoreReport.create({
          data: {
            leagueId: game.leagueId,
            gameId,
            reportingTeamId: teamId,
            reportedById: caller.value.user.id,
            ...score.value,
          },
          select: { id: true },
        });
        return { reportId: report.id };
      }),
    );
    if (!result.ok) return result;
    log({
      event: "score.reported",
      leagueId: game.leagueId,
      gameId,
      reportId: result.value.reportId,
      userId: caller.value.user.id,
      at: at.toISOString(),
    });
    return result;
  }

  /**
   * Shared start of confirm and dispute: loads the report and checks that the caller
   * captains the other team in the game.
   */
  async function asResponder(reportId: string) {
    const report = await db.scoreReport.findUnique({
      where: { id: reportId },
      select: reportWithGame,
    });
    if (!report) return missingRow();

    const caller = await auth.requireRole(report.game.leagueId, "CAPTAIN");
    if (!caller.ok) return caller;
    const teamId = caller.value.membership.teamId;
    if (teamId === null || !checkResponder(report.game, report, teamId).ok) return err(FORBIDDEN);

    const pending = checkPending(report.status);
    if (!pending.ok) return pending;
    return ok({ report, userId: caller.value.user.id });
  }

  /**
   * Writes the score that counts, but only while the game is still published and not
   * cancelled: a game cancelled or unpublished after the report was filed must not come back
   * as COMPLETED. The caller holds the game lock. Aborting rolls the report change back too.
   */
  async function writeCountedScore(
    tx: Prisma.TransactionClient,
    gameId: string,
    score: Score,
  ): Promise<void> {
    const { count } = await tx.game.updateMany({
      where: { id: gameId, published: true, status: { not: "CANCELLED" } },
      data: { ...score, status: "COMPLETED" },
    });
    if (count === 1) return;
    const current = await tx.game.findUniqueOrThrow({
      where: { id: gameId },
      select: { published: true },
    });
    throw new Abort({
      code: "NOT_REPORTABLE",
      reason: current.published ? "CANCELLED" : "NOT_PUBLISHED",
    });
  }

  /**
   * Aborts unless the game is still published and not cancelled. The caller holds the game
   * lock, so the game can't be cancelled or unpublished before the transaction ends.
   */
  async function requireOpenGame(tx: Prisma.TransactionClient, gameId: string): Promise<void> {
    const game = await tx.game.findUniqueOrThrow({
      where: { id: gameId },
      select: { published: true, status: true },
    });
    if (!game.published) throw new Abort({ code: "NOT_REPORTABLE", reason: "NOT_PUBLISHED" });
    if (game.status === "CANCELLED") {
      throw new Abort({ code: "NOT_REPORTABLE", reason: "CANCELLED" });
    }
  }

  /** Moves a PENDING report on, or aborts with its current status if another call won. */
  async function updatePending(
    tx: Prisma.TransactionClient,
    reportId: string,
    data: Prisma.ScoreReportUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await tx.scoreReport.updateMany({
      where: { id: reportId, status: "PENDING" },
      data,
    });
    if (count === 1) return;
    const current = await tx.scoreReport.findUniqueOrThrow({
      where: { id: reportId },
      select: { status: true },
    });
    throw new Abort({ code: "NOT_PENDING", status: current.status });
  }

  async function confirmScore(input: unknown): ServiceResult<Score> {
    const parsed = respondInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const responder = await asResponder(parsed.data.reportId);
    if (!responder.ok) return responder;
    const { report, userId } = responder.value;
    // A captain moved to the other team (#37) is the opposing captain now, but can't confirm
    // the score they reported themselves. They can still dispute it.
    if (report.reportedById === userId) return err(FORBIDDEN);
    const score = { homeScore: report.homeScore, awayScore: report.awayScore };
    const at = now();

    const result = await run(() =>
      db.$transaction(async (tx) => {
        await lockGame(tx, report.game.id);
        await updatePending(tx, report.id, {
          status: "CONFIRMED",
          confirmedById: userId,
          confirmedAt: at,
        });
        // Only a confirmed or resolved report sets the score that counts.
        await writeCountedScore(tx, report.game.id, score);
        return score;
      }),
    );
    if (!result.ok) return result;
    log({
      event: "score.confirmed",
      leagueId: report.game.leagueId,
      gameId: report.game.id,
      reportId: report.id,
      userId,
      at: at.toISOString(),
    });
    return result;
  }

  async function disputeScore(input: unknown): ServiceResult<{ reportId: string }> {
    const parsed = disputeScoreInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const responder = await asResponder(parsed.data.reportId);
    if (!responder.ok) return responder;
    const { report, userId } = responder.value;
    const at = now();

    const result = await run(() =>
      db.$transaction(async (tx) => {
        // Same order as confirm: lock the game, then refuse a cancelled or unpublished one,
        // so a dispute can't land on a game the coordinator can no longer resolve.
        await lockGame(tx, report.game.id);
        await requireOpenGame(tx, report.game.id);
        await updatePending(tx, report.id, {
          status: "DISPUTED",
          disputedById: userId,
          disputedAt: at,
          note: parsed.data.note || null,
        });
      }),
    );
    if (!result.ok) return result;
    log({
      event: "score.disputed",
      leagueId: report.game.leagueId,
      gameId: report.game.id,
      reportId: report.id,
      userId,
      at: at.toISOString(),
    });
    return ok({ reportId: report.id });
  }

  async function resolveDispute(input: unknown): ServiceResult<Score> {
    const parsed = resolveDisputeInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);

    const report = await db.scoreReport.findUnique({
      where: { id: parsed.data.reportId },
      select: reportWithGame,
    });
    if (!report) return missingRow();

    const caller = await auth.requireRole(report.game.leagueId, "COORDINATOR");
    if (!caller.ok) return caller;

    const resolvable = checkResolvable(report.status);
    if (!resolvable.ok) return resolvable;
    const score = checkScore(parsed.data.homeScore, parsed.data.awayScore);
    if (!score.ok) return score;
    const at = now();
    const userId = caller.value.user.id;

    const result = await run(() =>
      db.$transaction(async (tx) => {
        await lockGame(tx, report.game.id);
        const { count } = await tx.scoreReport.updateMany({
          where: { id: report.id, status: "DISPUTED" },
          data: { status: "RESOLVED", resolvedById: userId, resolvedAt: at, ...score.value },
        });
        if (count !== 1) {
          const current = await tx.scoreReport.findUniqueOrThrow({
            where: { id: report.id },
            select: { status: true },
          });
          const again = checkResolvable(current.status);
          throw new Abort(again.ok ? { code: "FINAL" } : again.error);
        }
        await writeCountedScore(tx, report.game.id, score.value);
        return score.value;
      }),
    );
    if (!result.ok) return result;
    log({
      event: "score.resolved",
      leagueId: report.game.leagueId,
      gameId: report.game.id,
      reportId: report.id,
      userId,
      at: at.toISOString(),
      reported: { homeScore: report.homeScore, awayScore: report.awayScore },
      final: score.value,
    });
    return result;
  }

  /**
   * Who may see a team's scores, and which team (if any) they captain. Captains and players
   * of the team, and coordinators of its league. Everyone else gets FORBIDDEN.
   */
  async function teamAccess(team: {
    id: string;
    leagueId: string;
  }): Promise<Result<{ captainOf: string | null }, AuthError>> {
    const captain = await auth.requireCaptainOf(team.id);
    if (captain.ok) return ok({ captainOf: team.id });
    if (captain.error.code === "UNAUTHENTICATED") return captain;
    const player = await auth.requireRole(team.leagueId, "PLAYER");
    if (player.ok && player.value.membership.teamId === team.id) return ok({ captainOf: null });
    const coordinator = await auth.requireRole(team.leagueId, "COORDINATOR");
    if (coordinator.ok) return ok({ captainOf: null });
    return err(FORBIDDEN);
  }

  async function getTeamScores(input: unknown): ServiceResult<TeamScores> {
    const teamId = id.safeParse(input);
    if (!teamId.success) return err(INVALID_INPUT);

    const team = await db.team.findUnique({
      where: { id: teamId.data },
      select: { id: true, name: true, leagueId: true },
    });
    if (!team) return missingRow();
    const access = await teamAccess(team);
    if (!access.ok) return access;

    const rows = await db.game.findMany({
      where: { published: true, OR: [{ homeTeamId: team.id }, { awayTeamId: team.id }] },
      select: {
        id: true,
        status: true,
        published: true,
        homeScore: true,
        awayScore: true,
        homeTeam: { select: { id: true, name: true } },
        awayTeam: { select: { id: true, name: true } },
        timeSlot: {
          select: { date: true, start: true, startsAt: true, venue: { select: { name: true } } },
        },
        scoreReports: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            status: true,
            homeScore: true,
            awayScore: true,
            reportingTeamId: true,
            note: true,
            reportingTeam: { select: { name: true } },
          },
        },
      },
    });

    const at = now();
    const games = rows.map((game): TeamGame => {
      const [latest] = game.scoreReports;
      const report = latest ?? null;
      const rules = {
        homeTeamId: game.homeTeam.id,
        awayTeamId: game.awayTeam.id,
        published: game.published,
        status: game.status,
        startsAt: game.timeSlot?.startsAt ?? null,
      };
      return {
        gameId: game.id,
        date: game.timeSlot ? toDateString(game.timeSlot.date) : null,
        start: game.timeSlot?.start ?? null,
        venue: game.timeSlot?.venue.name ?? null,
        status: game.status,
        side: game.homeTeam.id === team.id ? "HOME" : "AWAY",
        homeTeam: game.homeTeam,
        awayTeam: game.awayTeam,
        report: report && {
          id: report.id,
          status: report.status,
          homeScore: report.homeScore,
          awayScore: report.awayScore,
          reportingTeamName: report.reportingTeam.name,
          note: report.note,
        },
        finalScore:
          game.homeScore !== null && game.awayScore !== null
            ? { homeScore: game.homeScore, awayScore: game.awayScore }
            : null,
        action: nextAction({ game: rules, report, captainOf: access.value.captainOf, now: at }),
      };
    });
    games.sort(
      (a, b) =>
        (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
        (a.start ?? "").localeCompare(b.start ?? ""),
    );
    return ok({ team, games });
  }

  async function listOpenDisputes(input: unknown): ServiceResult<OpenDispute[]> {
    const leagueId = id.safeParse(input);
    if (!leagueId.success) return err(INVALID_INPUT);
    const caller = await auth.requireRole(leagueId.data, "COORDINATOR");
    if (!caller.ok) return caller;

    const rows = await db.scoreReport.findMany({
      // A dispute on a cancelled or unpublished game can't be resolved, so it isn't listed.
      // The reschedule service refuses to cancel a game that has a score report, so this is
      // a guard rather than a normal path.
      where: {
        leagueId: leagueId.data,
        status: "DISPUTED",
        game: { published: true, status: { not: "CANCELLED" } },
      },
      orderBy: { disputedAt: "asc" },
      select: {
        id: true,
        homeScore: true,
        awayScore: true,
        reportingTeamId: true,
        disputedAt: true,
        note: true,
        reportingTeam: { select: { name: true } },
        disputedBy: { select: { displayName: true } },
        game: {
          select: {
            id: true,
            homeTeam: { select: { id: true, name: true } },
            awayTeam: { select: { name: true } },
            timeSlot: { select: { date: true, start: true } },
          },
        },
      },
    });

    return ok(
      rows.map((row) => ({
        reportId: row.id,
        gameId: row.game.id,
        date: row.game.timeSlot ? toDateString(row.game.timeSlot.date) : null,
        start: row.game.timeSlot?.start ?? null,
        homeTeam: row.game.homeTeam.name,
        awayTeam: row.game.awayTeam.name,
        reportingTeam: row.reportingTeam.name,
        reported: { homeScore: row.homeScore, awayScore: row.awayScore },
        disputingTeam:
          row.reportingTeamId === row.game.homeTeam.id
            ? row.game.awayTeam.name
            : row.game.homeTeam.name,
        disputedBy: row.disputedBy?.displayName ?? null,
        disputedAt: row.disputedAt,
        note: row.note,
      })),
    );
  }

  return {
    reportScore,
    confirmScore,
    disputeScore,
    resolveDispute,
    getTeamScores,
    listOpenDisputes,
  };
}
