import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { err, ok, type Result } from "@/lib/result";
import { assignSlots, type AssignError, type DivisionRounds } from "@/lib/scheduler/assignSlots";
import { seedFromString } from "@/lib/scheduler/random";
import { generateRoundRobin } from "@/lib/scheduler/roundRobin";
import type { Auth, AuthError } from "./authCore";

export const generateScheduleInput = z.object({
  leagueId: z.string().trim().min(1).max(64),
  /** Optional explicit seed; defaults to one derived from the league ID. */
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
  | AssignError;

export type GenerateResult = { games: number; byes: number; seed: number };
export type PublishResult = { games: number; publishedAt: Date };

/** Audit line (A09): who published or generated a schedule, and when. */
export type ScheduleLogEntry = {
  event: "schedule.generated" | "schedule.published";
  leagueId: string;
  userId: string;
  at: string;
};

export type ScheduleService = {
  generateSchedule(input: unknown): Promise<Result<GenerateResult, ScheduleError>>;
  publishSchedule(input: unknown): Promise<Result<PublishResult, ScheduleError>>;
};

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireRole">;
  now?: () => Date;
  log?: (entry: ScheduleLogEntry) => void;
};

/** Generation runs inside the transaction (so slots can't change under it); give it room. */
const TRANSACTION_OPTIONS = { timeout: 20_000, maxWait: 5_000 };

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
}: Deps): ScheduleService {
  async function generateSchedule(input: unknown): Promise<Result<GenerateResult, ScheduleError>> {
    const parsed = generateScheduleInput.safeParse(input);
    if (!parsed.success) return err(invalid(parsed.error));
    const { leagueId } = parsed.data;
    const seed = parsed.data.seed ?? seedFromString(leagueId);

    const caller = await auth.requireRole(leagueId, "COORDINATOR");
    if (!caller.ok) return caller;

    try {
      const value = await db.$transaction(async (tx) => {
        const locked = await lockLeague(tx, leagueId);
        // A coordinator membership cascades away with its league, so a missing row is a race.
        if (!locked) throw new Abort({ code: "FORBIDDEN" });
        if (locked.publishedAt) throw new Abort({ code: "ALREADY_PUBLISHED" });

        const league = await tx.league.findUniqueOrThrow({
          where: { id: leagueId },
          select: {
            divisions: {
              orderBy: { id: "asc" },
              select: {
                id: true,
                teams: {
                  orderBy: { id: "asc" },
                  select: { id: true, blackouts: { select: { date: true } } },
                },
              },
            },
            venues: {
              orderBy: { id: "asc" },
              select: {
                id: true,
                slots: {
                  orderBy: [{ date: "asc" }, { start: "asc" }],
                  select: { id: true, date: true, start: true },
                },
              },
            },
          },
        });

        const divisions: DivisionRounds[] = [];
        for (const division of league.divisions) {
          const rounds = generateRoundRobin(
            division.teams.map((t) => t.id),
            seed,
          );
          if (rounds.ok) divisions.push({ id: division.id, rounds: rounds.value });
        }
        if (divisions.length === 0) throw new Abort({ code: "NOT_ENOUGH_TEAMS" });

        const blackouts: Record<string, string[]> = {};
        for (const team of league.divisions.flatMap((d) => d.teams)) {
          blackouts[team.id] = team.blackouts.map((b) => toDateString(b.date));
        }

        const schedule = assignSlots({
          divisions,
          venues: league.venues.map((venue) => ({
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
        if (!schedule.ok) throw new Abort(schedule.error);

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
        return { games: schedule.value.games.length, byes: schedule.value.byes.length, seed };
      }, TRANSACTION_OPTIONS);

      log({
        event: "schedule.generated",
        leagueId,
        userId: caller.value.user.id,
        at: now().toISOString(),
      });
      return ok(value);
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }
  }

  async function publishSchedule(input: unknown): Promise<Result<PublishResult, ScheduleError>> {
    const parsed = publishScheduleInput.safeParse(input);
    if (!parsed.success) return err(invalid(parsed.error));
    const { leagueId } = parsed.data;

    const caller = await auth.requireRole(leagueId, "COORDINATOR");
    if (!caller.ok) return caller;

    const publishedAt = now();
    try {
      const games = await db.$transaction(async (tx) => {
        const locked = await lockLeague(tx, leagueId);
        if (!locked) throw new Abort({ code: "FORBIDDEN" });
        if (locked.publishedAt) throw new Abort({ code: "ALREADY_PUBLISHED" });

        const count = await tx.game.count({ where: { leagueId } });
        if (count === 0) throw new Abort({ code: "NOTHING_TO_PUBLISH" });

        // publishedAt also locks blackout edits (US-2).
        await tx.league.update({ where: { id: leagueId }, data: { publishedAt } });
        await tx.game.updateMany({ where: { leagueId }, data: { published: true } });
        return count;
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
