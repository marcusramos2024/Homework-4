import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { Grant } from "@/lib/auth/permissions";
import type { DateString } from "@/lib/league/types";
import { err, ok, type Result } from "@/lib/result";
import {
  checkRsvpOpen,
  RSVP_RESPONSES,
  rsvpTeam,
  teamReader,
  turnout,
  type RsvpClosed,
  type RsvpResponse,
  type TeamReader,
  type Turnout,
} from "@/lib/rsvp/rules";
import type { Auth, AuthError } from "./authCore";

// US-6 team schedule and RSVPs. Who may do what (see src/lib/rsvp/rules.ts):
// - A captain or player of one of the game's two teams RSVPs YES or NO (never MAYBE), for a
//   published, SCHEDULED game until it starts, and can change it until then.
// - A team's captain and players read its upcoming games and its RSVPs. Nobody else does:
//   not other teams' members, not the league's coordinators, never the public.
// - Only the captain gets the yes count against the league's minimum roster size.
// Every call parses its input with Zod, loads the target row, takes the league ID from that
// row, and derives the caller's team from their own Membership rows, never from the client.
// A target that doesn't exist is answered like one the caller can't see.

const id = z.string().trim().min(1).max(64);

export const setRsvpInput = z.object({ gameId: id, response: z.enum(RSVP_RESPONSES) });

export type RsvpError = AuthError | { code: "INVALID_INPUT" } | RsvpClosed;

type ServiceResult<T> = Promise<Result<T, RsvpError>>;

type StoredResponse = "YES" | "NO" | "MAYBE";

/** One upcoming game on a team's page, with the caller's own RSVP. */
export type ScheduleGame = {
  gameId: string;
  /** Local date (YYYY-MM-DD) and start (HH:MM), or null if the game has no slot. */
  date: string | null;
  start: string | null;
  venue: string | null;
  status: "SCHEDULED" | "CANCELLED" | "COMPLETED";
  side: "HOME" | "AWAY";
  homeTeam: { id: string; name: string };
  awayTeam: { id: string; name: string };
  /** The caller's own response, or null if they haven't answered. */
  myResponse: StoredResponse | null;
  /** Whether the caller can RSVP (or change it) right now. */
  rsvpOpen: boolean;
};

export type TeamSchedule = {
  team: { id: string; name: string };
  league: {
    id: string;
    name: string;
    sport: string;
    seasonStart: DateString;
    seasonEnd: DateString;
    published: boolean;
  };
  /** How the caller reads this team: its captain or one of its players. */
  viewer: TeamReader;
  games: ScheduleGame[];
};

/** One teammate's answer. A display name only: never an email or user ID. */
export type TeamRsvp = { name: string; response: StoredResponse; mine: boolean };

export type GameRsvps = {
  gameId: string;
  responses: TeamRsvp[];
  /** The captain's yes count against the minimum. Present only when the captain reads. */
  turnout?: Turnout;
};

export type TeamRsvps = { teamId: string; viewer: TeamReader; games: GameRsvps[] };

export type MyTeam = {
  teamId: string;
  teamName: string;
  leagueId: string;
  role: "CAPTAIN" | "PLAYER";
};

export type RsvpService = {
  /** Captain or player of the game's home or away team: answer YES or NO, or change it. */
  setRsvp(input: unknown): ServiceResult<{ gameId: string; response: RsvpResponse }>;
  /** The team's upcoming published games with the caller's RSVP. Its captain and players. */
  getTeamSchedule(teamId: unknown): ServiceResult<TeamSchedule>;
  /** The team's RSVPs for its upcoming games. Its captain and players; counts for the captain. */
  getTeamRsvps(teamId: unknown): ServiceResult<TeamRsvps>;
  /** Teams the caller captains or plays on, for links from the dashboard. */
  listMyTeams(): ServiceResult<MyTeam[]>;
};

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireUser" | "requireRole">;
  now?: () => Date;
};

const FORBIDDEN = { code: "FORBIDDEN" } as const;
const INVALID_INPUT = { code: "INVALID_INPUT" } as const;

/** Sentinel thrown to roll a transaction back with a typed error. */
class Abort {
  constructor(readonly error: RsvpError) {}
}

/** YYYY-MM-DD of a Postgres DATE column (Prisma returns it as UTC midnight). */
const toDateString = (date: Date): DateString => date.toISOString().slice(0, 10);

/**
 * Holds a shared lock on the game row until the transaction ends. RSVPs don't block each
 * other, but a cancel, reschedule or score confirmation (which update the row) waits, so an
 * RSVP can't land on a game that changed between the check and the write.
 */
async function shareGame(tx: Prisma.TransactionClient, gameId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Game" WHERE id = ${gameId} FOR SHARE`;
}

/** A team's upcoming published games: not completed, and either unslotted or not yet started. */
const upcomingGames = (teamId: string, now: Date): Prisma.GameWhereInput => ({
  published: true,
  status: { not: "COMPLETED" },
  AND: [
    { OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }] },
    { OR: [{ timeSlotId: null }, { timeSlot: { startsAt: { gt: now } } }] },
  ],
});

const byTime = (
  a: { date: string | null; start: string | null },
  b: { date: string | null; start: string | null },
) =>
  (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
  (a.start ?? "").localeCompare(b.start ?? "");

export function createRsvpService({ db, auth, now = () => new Date() }: Deps): RsvpService {
  /** A target row that doesn't exist is answered like one in someone else's league. */
  async function missingRow(): ServiceResult<never> {
    const user = await auth.requireUser();
    return user.ok ? err(FORBIDDEN) : user;
  }

  /**
   * The caller's captain and player memberships in one league, from our Membership table.
   * UNAUTHENTICATED when signed out, FORBIDDEN when they hold neither role there.
   */
  async function playingGrants(
    leagueId: string,
  ): Promise<Result<{ userId: string; grants: Grant[] }, AuthError>> {
    const captain = await auth.requireRole(leagueId, "CAPTAIN");
    if (!captain.ok && captain.error.code === "UNAUTHENTICATED") return captain;
    const player = await auth.requireRole(leagueId, "PLAYER");
    const found = [captain, player].flatMap((r) => (r.ok ? [r.value] : []));
    const [first] = found;
    if (!first) return err(FORBIDDEN);
    return ok({ userId: first.user.id, grants: found.map((r) => r.membership) });
  }

  async function run<T>(write: () => Promise<T>): ServiceResult<T> {
    try {
      return ok(await write());
    } catch (e) {
      if (e instanceof Abort) return err(e.error);
      throw e;
    }
  }

  async function setRsvp(
    input: unknown,
  ): ServiceResult<{ gameId: string; response: RsvpResponse }> {
    const parsed = setRsvpInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const { gameId, response } = parsed.data;

    const game = await db.game.findUnique({
      where: { id: gameId },
      select: { id: true, leagueId: true, homeTeamId: true, awayTeamId: true },
    });
    if (!game) return missingRow();

    const caller = await playingGrants(game.leagueId);
    if (!caller.ok) return caller;
    if (!rsvpTeam(game, caller.value.grants).ok) return err(FORBIDDEN);
    const userId = caller.value.userId;

    return run(() =>
      db.$transaction(async (tx) => {
        await shareGame(tx, gameId);
        // Re-check under the lock: the membership may have gone, and the clock is read after
        // waiting for the lock, so a game that started meanwhile is closed.
        const grants = await tx.membership.findMany({
          where: { userId, leagueId: game.leagueId, role: { in: ["CAPTAIN", "PLAYER"] } },
          select: { leagueId: true, role: true, teamId: true },
        });
        if (!rsvpTeam(game, grants).ok) throw new Abort(FORBIDDEN);
        const at = now();
        const current = await tx.game.findUniqueOrThrow({
          where: { id: gameId },
          select: { published: true, status: true, timeSlot: { select: { startsAt: true } } },
        });
        const open = checkRsvpOpen(
          {
            published: current.published,
            status: current.status,
            startsAt: current.timeSlot?.startsAt ?? null,
          },
          at,
        );
        if (!open.ok) throw new Abort(open.error);
        await tx.rsvp.upsert({
          where: { gameId_userId: { gameId, userId } },
          create: { gameId, userId, response },
          update: { response },
        });
        return { gameId, response };
      }),
    );
  }

  /** Loads the team and checks that the caller captains it or plays on it. */
  async function readTeam(input: unknown) {
    const teamId = id.safeParse(input);
    if (!teamId.success) return err(INVALID_INPUT);
    const team = await db.team.findUnique({
      where: { id: teamId.data },
      select: {
        id: true,
        name: true,
        leagueId: true,
        league: {
          select: {
            name: true,
            sport: true,
            seasonStart: true,
            seasonEnd: true,
            publishedAt: true,
            minRosterSize: true,
          },
        },
      },
    });
    if (!team) return missingRow();
    const caller = await playingGrants(team.leagueId);
    if (!caller.ok) return caller;
    const viewer = teamReader(team, caller.value.grants);
    if (!viewer.ok) return err(FORBIDDEN);
    return ok({ team, viewer: viewer.value, userId: caller.value.userId });
  }

  async function getTeamSchedule(input: unknown): ServiceResult<TeamSchedule> {
    const access = await readTeam(input);
    if (!access.ok) return access;
    const { team, viewer, userId } = access.value;
    const at = now();

    const rows = await db.game.findMany({
      where: upcomingGames(team.id, at),
      select: {
        id: true,
        status: true,
        published: true,
        homeTeam: { select: { id: true, name: true } },
        awayTeam: { select: { id: true, name: true } },
        timeSlot: {
          select: { date: true, start: true, startsAt: true, venue: { select: { name: true } } },
        },
        // The caller's own answer only.
        rsvps: { where: { userId }, select: { response: true } },
      },
    });

    const games = rows.map((game): ScheduleGame => ({
      gameId: game.id,
      date: game.timeSlot ? toDateString(game.timeSlot.date) : null,
      start: game.timeSlot?.start ?? null,
      venue: game.timeSlot?.venue.name ?? null,
      status: game.status,
      side: game.homeTeam.id === team.id ? "HOME" : "AWAY",
      homeTeam: game.homeTeam,
      awayTeam: game.awayTeam,
      myResponse: game.rsvps[0]?.response ?? null,
      rsvpOpen: checkRsvpOpen(
        {
          published: game.published,
          status: game.status,
          startsAt: game.timeSlot?.startsAt ?? null,
        },
        at,
      ).ok,
    }));
    games.sort(byTime);

    const { league } = team;
    return ok({
      team: { id: team.id, name: team.name },
      league: {
        id: team.leagueId,
        name: league.name,
        sport: league.sport,
        seasonStart: toDateString(league.seasonStart),
        seasonEnd: toDateString(league.seasonEnd),
        published: league.publishedAt !== null,
      },
      viewer,
      games,
    });
  }

  async function getTeamRsvps(input: unknown): ServiceResult<TeamRsvps> {
    const access = await readTeam(input);
    if (!access.ok) return access;
    const { team, viewer, userId } = access.value;

    const rows = await db.game.findMany({
      where: upcomingGames(team.id, now()),
      select: {
        id: true,
        timeSlot: { select: { date: true, start: true } },
        // Only this team's members: the other team's RSVPs to the same game stay hidden.
        rsvps: {
          where: {
            user: {
              memberships: {
                some: { teamId: team.id, role: { in: ["CAPTAIN", "PLAYER"] } },
              },
            },
          },
          orderBy: { updatedAt: "asc" },
          select: {
            userId: true,
            response: true,
            user: { select: { displayName: true } },
          },
        },
      },
    });

    const games = rows
      .map((game) => {
        const responses = game.rsvps.map((rsvp): TeamRsvp => ({
          name: rsvp.user.displayName ?? "A teammate",
          response: rsvp.response,
          mine: rsvp.userId === userId,
        }));
        const entry: GameRsvps = { gameId: game.id, responses };
        if (viewer === "CAPTAIN") {
          entry.turnout = turnout(
            game.rsvps.map((r) => r.response),
            team.league.minRosterSize,
          );
        }
        return {
          entry,
          date: game.timeSlot ? toDateString(game.timeSlot.date) : null,
          start: game.timeSlot?.start ?? null,
        };
      })
      .sort(byTime)
      .map(({ entry }) => entry);

    return ok({ teamId: team.id, viewer, games });
  }

  async function listMyTeams(): ServiceResult<MyTeam[]> {
    const user = await auth.requireUser();
    if (!user.ok) return user;
    const rows = await db.membership.findMany({
      where: { userId: user.value.id, role: { in: ["CAPTAIN", "PLAYER"] }, teamId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { role: true, leagueId: true, team: { select: { id: true, name: true } } },
    });
    // One entry per team: a captain who is also listed as a player shows up once, as captain.
    const teams = new Map<string, MyTeam>();
    for (const row of rows) {
      if (!row.team || row.role === "COORDINATOR") continue;
      if (teams.get(row.team.id)?.role === "CAPTAIN") continue;
      teams.set(row.team.id, {
        teamId: row.team.id,
        teamName: row.team.name,
        leagueId: row.leagueId,
        role: row.role,
      });
    }
    return ok([...teams.values()]);
  }

  return { setRsvp, getTeamSchedule, getTeamRsvps, listMyTeams };
}
