import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { Role } from "@/lib/auth/permissions";
import {
  createLeagueSchema,
  leagueBasicsSchema,
  nameInputSchema,
  timeSlotInputSchema,
} from "@/lib/league/commands";
import { seasonProblems, slotProblems } from "@/lib/league/slotRules";
import type { DateString, LeagueError, TimeSlot } from "@/lib/league/types";
import { localToUtc } from "@/lib/league/zone";
import { err, ok, type Result } from "@/lib/result";
import type { Auth, AuthError, MemberContext } from "./authCore";
import { lockLeague } from "./leagueLock";

// US-1 league setup. Every mutation authorizes before it validates or writes:
// - createLeague needs a signed-in user, who becomes the league's coordinator.
// - Everything else loads the target row, takes the league ID from that row (never from
//   the caller) and requires COORDINATOR in that league.
// Inputs are `unknown` and parsed with Zod here, after the role check.
// Every setup write runs in editLocked: under the league row lock, and only while the league
// is unpublished, so an edit can't race with publish or change a published season.

export type LeagueServiceError =
  | AuthError
  | { code: "INVALID"; problems: LeagueError[] }
  /** The schedule is published: setup is frozen so the season can't drift from it (#24). */
  | { code: "LEAGUE_PUBLISHED" };

type ServiceResult<T> = Promise<Result<T, LeagueServiceError>>;
type Created = { id: string };

export type LeagueSummary = {
  id: string;
  name: string;
  sport: string;
  seasonStart: DateString;
  seasonEnd: DateString;
  roles: Role[];
};

export type ManagedLeague = {
  id: string;
  name: string;
  sport: string;
  seasonStart: DateString;
  seasonEnd: DateString;
  timeZone: string;
  published: boolean;
  divisions: { id: string; name: string; teams: { id: string; name: string }[] }[];
  venues: { id: string; name: string; slots: TimeSlot[] }[];
};

export type LeagueService = {
  createLeague(input: unknown): ServiceResult<Created>;
  updateLeague(leagueId: string, input: unknown): ServiceResult<Created>;
  addDivision(leagueId: string, input: unknown): ServiceResult<Created>;
  renameDivision(divisionId: string, input: unknown): ServiceResult<Created>;
  addTeam(divisionId: string, input: unknown): ServiceResult<Created>;
  renameTeam(teamId: string, input: unknown): ServiceResult<Created>;
  addVenue(leagueId: string, input: unknown): ServiceResult<Created>;
  renameVenue(venueId: string, input: unknown): ServiceResult<Created>;
  addTimeSlot(venueId: string, input: unknown): ServiceResult<Created>;
  updateTimeSlot(slotId: string, input: unknown): ServiceResult<Created>;
  listMyLeagues(): ServiceResult<LeagueSummary[]>;
  getLeagueForManage(leagueId: string): ServiceResult<ManagedLeague>;
};

const toDbDate = (date: DateString): Date => new Date(`${date}T00:00:00.000Z`);
const fromDbDate = (date: Date): DateString => date.toISOString().slice(0, 10);

function invalid(problems: LeagueError[]): Result<never, LeagueServiceError> {
  return err({ code: "INVALID", problems });
}

function invalidInput(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): Result<never, LeagueServiceError> {
  return invalid(
    error.issues.map((issue) => ({
      code: "INVALID_INPUT",
      path: issue.path.map(String).join("."),
      message: issue.message,
    })),
  );
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Stands in for the ID of a slot that isn't saved yet, in errors about that slot. */
export const NEW_SLOT_ID = "new";

type NamedKind = "division" | "team" | "venue";

const duplicateName = (kind: NamedKind, name: string): Result<never, LeagueServiceError> =>
  invalid([{ code: "DUPLICATE_NAME", kind, name }]);

/** Sentinel thrown to roll a transaction back with a typed error. */
class Abort {
  constructor(readonly error: LeagueServiceError) {}
}

/** Returned by a name write when the name is taken. */
const TAKEN = Symbol("taken");

export function createLeagueService({ auth, db }: { auth: Auth; db: PrismaClient }): LeagueService {
  /** The answer for a target row that doesn't exist: the same as for another league's row. */
  async function missingRow(): ServiceResult<never> {
    const user = await auth.requireUser();
    return user.ok ? err({ code: "FORBIDDEN" }) : user;
  }

  /**
   * Runs `work` in a transaction that holds the league row lock, after checking under that
   * lock that the league still exists and is not published. Throws Abort otherwise;
   * asCoordinator turns that into the typed error.
   */
  async function editLocked<T>(
    leagueId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return db.$transaction(async (tx) => {
      const locked = await lockLeague(tx, leagueId);
      if (!locked) throw new Abort({ code: "FORBIDDEN" });
      if (locked.publishedAt) throw new Abort({ code: "LEAGUE_PUBLISHED" });
      return work(tx);
    });
  }

  /**
   * Runs `action` only if the caller coordinates `leagueId`. A null league ID means the
   * target row was not found. That is answered like a row in someone else's league
   * (FORBIDDEN, or UNAUTHENTICATED when signed out), so callers can't probe which IDs exist.
   */
  async function asCoordinator<T>(
    leagueId: string | null,
    action: (leagueId: string, caller: MemberContext) => ServiceResult<T>,
  ): ServiceResult<T> {
    if (leagueId === null) return missingRow();
    const caller = await auth.requireRole(leagueId, "COORDINATOR");
    if (!caller.ok) return caller;
    try {
      return await action(leagueId, caller.value);
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }
  }

  const leagueOf = {
    async league(id: string): Promise<string | null> {
      return (await db.league.findUnique({ where: { id }, select: { id: true } }))?.id ?? null;
    },
    async division(id: string): Promise<string | null> {
      const row = await db.division.findUnique({ where: { id }, select: { leagueId: true } });
      return row?.leagueId ?? null;
    },
    async team(id: string): Promise<string | null> {
      const row = await db.team.findUnique({ where: { id }, select: { leagueId: true } });
      return row?.leagueId ?? null;
    },
    async venue(id: string): Promise<string | null> {
      const row = await db.venue.findUnique({ where: { id }, select: { leagueId: true } });
      return row?.leagueId ?? null;
    },
  };

  /**
   * Parses a { name } input and runs a write. The write returns TAKEN when it finds the name
   * in use; a unique-constraint violation from the database means the same.
   */
  async function writeName(
    input: unknown,
    kind: NamedKind,
    write: (name: string) => Promise<Created | typeof TAKEN>,
  ): ServiceResult<Created> {
    const parsed = nameInputSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    const { name } = parsed.data;
    try {
      const saved = await write(name);
      return saved === TAKEN ? duplicateName(kind, name) : ok(saved);
    } catch (e) {
      if (isUniqueViolation(e)) return duplicateName(kind, name);
      throw e;
    }
  }

  /**
   * Creates or renames a division. Names are unique per league ignoring case ("Open" and
   * "open" would confuse everyone), which the case-sensitive DB constraint can't express,
   * so the check runs under the league lock.
   */
  async function saveDivision(
    leagueId: string,
    divisionId: string | null,
    name: string,
  ): Promise<Created | typeof TAKEN> {
    return editLocked(leagueId, async (tx) => {
      const clash = await tx.division.findFirst({
        where: {
          leagueId,
          name: { equals: name, mode: "insensitive" },
          ...(divisionId ? { NOT: { id: divisionId } } : {}),
        },
        select: { id: true },
      });
      if (clash) return TAKEN;
      return divisionId
        ? tx.division.update({ where: { id: divisionId }, data: { name }, select: { id: true } })
        : tx.division.create({ data: { leagueId, name }, select: { id: true } });
    });
  }

  /** Validates and saves a new or edited slot at a venue, under the league lock. */
  async function saveSlot(
    leagueId: string,
    venueId: string,
    slotId: string | null,
    input: unknown,
  ): ServiceResult<Created> {
    const parsed = timeSlotInputSchema.safeParse(input);
    if (!parsed.success) return invalidInput(parsed.error);
    const slot = parsed.data;

    try {
      return await editLocked(leagueId, async (tx): ServiceResult<Created> => {
        // Checked under the lock: moving a game is a reschedule, which goes through a
        // proposal (ADR-5), never a slot edit.
        if (slotId && (await tx.game.count({ where: { timeSlotId: slotId } })) > 0) {
          return invalid([
            {
              code: "INVALID_INPUT",
              path: "slot",
              message: "this slot has a game; reschedule the game instead",
            },
          ]);
        }
        const league = await tx.league.findUniqueOrThrow({
          where: { id: leagueId },
          select: { seasonStart: true, seasonEnd: true, timeZone: true },
        });
        const sameDay = await tx.timeSlot.findMany({
          where: { venueId, date: toDbDate(slot.date) },
          select: { id: true, start: true, durationMinutes: true },
        });
        const candidate: TimeSlot = { id: slotId ?? NEW_SLOT_ID, ...slot };
        const problems = slotProblems(
          { start: fromDbDate(league.seasonStart), end: fromDbDate(league.seasonEnd) },
          venueId,
          sameDay.map((s) => ({ ...s, date: slot.date })),
          candidate,
        );
        if (problems.length > 0) return invalid(problems);

        const data = {
          date: toDbDate(slot.date),
          start: slot.start,
          durationMinutes: slot.durationMinutes,
          startsAt: new Date(localToUtc(slot.date, slot.start, league.timeZone)),
        };
        const saved = slotId
          ? await tx.timeSlot.update({ where: { id: slotId }, data, select: { id: true } })
          : await tx.timeSlot.create({
              data: { ...data, leagueId, venueId },
              select: { id: true },
            });
        return ok(saved);
      });
    } catch (e) {
      // Same venue, date and start as another slot: an overlap the lock already rules out,
      // kept as a backstop. Report the real slot it clashed with.
      if (isUniqueViolation(e)) {
        const clash = await db.timeSlot.findFirst({
          where: { venueId, date: toDbDate(slot.date), start: slot.start },
          select: { id: true },
        });
        if (clash) {
          return invalid([
            { code: "SLOT_OVERLAP", venueId, slotIds: [slotId ?? NEW_SLOT_ID, clash.id] },
          ]);
        }
      }
      throw e;
    }
  }

  return {
    async createLeague(input) {
      const user = await auth.requireUser();
      if (!user.ok) return user;

      const parsed = createLeagueSchema.safeParse(input);
      if (!parsed.success) return invalidInput(parsed.error);
      const { divisions, ...basics } = parsed.data;
      const problems = seasonProblems({ start: basics.seasonStart, end: basics.seasonEnd }, []);
      if (problems.length > 0) return invalid(problems);

      const userId = user.value.id;
      const league = await db.$transaction(async (tx) => {
        const created = await tx.league.create({
          data: {
            ...basics,
            seasonStart: toDbDate(basics.seasonStart),
            seasonEnd: toDbDate(basics.seasonEnd),
            divisions: { create: divisions.map((name) => ({ name })) },
          },
          select: { id: true },
        });
        // The creator is the first coordinator. Recorded with who granted it and when (A09).
        await tx.membership.create({
          data: {
            userId,
            leagueId: created.id,
            role: "COORDINATOR",
            grantedById: userId,
            grantedAt: new Date(),
          },
        });
        return created;
      });
      return ok(league);
    },

    async updateLeague(leagueId, input) {
      return asCoordinator(await leagueOf.league(leagueId), async () => {
        const parsed = leagueBasicsSchema.safeParse(input);
        if (!parsed.success) return invalidInput(parsed.error);
        const basics = parsed.data;

        return editLocked(leagueId, async (tx): ServiceResult<Created> => {
          const current = await tx.league.findUniqueOrThrow({
            where: { id: leagueId },
            select: {
              timeZone: true,
              venues: {
                select: {
                  id: true,
                  slots: { select: { id: true, date: true, start: true, durationMinutes: true } },
                },
              },
              _count: { select: { games: true } },
            },
          });
          const venues = current.venues.map((v) => ({
            id: v.id,
            slots: v.slots.map((s) => ({ ...s, date: fromDbDate(s.date) })),
          }));
          const problems = seasonProblems(
            { start: basics.seasonStart, end: basics.seasonEnd },
            venues,
          );
          const zoneChanged = basics.timeZone !== current.timeZone;
          if (zoneChanged && current._count.games > 0) {
            problems.push({
              code: "INVALID_INPUT",
              path: "timeZone",
              message: "the time zone can't change once games are scheduled",
            });
          }
          if (problems.length > 0) return invalid(problems);

          await tx.league.update({
            where: { id: leagueId },
            data: {
              ...basics,
              seasonStart: toDbDate(basics.seasonStart),
              seasonEnd: toDbDate(basics.seasonEnd),
            },
          });
          if (zoneChanged) {
            // Local dates and times stay; the UTC instants move with the zone.
            for (const slot of venues.flatMap((v) => v.slots)) {
              await tx.timeSlot.update({
                where: { id: slot.id },
                data: { startsAt: new Date(localToUtc(slot.date, slot.start, basics.timeZone)) },
              });
            }
          }
          return ok({ id: leagueId });
        });
      });
    },

    async addDivision(leagueId, input) {
      return asCoordinator(await leagueOf.league(leagueId), () =>
        writeName(input, "division", (name) => saveDivision(leagueId, null, name)),
      );
    },

    async renameDivision(divisionId, input) {
      return asCoordinator(await leagueOf.division(divisionId), (leagueId) =>
        writeName(input, "division", (name) => saveDivision(leagueId, divisionId, name)),
      );
    },

    async addTeam(divisionId, input) {
      return asCoordinator(await leagueOf.division(divisionId), (leagueId) =>
        writeName(input, "team", (name) =>
          editLocked(leagueId, (tx) =>
            tx.team.create({
              // leagueId comes from the loaded division, so the team lands in the same league.
              data: { leagueId, divisionId, name },
              select: { id: true },
            }),
          ),
        ),
      );
    },

    async renameTeam(teamId, input) {
      return asCoordinator(await leagueOf.team(teamId), (leagueId) =>
        writeName(input, "team", (name) =>
          editLocked(leagueId, (tx) =>
            tx.team.update({ where: { id: teamId }, data: { name }, select: { id: true } }),
          ),
        ),
      );
    },

    async addVenue(leagueId, input) {
      return asCoordinator(await leagueOf.league(leagueId), () =>
        writeName(input, "venue", (name) =>
          editLocked(leagueId, (tx) =>
            tx.venue.create({ data: { leagueId, name }, select: { id: true } }),
          ),
        ),
      );
    },

    async renameVenue(venueId, input) {
      return asCoordinator(await leagueOf.venue(venueId), (leagueId) =>
        writeName(input, "venue", (name) =>
          editLocked(leagueId, (tx) =>
            tx.venue.update({ where: { id: venueId }, data: { name }, select: { id: true } }),
          ),
        ),
      );
    },

    async addTimeSlot(venueId, input) {
      return asCoordinator(await leagueOf.venue(venueId), (leagueId) =>
        saveSlot(leagueId, venueId, null, input),
      );
    },

    async updateTimeSlot(slotId, input) {
      const slot = await db.timeSlot.findUnique({
        where: { id: slotId },
        select: { leagueId: true, venueId: true },
      });
      if (!slot) return missingRow();
      const { venueId } = slot;
      return asCoordinator(slot.leagueId, (leagueId) => saveSlot(leagueId, venueId, slotId, input));
    },

    async listMyLeagues() {
      const user = await auth.requireUser();
      if (!user.ok) return user;
      const memberships = await db.membership.findMany({
        where: { userId: user.value.id },
        select: {
          role: true,
          league: {
            select: { id: true, name: true, sport: true, seasonStart: true, seasonEnd: true },
          },
        },
        orderBy: [{ league: { seasonStart: "desc" } }, { league: { name: "asc" } }],
      });

      const byLeague = new Map<string, LeagueSummary>();
      for (const { role, league } of memberships) {
        const summary = byLeague.get(league.id) ?? {
          id: league.id,
          name: league.name,
          sport: league.sport,
          seasonStart: fromDbDate(league.seasonStart),
          seasonEnd: fromDbDate(league.seasonEnd),
          roles: [],
        };
        summary.roles.push(role);
        byLeague.set(league.id, summary);
      }
      return ok([...byLeague.values()]);
    },

    async getLeagueForManage(leagueId) {
      const caller = await auth.requireRole(leagueId, "COORDINATOR");
      if (!caller.ok) return caller;
      const league = await db.league.findUnique({
        where: { id: leagueId },
        select: {
          id: true,
          name: true,
          sport: true,
          seasonStart: true,
          seasonEnd: true,
          timeZone: true,
          publishedAt: true,
          divisions: {
            select: {
              id: true,
              name: true,
              teams: { select: { id: true, name: true }, orderBy: { name: "asc" } },
            },
            orderBy: { createdAt: "asc" },
          },
          venues: {
            select: {
              id: true,
              name: true,
              slots: {
                select: { id: true, date: true, start: true, durationMinutes: true },
                orderBy: [{ date: "asc" }, { start: "asc" }],
              },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      });
      // requireRole already refused a league that doesn't exist. This only happens if the
      // league was deleted between the check and the read; answer like any other refusal.
      if (!league) return err({ code: "FORBIDDEN" });
      const { publishedAt, seasonStart, seasonEnd, venues, ...rest } = league;
      return ok({
        ...rest,
        seasonStart: fromDbDate(seasonStart),
        seasonEnd: fromDbDate(seasonEnd),
        published: publishedAt !== null,
        venues: venues.map((v) => ({
          ...v,
          slots: v.slots.map((s) => ({ ...s, date: fromDbDate(s.date) })),
        })),
      });
    },
  };
}
