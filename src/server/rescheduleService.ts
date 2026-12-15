import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { isRealDate } from "@/lib/league/time";
import { err, ok, type Result } from "@/lib/result";
import { seedFromString } from "@/lib/scheduler/random";
import {
  introducedProblems,
  suggestReschedule,
  type RescheduleError,
  type ScheduledGame,
  type ScheduleSnapshot,
  type SlotProblem,
  type SlotRef,
} from "@/lib/scheduler/reschedule";
import type { Auth, AuthError } from "./authCore";
import { lockLeague } from "./leagueLock";

// US-4: cancel a game or close a venue for a day, and move the affected games only through
// RescheduleProposals a coordinator approves (ADR-5). Every mutation:
// 1. parses its input with Zod,
// 2. loads the game, venue or proposal and takes the league ID from that row, never from the
//    caller,
// 3. calls requireRole(thatLeague, "COORDINATOR"),
// 4. writes in a transaction that holds the league lock (lockLeague) and re-checks state, with
//    conditional updates on status so two decisions on one proposal can't both win.
//
// Lifecycle (decisions documented here and in the PR):
// - Cancelling marks the game CANCELLED right away, so the public schedule and the team pages
//   stop showing it as on, but it keeps its old slot: nothing moves until approval.
// - Approving moves the game to the proposed slot and makes it SCHEDULED again.
// - Rejecting leaves the game CANCELLED and clears its slot. It is then off the schedule for
//   good; a coordinator can't re-cancel it for new suggestions (not needed for v1).
// - A game with any score report can't be cancelled: it has been played. So a cancelled game
//   never has an open report or dispute that could come back to life when it is rescheduled.
// - Slots a game was cancelled out of (any proposal's fromSlot) and slots already promised to
//   an open proposal are never suggested again. Empty slots at a closed venue-day aren't
//   recorded anywhere (no closure table), so the coordinator reviews each suggestion.

const id = z.string().trim().min(1).max(64);
const reason = z.string().trim().max(500).optional();

export const cancelGameInput = z.object({ gameId: id, reason });
export const closeVenueInput = z.object({
  venueId: id,
  date: z.string().refine(isRealDate, "Dates are YYYY-MM-DD."),
  reason,
});
export const proposalInput = z.object({ proposalId: id });

export type RescheduleServiceError =
  | AuthError
  | { code: "INVALID_INPUT" }
  | { code: "NOT_PUBLISHED" }
  | { code: "NOT_SCHEDULED"; status: "CANCELLED" | "COMPLETED" }
  | { code: "HAS_SCORE_REPORT" }
  | { code: "NOTHING_TO_MOVE" }
  | { code: "NOT_PROPOSED"; status: "APPROVED" | "REJECTED" }
  /** Another game holds the proposed slot now. */
  | { code: "SLOT_TAKEN" }
  /** The proposed slot has started or passed. */
  | { code: "SLOT_PASSED" }
  /** The league changed between the search and the write; try again. */
  | { code: "STALE_INPUT" }
  /** The game is no longer waiting on this proposal. */
  | { code: "GAME_CHANGED" }
  /** The move would now break these rules (say, a blackout added since). */
  | { code: "STALE_PROPOSAL"; problems: SlotProblem[] }
  | RescheduleError;

type ServiceResult<T> = Promise<Result<T, RescheduleServiceError>>;

export type CreatedProposal = { proposalId: string; gameId: string; toSlotId: string };

export type SlotLabel = { date: string; start: string; venue: string };

export type OpenProposal = {
  proposalId: string;
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  division: string;
  from: SlotLabel | null;
  to: SlotLabel;
  reason: string | null;
  createdAt: Date;
};

/** A published game on the coordinator's reschedule board. */
export type BoardGame = {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  division: string;
  slot: SlotLabel | null;
  status: "SCHEDULED" | "CANCELLED" | "COMPLETED";
  /** SCHEDULED and no score report: the coordinator may cancel it. */
  cancellable: boolean;
};

export type RescheduleBoard = {
  games: BoardGame[];
  venues: { id: string; name: string }[];
  proposals: OpenProposal[];
};

/** What a proposal came from: one cancelled game, or a venue closed for a day. */
export type ProposalKind =
  { kind: "cancel" } | { kind: "close_venue"; venueId: string; date: string };

type DecisionLog = {
  leagueId: string;
  gameId: string;
  proposalId: string;
  userId: string;
  at: string;
};

/** Audit line (A09): IDs and time only, nothing personal. */
export type RescheduleLogEntry =
  | ({ event: "reschedule.proposed" } & ProposalKind & DecisionLog)
  | ({ event: "reschedule.approved" | "reschedule.rejected" } & DecisionLog)
  | { event: "reschedule.denied"; leagueId: string; userId?: string; at: string };

export type RescheduleService = {
  cancelGame(input: unknown): ServiceResult<{ proposals: CreatedProposal[] }>;
  closeVenueForDay(input: unknown): ServiceResult<{ proposals: CreatedProposal[] }>;
  approveProposal(input: unknown): ServiceResult<{ gameId: string; toSlotId: string }>;
  rejectProposal(input: unknown): ServiceResult<{ gameId: string }>;
  /** Proposals waiting for a decision. The league's coordinators only. */
  listOpenProposals(leagueId: unknown): ServiceResult<OpenProposal[]>;
  /** Published games, venues and open proposals for the manage page. Coordinators only. */
  getRescheduleBoard(leagueId: unknown): ServiceResult<RescheduleBoard>;
};

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireUser" | "requireRole">;
  now?: () => Date;
  log?: (entry: RescheduleLogEntry) => void;
  /**
   * TEST ONLY: runs after the search and before the write transaction, so integration tests
   * can change the league mid-cancel. src/server/reschedule.ts never passes it.
   */
  testOnlyAfterSearch?: () => Promise<void>;
};

const FORBIDDEN = { code: "FORBIDDEN" } as const;
const INVALID_INPUT = { code: "INVALID_INPUT" } as const;
const TRANSACTION_OPTIONS = { timeout: 10_000, maxWait: 5_000 };

/** Sentinel thrown to roll a transaction back with a typed error. */
class Abort {
  constructor(readonly error: RescheduleServiceError) {}
}

/** YYYY-MM-DD of a Postgres DATE column (Prisma returns it as UTC midnight). */
const toDateString = (date: Date): string => date.toISOString().slice(0, 10);

type SlotRow = { id: string; venueId: string; date: Date; start: string };
const slotRef = (slot: SlotRow): SlotRef => ({
  venueId: slot.venueId,
  slotId: slot.id,
  date: toDateString(slot.date),
  start: slot.start,
});
const slotSelect = { id: true, venueId: true, date: true, start: true } as const;
const labelSelect = { date: true, start: true, venue: { select: { name: true } } } as const;
const label = (slot: { date: Date; start: string; venue: { name: string } }): SlotLabel => ({
  date: toDateString(slot.date),
  start: slot.start,
  venue: slot.venue.name,
});

/** Holds the game rows until the transaction ends, so score reports can't slip in. */
async function lockGames(tx: Prisma.TransactionClient, gameIds: string[]): Promise<void> {
  for (const gameId of [...gameIds].sort()) {
    await tx.$queryRaw`SELECT id FROM "Game" WHERE id = ${gameId} FOR UPDATE`;
  }
}

/**
 * The league's schedule as it is planned now, for the rules: every published game that isn't
 * cancelled at its slot, and every cancelled game that waits on an open proposal at that
 * proposal's target. Cancelled games with no open proposal have no slot.
 */
async function loadPlan(tx: Prisma.TransactionClient, leagueId: string) {
  const [divisions, games] = await Promise.all([
    tx.division.findMany({
      where: { leagueId },
      orderBy: { id: "asc" },
      select: {
        id: true,
        teams: {
          orderBy: { id: "asc" },
          select: { id: true, blackouts: { select: { date: true } } },
        },
      },
    }),
    tx.game.findMany({
      where: { leagueId, published: true },
      orderBy: { id: "asc" },
      select: {
        id: true,
        divisionId: true,
        homeTeamId: true,
        awayTeamId: true,
        status: true,
        timeSlot: { select: slotSelect },
        proposals: {
          where: { status: "PROPOSED" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { toSlot: { select: slotSelect } },
        },
      },
    }),
  ]);

  const scheduled: ScheduledGame[] = games.map((game) => {
    const planned =
      game.status === "CANCELLED" ? (game.proposals[0]?.toSlot ?? null) : game.timeSlot;
    return {
      id: game.id,
      divisionId: game.divisionId,
      homeTeamId: game.homeTeamId,
      awayTeamId: game.awayTeamId,
      slot: planned ? slotRef(planned) : null,
    };
  });
  const snapshot: ScheduleSnapshot = {
    divisions: divisions.map((d) => ({ id: d.id, teamIds: d.teams.map((t) => t.id) })),
    games: scheduled,
    blackouts: Object.fromEntries(
      divisions
        .flatMap((d) => d.teams)
        .map((t) => [t.id, t.blackouts.map((b) => toDateString(b.date))]),
    ),
  };
  return { snapshot, games };
}

/**
 * Slots a moved game may take: in the future, held by no game, not promised to an open
 * proposal, and not a slot some game was cancelled out of.
 */
async function loadFreeSlots(
  tx: Prisma.TransactionClient,
  leagueId: string,
  after: Date,
): Promise<SlotRef[]> {
  const slots = await tx.timeSlot.findMany({
    where: {
      leagueId,
      startsAt: { gt: after },
      game: { is: null },
      proposalsTo: { none: { status: "PROPOSED" } },
      proposalsFrom: { none: {} },
    },
    orderBy: { id: "asc" },
    select: slotSelect,
  });
  return slots.map(slotRef);
}

export function createRescheduleService({
  db,
  auth,
  now = () => new Date(),
  log = (entry) => console.info(JSON.stringify(entry)),
  testOnlyAfterSearch,
}: Deps): RescheduleService {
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

  /**
   * Shared by cancel and close: under the league lock, checks the league is published and
   * the affected games can be moved, asks the pure rescheduler for slots, then marks the
   * games CANCELLED and writes one PROPOSED proposal each. Nothing moves.
   */
  /** Logs a denied attempt (A09). The user ID is included when the caller is signed in. */
  async function denied(leagueId: string, error: AuthError): Promise<void> {
    const user = error.code === "FORBIDDEN" ? await auth.requireUser() : null;
    log({
      event: "reschedule.denied",
      leagueId,
      ...(user?.ok ? { userId: user.value.id } : {}),
      at: now().toISOString(),
    });
  }

  /**
   * Everything a cancel or closure reads, with the checks that refuse it. Run once without a
   * lock for the search, and again under the league lock to make sure nothing changed.
   */
  async function readProposalState(
    client: Prisma.TransactionClient,
    leagueId: string,
    at: Date,
    affectedIn: (client: Prisma.TransactionClient) => Promise<string[]>,
    closed: (slot: SlotRef) => boolean,
  ) {
    const league = await client.league.findUnique({
      where: { id: leagueId },
      select: { publishedAt: true },
    });
    if (!league) throw new Abort(FORBIDDEN);
    if (!league.publishedAt) throw new Abort({ code: "NOT_PUBLISHED" });

    const affectedIds = await affectedIn(client);
    if (affectedIds.length === 0) throw new Abort({ code: "NOTHING_TO_MOVE" });
    const affected = await client.game.findMany({
      where: { id: { in: affectedIds } },
      orderBy: { id: "asc" },
      select: {
        id: true,
        status: true,
        published: true,
        _count: { select: { scoreReports: true } },
      },
    });
    for (const game of affected) {
      if (!game.published) throw new Abort({ code: "NOT_PUBLISHED" });
      if (game.status !== "SCHEDULED") {
        throw new Abort({ code: "NOT_SCHEDULED", status: game.status });
      }
      if (game._count.scoreReports > 0) throw new Abort({ code: "HAS_SCORE_REPORT" });
    }

    const { snapshot } = await loadPlan(client, leagueId);
    const free = (await loadFreeSlots(client, leagueId, at)).filter((slot) => !closed(slot));
    return {
      affectedIds,
      snapshot,
      free,
      fingerprint: JSON.stringify([affectedIds, affected, snapshot, free]),
    };
  }

  /**
   * Shared by cancel and close, in three steps like generateSchedule: read and search without
   * a lock; then, in a short transaction under the league lock, read again and refuse with
   * STALE_INPUT if anything the search saw changed; then mark the games CANCELLED and write
   * one PROPOSED proposal each. Nothing moves.
   */
  async function propose(
    leagueId: string,
    userId: string,
    reasonText: string | undefined,
    kind: ProposalKind,
    affectedIn: (client: Prisma.TransactionClient) => Promise<string[]>,
    closed: (slot: SlotRef) => boolean,
  ): ServiceResult<{ proposals: CreatedProposal[] }> {
    const at = now();

    // 1. Read and search, no lock held.
    const state = await run(() => readProposalState(db, leagueId, at, affectedIn, closed));
    if (!state.ok) return state;
    const { affectedIds, snapshot, free, fingerprint } = state.value;
    const suggestion = suggestReschedule({
      ...snapshot,
      affectedGameIds: affectedIds,
      freeSlots: free,
      seed: seedFromString([...affectedIds].sort().join("|")),
    });
    if (!suggestion.ok) return suggestion;
    await testOnlyAfterSearch?.();

    // 2. Lock, re-check, write.
    const result = await run(() =>
      db.$transaction(async (tx) => {
        const locked = await lockLeague(tx, leagueId);
        if (!locked) throw new Abort(FORBIDDEN);
        await lockGames(tx, affectedIds);
        const current = await readProposalState(tx, leagueId, at, affectedIn, closed);
        if (current.fingerprint !== fingerprint) throw new Abort({ code: "STALE_INPUT" });

        const created: CreatedProposal[] = [];
        for (const move of suggestion.value) {
          const proposal = await tx.rescheduleProposal.create({
            data: {
              leagueId,
              gameId: move.gameId,
              fromSlotId: move.from?.slotId ?? null,
              toSlotId: move.to.slotId,
              reason: reasonText || null,
              createdById: userId,
            },
            select: { id: true },
          });
          created.push({ proposalId: proposal.id, gameId: move.gameId, toSlotId: move.to.slotId });
        }
        await tx.game.updateMany({
          where: { id: { in: affectedIds }, status: "SCHEDULED" },
          data: { status: "CANCELLED" },
        });
        return { proposals: created };
      }, TRANSACTION_OPTIONS),
    );
    if (!result.ok) return result;
    for (const proposal of result.value.proposals) {
      log({
        event: "reschedule.proposed",
        ...kind,
        leagueId,
        gameId: proposal.gameId,
        proposalId: proposal.proposalId,
        userId,
        at: at.toISOString(),
      });
    }
    return result;
  }

  async function cancelGame(input: unknown): ServiceResult<{ proposals: CreatedProposal[] }> {
    const parsed = cancelGameInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const { gameId } = parsed.data;

    const game = await db.game.findUnique({ where: { id: gameId }, select: { leagueId: true } });
    if (!game) return missingRow();
    const caller = await auth.requireRole(game.leagueId, "COORDINATOR");
    if (!caller.ok) {
      await denied(game.leagueId, caller.error);
      return caller;
    }

    return propose(
      game.leagueId,
      caller.value.user.id,
      parsed.data.reason,
      { kind: "cancel" },
      async () => [gameId],
      () => false,
    );
  }

  async function closeVenueForDay(input: unknown): ServiceResult<{ proposals: CreatedProposal[] }> {
    const parsed = closeVenueInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const { venueId, date } = parsed.data;

    const venue = await db.venue.findUnique({ where: { id: venueId }, select: { leagueId: true } });
    if (!venue) return missingRow();
    const caller = await auth.requireRole(venue.leagueId, "COORDINATOR");
    if (!caller.ok) {
      await denied(venue.leagueId, caller.error);
      return caller;
    }

    return propose(
      venue.leagueId,
      caller.value.user.id,
      parsed.data.reason,
      { kind: "close_venue", venueId, date },
      async (tx) => {
        // Every scheduled game at this venue that day. Cancelled ones are already off the
        // schedule and completed ones were played, so both are left alone.
        const games = await tx.game.findMany({
          where: {
            leagueId: venue.leagueId,
            published: true,
            status: "SCHEDULED",
            timeSlot: { venueId, date: new Date(`${date}T00:00:00Z`) },
          },
          orderBy: { id: "asc" },
          select: { id: true },
        });
        return games.map((g) => g.id);
      },
      (slot) => slot.venueId === venueId && slot.date === date,
    );
  }

  /** Loads a proposal and checks the caller coordinates its league. */
  async function asDecider(input: unknown) {
    const parsed = proposalInput.safeParse(input);
    if (!parsed.success) return err(INVALID_INPUT);
    const proposal = await db.rescheduleProposal.findUnique({
      where: { id: parsed.data.proposalId },
      select: { id: true, leagueId: true, gameId: true, toSlotId: true },
    });
    if (!proposal) return missingRow();
    const caller = await auth.requireRole(proposal.leagueId, "COORDINATOR");
    if (!caller.ok) {
      await denied(proposal.leagueId, caller.error);
      return caller;
    }
    return ok({ proposal, userId: caller.value.user.id });
  }

  /** Moves a PROPOSED proposal on, or aborts with its current status if another call won. */
  async function decide(
    tx: Prisma.TransactionClient,
    proposalId: string,
    status: "APPROVED" | "REJECTED",
    userId: string,
    at: Date,
  ): Promise<void> {
    const { count } = await tx.rescheduleProposal.updateMany({
      where: { id: proposalId, status: "PROPOSED" },
      data: { status, decidedById: userId, decidedAt: at },
    });
    if (count === 1) return;
    const current = await tx.rescheduleProposal.findUniqueOrThrow({
      where: { id: proposalId },
      select: { status: true },
    });
    if (current.status === "PROPOSED") throw new Error("proposal update lost without a winner");
    throw new Abort({ code: "NOT_PROPOSED", status: current.status });
  }

  async function approveProposal(
    input: unknown,
  ): ServiceResult<{ gameId: string; toSlotId: string }> {
    const decider = await asDecider(input);
    if (!decider.ok) return decider;
    const { proposal, userId } = decider.value;
    const at = now();

    const result = await run(() =>
      db.$transaction(async (tx) => {
        // Every write that assigns games to slots takes the league lock (see leagueLock.ts).
        const locked = await lockLeague(tx, proposal.leagueId);
        if (!locked) throw new Abort(FORBIDDEN);
        if (!locked.publishedAt) throw new Abort({ code: "NOT_PUBLISHED" });
        await lockGames(tx, [proposal.gameId]);

        const current = await tx.rescheduleProposal.findUniqueOrThrow({
          where: { id: proposal.id },
          select: { status: true },
        });
        if (current.status !== "PROPOSED") {
          throw new Abort({ code: "NOT_PROPOSED", status: current.status });
        }
        const game = await tx.game.findUniqueOrThrow({
          where: { id: proposal.gameId },
          select: { status: true, published: true },
        });
        if (!game.published) throw new Abort({ code: "NOT_PUBLISHED" });
        if (game.status !== "CANCELLED") throw new Abort({ code: "GAME_CHANGED" });

        const target = await tx.timeSlot.findUniqueOrThrow({
          where: { id: proposal.toSlotId },
          select: { ...slotSelect, startsAt: true, game: { select: { id: true } } },
        });
        if (target.game) throw new Abort({ code: "SLOT_TAKEN" });
        if (target.startsAt.getTime() <= at.getTime()) throw new Abort({ code: "SLOT_PASSED" });

        // The schedule as planned without this game, and with it in the proposed slot.
        const { snapshot } = await loadPlan(tx, proposal.leagueId);
        const place = (slot: SlotRef | null): ScheduleSnapshot => ({
          ...snapshot,
          games: snapshot.games.map((g) => (g.id === proposal.gameId ? { ...g, slot } : g)),
        });
        const problems = introducedProblems(place(null), place(slotRef(target)));
        if (problems.length > 0) throw new Abort({ code: "STALE_PROPOSAL", problems });

        await decide(tx, proposal.id, "APPROVED", userId, at);
        await tx.game.update({
          where: { id: proposal.gameId },
          data: { timeSlotId: proposal.toSlotId, status: "SCHEDULED" },
        });
        return { gameId: proposal.gameId, toSlotId: proposal.toSlotId };
      }, TRANSACTION_OPTIONS),
    );
    if (!result.ok) return result;
    log({
      event: "reschedule.approved",
      leagueId: proposal.leagueId,
      gameId: proposal.gameId,
      proposalId: proposal.id,
      userId,
      at: at.toISOString(),
    });
    return result;
  }

  async function rejectProposal(input: unknown): ServiceResult<{ gameId: string }> {
    const decider = await asDecider(input);
    if (!decider.ok) return decider;
    const { proposal, userId } = decider.value;
    const at = now();

    const result = await run(() =>
      db.$transaction(async (tx) => {
        const locked = await lockLeague(tx, proposal.leagueId);
        if (!locked) throw new Abort(FORBIDDEN);
        if (!locked.publishedAt) throw new Abort({ code: "NOT_PUBLISHED" });
        await lockGames(tx, [proposal.gameId]);
        await decide(tx, proposal.id, "REJECTED", userId, at);
        // With no open proposal left, the game stays cancelled and gives up its old slot.
        const open = await tx.rescheduleProposal.count({
          where: { gameId: proposal.gameId, status: "PROPOSED" },
        });
        if (open === 0) {
          await tx.game.updateMany({
            where: { id: proposal.gameId, status: "CANCELLED" },
            data: { timeSlotId: null },
          });
        }
        return { gameId: proposal.gameId };
      }, TRANSACTION_OPTIONS),
    );
    if (!result.ok) return result;
    log({
      event: "reschedule.rejected",
      leagueId: proposal.leagueId,
      gameId: proposal.gameId,
      proposalId: proposal.id,
      userId,
      at: at.toISOString(),
    });
    return result;
  }

  async function openProposals(leagueId: string): Promise<OpenProposal[]> {
    const rows = await db.rescheduleProposal.findMany({
      where: { leagueId, status: "PROPOSED" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        reason: true,
        createdAt: true,
        fromSlot: { select: labelSelect },
        toSlot: { select: labelSelect },
        game: {
          select: {
            id: true,
            homeTeam: { select: { name: true } },
            awayTeam: { select: { name: true } },
            division: { select: { name: true } },
          },
        },
      },
    });
    return rows.map((row) => ({
      proposalId: row.id,
      gameId: row.game.id,
      homeTeam: row.game.homeTeam.name,
      awayTeam: row.game.awayTeam.name,
      division: row.game.division.name,
      from: row.fromSlot ? label(row.fromSlot) : null,
      to: label(row.toSlot),
      reason: row.reason,
      createdAt: row.createdAt,
    }));
  }

  async function asCoordinatorOf(input: unknown): Promise<Result<string, RescheduleServiceError>> {
    const leagueId = id.safeParse(input);
    if (!leagueId.success) return err(INVALID_INPUT);
    const caller = await auth.requireRole(leagueId.data, "COORDINATOR");
    if (!caller.ok) return caller;
    return ok(leagueId.data);
  }

  async function listOpenProposals(input: unknown): ServiceResult<OpenProposal[]> {
    const leagueId = await asCoordinatorOf(input);
    if (!leagueId.ok) return leagueId;
    return ok(await openProposals(leagueId.value));
  }

  async function getRescheduleBoard(input: unknown): ServiceResult<RescheduleBoard> {
    const leagueId = await asCoordinatorOf(input);
    if (!leagueId.ok) return leagueId;

    const [games, venues, proposals] = await Promise.all([
      db.game.findMany({
        where: { leagueId: leagueId.value, published: true },
        select: {
          id: true,
          status: true,
          homeTeam: { select: { name: true } },
          awayTeam: { select: { name: true } },
          division: { select: { name: true } },
          timeSlot: { select: labelSelect },
          _count: { select: { scoreReports: true } },
        },
      }),
      db.venue.findMany({
        where: { leagueId: leagueId.value },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      openProposals(leagueId.value),
    ]);

    const board: BoardGame[] = games.map((game) => ({
      gameId: game.id,
      homeTeam: game.homeTeam.name,
      awayTeam: game.awayTeam.name,
      division: game.division.name,
      slot: game.timeSlot ? label(game.timeSlot) : null,
      status: game.status,
      cancellable: game.status === "SCHEDULED" && game._count.scoreReports === 0,
    }));
    board.sort(
      (a, b) =>
        (a.slot?.date ?? "9999").localeCompare(b.slot?.date ?? "9999") ||
        (a.slot?.start ?? "").localeCompare(b.slot?.start ?? "") ||
        (a.slot?.venue ?? "").localeCompare(b.slot?.venue ?? ""),
    );
    return ok({ games: board, venues, proposals });
  }

  return {
    cancelGame,
    closeVenueForDay,
    approveProposal,
    rejectProposal,
    listOpenProposals,
    getRescheduleBoard,
  };
}
