import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { err, ok, type Result } from "@/lib/result";
import { assignSlots, type AssignError, type DivisionRounds } from "@/lib/scheduler/assignSlots";
import { checkScheduleSize, type SizeError } from "@/lib/scheduler/limits";
import { seedFromString } from "@/lib/scheduler/random";
import { generateRoundRobin } from "@/lib/scheduler/roundRobin";
import type { Auth, AuthError } from "./authCore";

export const generateScheduleInput = z.object({
  leagueId: z.string().trim().min(1).max(64),
  /** Optional explicit seed for scripts and tests; defaults to one derived from the league ID. */
  seed: z
    .number()
    .int()
    .min(0)
    .max(2 ** 32 - 1)
    .optional(),
});

export const publishScheduleInput = z.object({
  leagueId: z.string().trim().min(1).max(64),
});

export type ScheduleError =
  | AuthError
  | { code: "INVALID_INPUT"; message: string }
  | { code: "ALREADY_PUBLISHED" }
  | { code: "NOT_ENOUGH_TEAMS" }
  | { code: "NOTHING_TO_PUBLISH" }
  /** Teams, slots or blackouts changed while the schedule was being generated. */
  | { code: "STALE_INPUT" }
  /** A blackout added after generation clashes with a game; regenerate before publishing. */
  | { code: "STALE_SCHEDULE" }
  | SizeError
  | AssignError;

export type GenerateResult = { games: number; byes: number; seed: number };
export type PublishResult = { games: number; publishedAt: Date };

/** Audit line (A09): user ID, league and time only; nothing personal. */
export type ScheduleLogEntry =
  | {
      event: "schedule.generated" | "schedule.published";
      leagueId: string;
      userId: string;
      at: string;
    }
  | { event: "schedule.denied"; leagueId: string; userId?: string; at: string };

export type ScheduleService = {
  generateSchedule(input: unknown): Promise<Result<GenerateResult, ScheduleError>>;
  publishSchedule(input: unknown): Promise<Result<PublishResult, ScheduleError>>;
};

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireRole" | "requireUser">;
  now?: () => Date;
  log?: (entry: ScheduleLogEntry) => void;
  /** Test seam: runs after the search and before the write transaction. */
  afterSearch?: () => Promise<void>;
};

/** The write transactions only lock, re-check and write; the search runs outside them. */
const TRANSACTION_OPTIONS = { timeout: 10_000, maxWait: 5_000 };

/** YYYY-MM-DD of a Postgres DATE column (Prisma returns it as UTC midnight). */
function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Locks the league row until the transaction ends, so generating, publishing and slot edits
 * (#9) for one league run one at a time. Tagged template: Prisma parameterizes leagueId.
 * TODO: merge with #9's lockLeague once both are on main.
 */
async function lockLeague(
  tx: Prisma.TransactionClient,
  leagueId: string,
): Promise<{ publishedAt: Date | null } | null> {
  const rows = await tx.$queryRaw<{ publishedAt: Date | null }[]>`
    SELECT "publishedAt" FROM "League" WHERE id = ${leagueId} FOR UPDATE`;
  return rows[0] ?? null;
}

/** Everything the generator reads, in a stable order so it can be fingerprinted. */
async function loadInputs(client: Prisma.TransactionClient, leagueId: string) {
  return client.league.findUnique({
    where: { id: leagueId },
    select: {
      publishedAt: true,
      divisions: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          teams: {
            orderBy: { id: "asc" },
            select: {
              id: true,
              blackouts: { orderBy: { date: "asc" }, select: { date: true } },
            },
          },
        },
      },
      venues: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          slots: {
            orderBy: [{ date: "asc" }, { start: "asc" }, { id: "asc" }],
            select: { id: true, date: true, start: true, startsAt: true },
          },
        },
      },
    },
  });
}

type Inputs = NonNullable<Awaited<ReturnType<typeof loadInputs>>>;

/** Teams, blackouts and slots as one string; equal strings mean the generator saw the same input. */
function fingerprint(inputs: Inputs): string {
  return JSON.stringify([inputs.divisions, inputs.venues]);
}

function invalid(error: z.ZodError): { code: "INVALID_INPUT"; message: string } {
  return { code: "INVALID_INPUT", message: error.issues[0]?.message ?? "invalid input" };
}

/** Sentinel thrown to roll a transaction back with a typed error. */
class Abort {
  constructor(readonly error: ScheduleError) {}
}

export function createScheduleService({
  db,
  auth,
  now = () => new Date(),
  log = (entry) => console.info(JSON.stringify(entry)),
  afterSearch,
}: Deps): ScheduleService {
  /** Logs a denied attempt (A09). The user ID is included when the caller is signed in. */
  async function denied(leagueId: string, error: AuthError): Promise<void> {
    const user = error.code === "FORBIDDEN" ? await auth.requireUser() : null;
    log({
      event: "schedule.denied",
      leagueId,
      ...(user?.ok ? { userId: user.value.id } : {}),
      at: now().toISOString(),
    });
  }

  async function generateSchedule(input: unknown): Promise<Result<GenerateResult, ScheduleError>> {
    const parsed = generateScheduleInput.safeParse(input);
    if (!parsed.success) return err(invalid(parsed.error));
    const { leagueId } = parsed.data;
    const seed = parsed.data.seed ?? seedFromString(leagueId);

    const caller = await auth.requireRole(leagueId, "COORDINATOR");
    if (!caller.ok) {
      await denied(leagueId, caller.error);
      return caller;
    }

    // 1. A short read, no lock held.
    const inputs = await loadInputs(db, leagueId);
    // A coordinator membership cascades away with its league, so a missing row is a race.
    if (!inputs) return err({ code: "FORBIDDEN" });
    if (inputs.publishedAt) return err({ code: "ALREADY_PUBLISHED" });

    const size = checkScheduleSize({
      teamsPerDivision: inputs.divisions.map((d) => d.teams.length),
      slots: inputs.venues.reduce((sum, v) => sum + v.slots.length, 0),
    });
    if (!size.ok) return size;

    // 2. The CPU-bound search, outside any transaction.
    const divisions: DivisionRounds[] = [];
    for (const division of inputs.divisions) {
      const rounds = generateRoundRobin(
        division.teams.map((t) => t.id),
        seed,
      );
      if (rounds.ok) divisions.push({ id: division.id, rounds: rounds.value });
    }
    if (divisions.length === 0) return err({ code: "NOT_ENOUGH_TEAMS" });

    const blackouts: Record<string, string[]> = {};
    for (const team of inputs.divisions.flatMap((d) => d.teams)) {
      blackouts[team.id] = team.blackouts.map((b) => toDateString(b.date));
    }
    const schedule = assignSlots({
      divisions,
      venues: inputs.venues.map((venue) => ({
        id: venue.id,
        slots: venue.slots.map((slot) => ({
          id: slot.id,
          date: toDateString(slot.date),
          start: slot.start,
        })),
      })),
      blackouts,
      seed,
    });
    if (!schedule.ok) return schedule;
    await afterSearch?.();

    // 3. A short write: lock, re-check that nothing changed, replace the unpublished games.
    try {
      await db.$transaction(async (tx) => {
        const locked = await lockLeague(tx, leagueId);
        if (!locked) throw new Abort({ code: "FORBIDDEN" });
        if (locked.publishedAt) throw new Abort({ code: "ALREADY_PUBLISHED" });
        const current = await loadInputs(tx, leagueId);
        if (!current || fingerprint(current) !== fingerprint(inputs)) {
          throw new Abort({ code: "STALE_INPUT" });
        }

        await tx.game.deleteMany({ where: { leagueId, published: false } });
        await tx.game.createMany({
          data: schedule.value.games.map((game) => ({
            leagueId,
            divisionId: game.divisionId,
            homeTeamId: game.homeTeamId,
            awayTeamId: game.awayTeamId,
            timeSlotId: game.slotId,
            round: game.round,
          })),
        });
      }, TRANSACTION_OPTIONS);
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }

    log({
      event: "schedule.generated",
      leagueId,
      userId: caller.value.user.id,
      at: now().toISOString(),
    });
    return ok({ games: schedule.value.games.length, byes: schedule.value.byes.length, seed });
  }

  async function publishSchedule(input: unknown): Promise<Result<PublishResult, ScheduleError>> {
    const parsed = publishScheduleInput.safeParse(input);
    if (!parsed.success) return err(invalid(parsed.error));
    const { leagueId } = parsed.data;

    const caller = await auth.requireRole(leagueId, "COORDINATOR");
    if (!caller.ok) {
      await denied(leagueId, caller.error);
      return caller;
    }

    const publishedAt = now();
    try {
      const games = await db.$transaction(async (tx) => {
        const locked = await lockLeague(tx, leagueId);
        if (!locked) throw new Abort({ code: "FORBIDDEN" });
        if (locked.publishedAt) throw new Abort({ code: "ALREADY_PUBLISHED" });

        const unpublished = await tx.game.findMany({
          where: { leagueId, published: false },
          select: {
            timeSlot: { select: { date: true } },
            homeTeam: { select: { blackouts: { select: { date: true } } } },
            awayTeam: { select: { blackouts: { select: { date: true } } } },
          },
        });
        if (unpublished.length === 0) throw new Abort({ code: "NOTHING_TO_PUBLISH" });

        // Blackouts are still editable until publish, so one may now clash with a game.
        const clash = unpublished.some((game) => {
          const date = game.timeSlot?.date.getTime();
          return [...game.homeTeam.blackouts, ...game.awayTeam.blackouts].some(
            (b) => b.date.getTime() === date,
          );
        });
        if (clash) throw new Abort({ code: "STALE_SCHEDULE" });

        // publishedAt also locks blackout edits (US-2).
        await tx.league.update({ where: { id: leagueId }, data: { publishedAt } });
        await tx.game.updateMany({ where: { leagueId }, data: { published: true } });
        return tx.game.count({ where: { leagueId } });
      }, TRANSACTION_OPTIONS);

      log({
        event: "schedule.published",
        leagueId,
        userId: caller.value.user.id,
        at: publishedAt.toISOString(),
      });
      return ok({ games, publishedAt });
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }
  }

  return { generateSchedule, publishSchedule };
}
