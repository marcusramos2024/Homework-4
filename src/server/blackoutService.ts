import { z } from "zod";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import {
  addBlackoutProblems,
  removeBlackoutProblems,
  type BlackoutProblem,
} from "@/lib/league/blackoutRules";
import { blackoutInputSchema } from "@/lib/league/commands";
import type { DateString } from "@/lib/league/types";
import { err, ok, type Result } from "@/lib/result";
import type { Auth, AuthError } from "./authCore";
import { lockLeague } from "./leagueLock";

// US-2 blackout dates. Only the team's captain may read or change them:
// - The team ID is checked with requireCaptainOf against the caller's Membership rows. For a
//   removal it comes from the loaded blackout row, never from the client.
// - IDs and inputs are parsed with Zod before anything else, then the caller must be signed
//   in before any row is loaded.
// - The rules (season, limit, duplicates, published) are re-checked inside a transaction
//   after the league row lock, so two concurrent adds can't pass the limit together and
//   nothing changes once the schedule is published.

export type BlackoutServiceError =
  | AuthError
  | { code: "INVALID_INPUT"; message: string }
  | { code: "LEAGUE_PUBLISHED" }
  | { code: "INVALID"; problems: BlackoutProblem[] };

type ServiceResult<T> = Promise<Result<T, BlackoutServiceError>>;

export type TeamBlackouts = {
  team: { id: string; name: string };
  league: {
    id: string;
    name: string;
    sport: string;
    seasonStart: DateString;
    seasonEnd: DateString;
    maxBlackouts: number;
    published: boolean;
  };
  blackouts: { id: string; date: DateString }[];
  /** How many more blackouts the team may add (0 once published). */
  remaining: number;
};

export type CaptainTeam = { teamId: string; teamName: string; leagueId: string };

export type BlackoutService = {
  addBlackout(teamId: string, input: unknown): ServiceResult<{ id: string }>;
  removeBlackout(blackoutId: string): ServiceResult<{ id: string }>;
  /** The team page's read: the team, its league and its blackouts. Captain of the team only. */
  getTeamBlackouts(teamId: string): ServiceResult<TeamBlackouts>;
  /** Teams the caller captains, for links from the dashboard. */
  listMyCaptainTeams(): ServiceResult<CaptainTeam[]>;
};

/** Audit line (A09): user ID, team and time only; nothing personal. */
export type BlackoutLogEntry =
  | { event: "blackout.added" | "blackout.removed"; teamId: string; userId: string; at: string }
  /** teamId is missing when the target row doesn't exist; userId when signed out. */
  | { event: "blackout.denied"; teamId?: string; userId?: string; at: string };

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireUser" | "requireCaptainOf">;
  now?: () => Date;
  log?: (entry: BlackoutLogEntry) => void;
};

const toDbDate = (date: DateString): Date => new Date(`${date}T00:00:00.000Z`);
const fromDbDate = (date: Date): DateString => date.toISOString().slice(0, 10);

const idSchema = z.string().trim().min(1).max(64);

/** The first Zod issue as a typed INVALID_INPUT error. */
function invalidInput(error: z.ZodError): Result<never, BlackoutServiceError> {
  return err({ code: "INVALID_INPUT", message: error.issues[0]?.message ?? "invalid input" });
}

/** Sentinel thrown to roll a transaction back with a typed error. */
class Abort {
  constructor(readonly error: BlackoutServiceError) {}
}

function rejected(problems: BlackoutProblem[]): BlackoutServiceError {
  return problems.some((p) => p.code === "LEAGUE_PUBLISHED")
    ? { code: "LEAGUE_PUBLISHED" }
    : { code: "INVALID", problems };
}

export function createBlackoutService({
  db,
  auth,
  now = () => new Date(),
  log = (entry) => console.info(JSON.stringify(entry)),
}: Deps): BlackoutService {
  /**
   * Logs a refused attempt (A09) and returns the refusal. teamId is only logged once it comes
   * from a loaded row, and userId only once the caller is signed in.
   */
  function denied(
    error: AuthError,
    who: { userId?: string; teamId?: string } = {},
  ): Result<never, BlackoutServiceError> {
    log({ event: "blackout.denied", ...who, at: now().toISOString() });
    return err(error);
  }

  async function inTransaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): ServiceResult<T> {
    try {
      return ok(await db.$transaction(work));
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }
  }

  return {
    async addBlackout(rawTeamId, input) {
      const teamId = idSchema.safeParse(rawTeamId);
      if (!teamId.success) return invalidInput(teamId.error);
      const parsed = blackoutInputSchema.safeParse(input);
      if (!parsed.success) return invalidInput(parsed.error);
      const { date } = parsed.data;

      // Signed out: refuse before touching the team table.
      const user = await auth.requireUser();
      if (!user.ok) return denied(user.error);
      const userId = user.value.id;
      const team = await db.team.findUnique({
        where: { id: teamId.data },
        select: { id: true, leagueId: true },
      });
      // A missing team is answered like someone else's team.
      if (!team) return denied({ code: "FORBIDDEN" }, { userId });
      const caller = await auth.requireCaptainOf(team.id);
      if (!caller.ok) return denied(caller.error, { userId, teamId: team.id });

      const saved = await inTransaction(async (tx) => {
        const locked = await lockLeague(tx, team.leagueId);
        if (!locked) throw new Abort({ code: "FORBIDDEN" });
        const league = await tx.league.findUniqueOrThrow({
          where: { id: team.leagueId },
          select: { seasonStart: true, seasonEnd: true, maxBlackouts: true },
        });
        const existing = await tx.blackout.findMany({
          where: { teamId: team.id },
          select: { date: true },
        });
        const problems = addBlackoutProblems(
          {
            season: { start: fromDbDate(league.seasonStart), end: fromDbDate(league.seasonEnd) },
            maxBlackouts: league.maxBlackouts,
            published: locked.publishedAt !== null,
            existing: existing.map((b) => fromDbDate(b.date)),
          },
          date,
        );
        if (problems.length > 0) throw new Abort(rejected(problems));
        return tx.blackout.create({
          data: { teamId: team.id, date: toDbDate(date) },
          select: { id: true },
        });
      }).catch((e: unknown) => {
        // The unique (teamId, date) constraint is a backstop for the duplicate check above.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          return err<BlackoutServiceError>({
            code: "INVALID",
            problems: [{ code: "BLACKOUT_DUPLICATE", date }],
          });
        }
        throw e;
      });
      if (saved.ok) {
        log({ event: "blackout.added", teamId: team.id, userId, at: now().toISOString() });
      }
      return saved;
    },

    async removeBlackout(rawBlackoutId) {
      const blackoutId = idSchema.safeParse(rawBlackoutId);
      if (!blackoutId.success) return invalidInput(blackoutId.error);

      const user = await auth.requireUser();
      if (!user.ok) return denied(user.error);
      const userId = user.value.id;
      const blackout = await db.blackout.findUnique({
        where: { id: blackoutId.data },
        select: { id: true, teamId: true, team: { select: { leagueId: true } } },
      });
      // A missing blackout is answered like someone else's.
      if (!blackout) return denied({ code: "FORBIDDEN" }, { userId });
      // The team comes from the loaded row, not from the client.
      const caller = await auth.requireCaptainOf(blackout.teamId);
      if (!caller.ok) return denied(caller.error, { userId, teamId: blackout.teamId });

      const removed = await inTransaction(async (tx) => {
        const locked = await lockLeague(tx, blackout.team.leagueId);
        if (!locked) throw new Abort({ code: "FORBIDDEN" });
        const problems = removeBlackoutProblems({ published: locked.publishedAt !== null });
        if (problems.length > 0) throw new Abort(rejected(problems));
        // Already gone (a double submit) is fine: the outcome is the same.
        await tx.blackout.deleteMany({ where: { id: blackout.id, teamId: blackout.teamId } });
        return { id: blackout.id };
      });
      if (removed.ok) {
        log({
          event: "blackout.removed",
          teamId: blackout.teamId,
          userId,
          at: now().toISOString(),
        });
      }
      return removed;
    },

    async getTeamBlackouts(rawTeamId) {
      const parsedId = idSchema.safeParse(rawTeamId);
      if (!parsedId.success) return invalidInput(parsedId.error);
      const teamId = parsedId.data;
      // requireCaptainOf only matches the caller's own captain memberships, so an unknown
      // team ID is refused the same way as someone else's team.
      const caller = await auth.requireCaptainOf(teamId);
      if (!caller.ok) return caller;
      const team = await db.team.findUnique({
        where: { id: teamId },
        select: {
          id: true,
          name: true,
          league: {
            select: {
              id: true,
              name: true,
              sport: true,
              seasonStart: true,
              seasonEnd: true,
              maxBlackouts: true,
              publishedAt: true,
            },
          },
          blackouts: { select: { id: true, date: true }, orderBy: { date: "asc" } },
        },
      });
      // Deleted between the check and the read: answer like any other refusal.
      if (!team) return err({ code: "FORBIDDEN" });
      const { publishedAt, seasonStart, seasonEnd, ...league } = team.league;
      const published = publishedAt !== null;
      return ok({
        team: { id: team.id, name: team.name },
        league: {
          ...league,
          seasonStart: fromDbDate(seasonStart),
          seasonEnd: fromDbDate(seasonEnd),
          published,
        },
        blackouts: team.blackouts.map((b) => ({ id: b.id, date: fromDbDate(b.date) })),
        remaining: published ? 0 : Math.max(0, league.maxBlackouts - team.blackouts.length),
      });
    },

    async listMyCaptainTeams() {
      const user = await auth.requireUser();
      if (!user.ok) return user;
      const memberships = await db.membership.findMany({
        where: { userId: user.value.id, role: "CAPTAIN", teamId: { not: null } },
        select: { leagueId: true, team: { select: { id: true, name: true } } },
        orderBy: { createdAt: "asc" },
      });
      return ok(
        memberships.flatMap(({ leagueId, team }) =>
          team ? [{ teamId: team.id, teamName: team.name, leagueId }] : [],
        ),
      );
    },
  };
}
