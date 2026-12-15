import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { err, ok, type Result } from "@/lib/result";
import { assignSlots, type AssignError, type DivisionRounds } from "@/lib/scheduler/assignSlots";
import { checkScheduleSize, type SizeError } from "@/lib/scheduler/limits";
import { seedFromString } from "@/lib/scheduler/random";
import { validateSchedule, type ScheduleProblem } from "@/lib/scheduler/validateSchedule";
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
  /** Teams, slots or blackouts changed since generation and the games break these rules. */
  | { code: "STALE_SCHEDULE"; problems: ScheduleProblem[] }
  | SizeError
  | AssignError;

export type GenerateResult = {
  games: number;
  byes: number;
  seed: number;
  /** Names of divisions with fewer than 2 teams: nothing to play, so they get no games. */
  skippedDivisions: string[];
};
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
  /**
   * TEST ONLY: runs after the search and before the write transaction, so integration tests
   * can change the league mid-generation. src/server/schedule.ts never passes it.
   */
  testOnlyAfterSearch?: () => Promise<void>;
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
          name: true,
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
  testOnlyAfterSearch,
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
    const skippedDivisions: string[] = [];
    for (const division of inputs.divisions) {
      if (division.teams.length < 2) {
        skippedDivisions.push(division.name);
        continue;
      }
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
    await testOnlyAfterSearch?.();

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
    return ok({
      games: schedule.value.games.length,
      byes: schedule.value.byes.length,
      seed,
      skippedDivisions,
    });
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
            divisionId: true,
            homeTeamId: true,
            awayTeamId: true,
            timeSlot: { select: { id: true, venueId: true, date: true, start: true } },
          },
        });
        if (unpublished.length === 0) throw new Abort({ code: "NOTHING_TO_PUBLISH" });

        // Teams, slots and blackouts stay editable until publish, so re-check the stored games
        // against the league as it is now, with the same rules the generator keeps.
        const current = await loadInputs(tx, leagueId);
        if (!current) throw new Abort({ code: "FORBIDDEN" });
        const problems = validateSchedule({
          divisions: current.divisions.map((d) => ({
            id: d.id,
            teamIds: d.teams.map((t) => t.id),
          })),
          games: unpublished.map((game) => ({
            divisionId: game.divisionId,
            homeTeamId: game.homeTeamId,
            awayTeamId: game.awayTeamId,
            slot: game.timeSlot
              ? {
                  venueId: game.timeSlot.venueId,
                  slotId: game.timeSlot.id,
                  date: toDateString(game.timeSlot.date),
                  start: game.timeSlot.start,
                }
              : null,
          })),
          blackouts: Object.fromEntries(
            current.divisions
              .flatMap((d) => d.teams)
              .map((t) => [t.id, t.blackouts.map((b) => toDateString(b.date))]),
          ),
        });
        if (problems.length > 0) throw new Abort({ code: "STALE_SCHEDULE", problems });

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
