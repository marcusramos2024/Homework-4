import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createPublicRead } from "@/server/publicReadService";
import { createRescheduleService, type RescheduleLogEntry } from "@/server/rescheduleService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)(
  "cancel, close venue and reschedule (US-4) against the database",
  () => {
    let db: PrismaClient;
    const run = uniqueSuffix();
    const clerk = (name: string) => `clerk_${name}_${run}`;
    const leagueIds: string[] = [];
    const logs: RescheduleLogEntry[] = [];
    const userIds = new Map<string, string>();
    const NOW = new Date("2027-01-01T12:00:00Z");
    let otherLeagueId = "";
    let leagueCount = 0;

    /** A service acting as `name` (or signed out). Each has its own identity, so calls can overlap. */
    const as = (name: string | null, testOnlyAfterSearch?: () => Promise<void>) => {
      const identity: Identity = {
        currentClerkUserId: async () => (name === null ? null : clerk(name)),
        profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
      };
      return createRescheduleService({
        db,
        auth: createAuth({ identity, store: prismaAuthStore(db) }),
        now: () => NOW,
        log: (entry) => logs.push(entry),
        testOnlyAfterSearch,
      });
    };

    async function user(name: string): Promise<string> {
      const row = await db.user.upsert({
        where: { clerkId: clerk(name) },
        create: { clerkId: clerk(name), email: `${name}_${run}@example.edu`, displayName: name },
        update: {},
      });
      userIds.set(name, row.id);
      return row.id;
    }

    async function member(
      name: string,
      leagueId: string,
      role: "COORDINATOR" | "CAPTAIN" | "PLAYER",
      teamId: string | null = null,
    ) {
      await db.membership.create({ data: { userId: await user(name), leagueId, role, teamId } });
    }

    const day = (n: number) => `2027-01-${String(n).padStart(2, "0")}`;

    type League = {
      id: string;
      venues: { v1: string; v2: string };
      teams: Record<"a" | "b" | "c" | "d", string>;
      /** Game IDs by pairing: ab, cd, ac, bd, ad, bc. */
      games: Record<string, string>;
      slot: (venue: "v1" | "v2", date: string) => Promise<string>;
    };

    /**
     * A fresh published league in UTC: teams a-d, venues V1 and V2 with a 19:00 slot every day
     * from Jan 4 to Jan 31 (or only on the game days, with `spare: false`), and a single round
     * robin on Jan 4 (a-b V1, c-d V2), Jan 7 (a-c V1, b-d V2) and Jan 10 (a-d V1, b-c V2).
     * Its coordinator is "coord", team a's captain "capA" and player "playerA".
     */
    async function league({
      spare = true,
      published = true,
    }: { spare?: boolean; published?: boolean } = {}): Promise<League> {
      const n = leagueCount++;
      const created = await db.league.create({
        data: {
          name: `Reschedule ${n} ${run}`,
          sport: "soccer",
          timeZone: "UTC",
          seasonStart: new Date("2027-01-04"),
          seasonEnd: new Date("2027-01-31"),
          publishedAt: published ? new Date("2026-12-20T00:00:00Z") : null,
          divisions: { create: { name: "Open" } },
          venues: { create: [{ name: "V1" }, { name: "V2" }] },
        },
        include: { divisions: true, venues: { orderBy: { name: "asc" } } },
      });
      leagueIds.push(created.id);
      const divisionId = created.divisions[0].id;
      const venues = { v1: created.venues[0].id, v2: created.venues[1].id };
      const teams = {} as League["teams"];
      for (const t of ["a", "b", "c", "d"] as const) {
        teams[t] = (
          await db.team.create({ data: { leagueId: created.id, divisionId, name: `Team ${t}` } })
        ).id;
      }
      const days = spare ? Array.from({ length: 28 }, (_, i) => 4 + i) : [4, 7, 10];
      await db.timeSlot.createMany({
        data: (["v1", "v2"] as const).flatMap((v) =>
          days.map((d) => ({
            leagueId: created.id,
            venueId: venues[v],
            date: new Date(`${day(d)}T00:00:00Z`),
            start: "19:00",
            durationMinutes: 60,
            startsAt: new Date(`${day(d)}T19:00:00Z`),
          })),
        ),
      });
      const slot = async (venue: "v1" | "v2", date: string) =>
        (
          await db.timeSlot.findUniqueOrThrow({
            where: {
              venueId_date_start: {
                venueId: venues[venue],
                date: new Date(`${date}T00:00:00Z`),
                start: "19:00",
              },
            },
          })
        ).id;
      const plan = [
        ["ab", "a", "b", "v1", 4, 1],
        ["cd", "c", "d", "v2", 4, 1],
        ["ac", "a", "c", "v1", 7, 2],
        ["bd", "b", "d", "v2", 7, 2],
        ["ad", "a", "d", "v1", 10, 3],
        ["bc", "b", "c", "v2", 10, 3],
      ] as const;
      const games: Record<string, string> = {};
      for (const [key, home, away, venue, d, round] of plan) {
        const game = await db.game.create({
          data: {
            leagueId: created.id,
            divisionId,
            homeTeamId: teams[home],
            awayTeamId: teams[away],
            timeSlotId: await slot(venue, day(d)),
            round,
            published,
          },
        });
        games[key] = game.id;
      }
      await member("coord", created.id, "COORDINATOR");
      await member("capA", created.id, "CAPTAIN", teams.a);
      await member("playerA", created.id, "PLAYER", teams.a);
      return { id: created.id, venues, teams, games, slot };
    }

    /** Every game's slot and status, to compare before and after. */
    const snapshot = (leagueId: string) =>
      db.game.findMany({
        where: { leagueId },
        orderBy: { id: "asc" },
        select: { id: true, timeSlotId: true, status: true },
      });
    const proposalsOf = (leagueId: string) =>
      db.rescheduleProposal.findMany({ where: { leagueId }, orderBy: { id: "asc" } });
    const gameRow = (id: string) =>
      db.game.findUniqueOrThrow({ where: { id }, select: { timeSlotId: true, status: true } });
    const slotRow = (id: string) =>
      db.timeSlot.findUniqueOrThrow({ where: { id }, select: { venueId: true, date: true } });

    /** Cancels a game as the coordinator and returns its one proposal. */
    async function cancelled(target: League, key = "ab") {
      const result = await as("coord").cancelGame({ gameId: target.games[key], reason: "rain" });
      if (!result.ok) throw new Error(`cancel failed: ${result.error.code}`);
      const [proposal] = result.value.proposals;
      return proposal;
    }

    beforeAll(async () => {
      db = createTestDb();
      const other = await db.league.create({
        data: {
          name: `Other ${run}`,
          sport: "soccer",
          timeZone: "UTC",
          seasonStart: new Date("2027-01-04"),
          seasonEnd: new Date("2027-01-31"),
        },
      });
      leagueIds.push(other.id);
      otherLeagueId = other.id;
      await member("coordOther", otherLeagueId, "COORDINATOR");
      await user("outsider");
    });

    afterAll(async () => {
      await db.league.deleteMany({ where: { id: { in: leagueIds } } });
      await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
      await db.$disconnect();
    });

    describe("cancelGame", () => {
      it("proposes a new slot for the cancelled game and moves nothing yet", async () => {
        const target = await league();
        const before = await snapshot(target.id);
        const result = await as("coord").cancelGame({ gameId: target.games.ab, reason: "rain" });
        if (!result.ok) throw new Error(result.error.code);

        expect(result.value.proposals).toHaveLength(1);
        const [proposal] = await proposalsOf(target.id);
        expect(proposal).toMatchObject({
          gameId: target.games.ab,
          fromSlotId: await target.slot("v1", day(4)),
          status: "PROPOSED",
          reason: "rain",
          createdById: userIds.get("coord"),
          decidedById: null,
          decidedAt: null,
        });
        // a and b play on Jan 7 and 10, so Jan 5 is the first day that keeps every rule.
        expect((await slotRow(proposal.toSlotId)).date.toISOString().slice(0, 10)).toBe(day(5));

        // The game is marked cancelled but keeps its slot until a coordinator approves.
        const after = await snapshot(target.id);
        expect(after).toEqual(
          before.map((g) => (g.id === target.games.ab ? { ...g, status: "CANCELLED" } : g)),
        );
        expect(logs).toContainEqual({
          event: "reschedule.proposed",
          kind: "cancel",
          leagueId: target.id,
          gameId: target.games.ab,
          proposalId: proposal.id,
          userId: userIds.get("coord"),
          at: NOW.toISOString(),
        });
      });

      it("refuses an unpublished league, a game that isn't scheduled, and one with a score", async () => {
        const draft = await league({ published: false });
        expect(await as("coord").cancelGame({ gameId: draft.games.ab })).toEqual({
          ok: false,
          error: { code: "NOT_PUBLISHED" },
        });

        const target = await league();
        await cancelled(target, "ab");
        expect(await as("coord").cancelGame({ gameId: target.games.ab })).toEqual({
          ok: false,
          error: { code: "NOT_SCHEDULED", status: "CANCELLED" },
        });

        await db.scoreReport.create({
          data: {
            leagueId: target.id,
            gameId: target.games.cd,
            reportingTeamId: target.teams.c,
            reportedById: userIds.get("capA") as string,
            homeScore: 1,
            awayScore: 0,
          },
        });
        expect(await as("coord").cancelGame({ gameId: target.games.cd })).toEqual({
          ok: false,
          error: { code: "HAS_SCORE_REPORT" },
        });
        expect(await proposalsOf(draft.id)).toHaveLength(0);
        expect(await proposalsOf(target.id)).toHaveLength(1);
      });

      it("returns the unmet rules and writes nothing when no slot fits", async () => {
        const target = await league({ spare: false });
        const before = await snapshot(target.id);
        const result = await as("coord").cancelGame({ gameId: target.games.ab });
        expect(result).toMatchObject({
          ok: false,
          error: { code: "NO_VALID_RESCHEDULE", unsatisfied: ["ENOUGH_SLOTS"] },
        });
        expect(await snapshot(target.id)).toEqual(before);
        expect(await proposalsOf(target.id)).toHaveLength(0);
      });

      it("searches before locking, and refuses with STALE_INPUT if the league changed meanwhile", async () => {
        const target = await league();
        const before = await snapshot(target.id);
        const result = await as("coord", async () => {
          // A blackout lands on Jan 5, the day the search picked, before the write.
          await db.blackout.create({ data: { teamId: target.teams.b, date: new Date(day(5)) } });
        }).cancelGame({ gameId: target.games.ab });
        expect(result).toEqual({ ok: false, error: { code: "STALE_INPUT" } });
        expect(await snapshot(target.id)).toEqual(before);
        expect(await proposalsOf(target.id)).toHaveLength(0);
      });

      it("rejects bad input before reading anything", async () => {
        for (const input of [{}, { gameId: "" }, { gameId: "x".repeat(65) }, "nope"]) {
          expect(await as("coord").cancelGame(input)).toEqual({
            ok: false,
            error: { code: "INVALID_INPUT" },
          });
        }
        expect(
          await as("coord").cancelGame({ gameId: "some-game", reason: "x".repeat(501) }),
        ).toEqual({ ok: false, error: { code: "INVALID_INPUT" } });
      });
    });

    describe("closeVenueForDay", () => {
      it("proposes new slots for every game at that venue that day, off the closed venue-day", async () => {
        const target = await league();
        const result = await as("coord").closeVenueForDay({
          venueId: target.venues.v1,
          date: day(7),
          reason: "tournament",
        });
        if (!result.ok) throw new Error(result.error.code);

        const proposals = await proposalsOf(target.id);
        expect(proposals.map((p) => p.gameId)).toEqual([target.games.ac]);
        const to = await slotRow(proposals[0].toSlotId);
        expect(to.venueId === target.venues.v1 && to.date.toISOString().startsWith(day(7))).toBe(
          false,
        );
        expect(proposals[0].reason).toBe("tournament");
        // b-d at V2 that day is untouched.
        expect(await gameRow(target.games.bd)).toEqual({
          timeSlotId: await target.slot("v2", day(7)),
          status: "SCHEDULED",
        });
        expect(await gameRow(target.games.ac)).toEqual({
          timeSlotId: await target.slot("v1", day(7)),
          status: "CANCELLED",
        });
      });

      it("logs each closure proposal with the venue and date", async () => {
        const target = await league();
        const result = await as("coord").closeVenueForDay({
          venueId: target.venues.v2,
          date: day(10),
        });
        if (!result.ok) throw new Error(result.error.code);
        expect(logs).toContainEqual({
          event: "reschedule.proposed",
          kind: "close_venue",
          venueId: target.venues.v2,
          date: day(10),
          leagueId: target.id,
          gameId: target.games.bc,
          proposalId: result.value.proposals[0].proposalId,
          userId: userIds.get("coord"),
          at: NOW.toISOString(),
        });
      });

      it("skips completed games at the closed venue-day instead of failing", async () => {
        const target = await league();
        await db.game.update({ where: { id: target.games.ab }, data: { status: "COMPLETED" } });
        expect(
          await as("coord").closeVenueForDay({ venueId: target.venues.v1, date: day(4) }),
        ).toEqual({ ok: false, error: { code: "NOTHING_TO_MOVE" } });
        expect(await gameRow(target.games.ab)).toEqual({
          timeSlotId: await target.slot("v1", day(4)),
          status: "COMPLETED",
        });
        expect(await proposalsOf(target.id)).toHaveLength(0);
      });

      it("says when there is nothing to move", async () => {
        const target = await league();
        expect(
          await as("coord").closeVenueForDay({ venueId: target.venues.v1, date: day(5) }),
        ).toEqual({ ok: false, error: { code: "NOTHING_TO_MOVE" } });
      });

      it("rejects a malformed or impossible date", async () => {
        const target = await league();
        for (const date of ["2027-1-7", "2027-02-30", "", "tomorrow"]) {
          expect(await as("coord").closeVenueForDay({ venueId: target.venues.v1, date })).toEqual({
            ok: false,
            error: { code: "INVALID_INPUT" },
          });
        }
      });
    });

    describe("approveProposal", () => {
      it("moves only the proposed game, records who approved and when, and logs it", async () => {
        const target = await league();
        const before = await snapshot(target.id);
        const proposal = await cancelled(target);
        const result = await as("coord").approveProposal({ proposalId: proposal.proposalId });
        expect(result.ok).toBe(true);

        const row = await db.rescheduleProposal.findUniqueOrThrow({
          where: { id: proposal.proposalId },
        });
        expect(row).toMatchObject({
          status: "APPROVED",
          decidedById: userIds.get("coord"),
          decidedAt: NOW,
        });
        expect(await snapshot(target.id)).toEqual(
          before.map((g) =>
            g.id === target.games.ab ? { ...g, timeSlotId: row.toSlotId, status: "SCHEDULED" } : g,
          ),
        );
        expect(logs).toContainEqual({
          event: "reschedule.approved",
          leagueId: target.id,
          gameId: target.games.ab,
          proposalId: proposal.proposalId,
          userId: userIds.get("coord"),
          at: NOW.toISOString(),
        });
        expect(JSON.stringify(logs)).not.toContain("@example.edu");
      });

      it("approves each game of a closed venue-day on its own", async () => {
        const target = await league();
        await as("coord").closeVenueForDay({ venueId: target.venues.v1, date: day(4) });
        await as("coord").closeVenueForDay({ venueId: target.venues.v2, date: day(4) });
        const proposals = await proposalsOf(target.id);
        expect(proposals).toHaveLength(2);
        for (const p of proposals) {
          expect((await as("coord").approveProposal({ proposalId: p.id })).ok).toBe(true);
        }
        const games = await snapshot(target.id);
        expect(games.every((g) => g.status === "SCHEDULED")).toBe(true);
        expect(new Set(games.map((g) => g.timeSlotId)).size).toBe(6);
      });

      it("fails cleanly if the target slot was taken in the meantime", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        // Another game ends up in the proposed slot (here written directly).
        await db.game.update({
          where: { id: target.games.ad },
          data: { timeSlotId: proposal.toSlotId },
        });
        expect(await as("coord").approveProposal({ proposalId: proposal.proposalId })).toEqual({
          ok: false,
          error: { code: "SLOT_TAKEN" },
        });
        expect(
          await db.rescheduleProposal.findUniqueOrThrow({ where: { id: proposal.proposalId } }),
        ).toMatchObject({ status: "PROPOSED", decidedById: null });
        expect(await gameRow(target.games.ab)).toEqual({
          timeSlotId: await target.slot("v1", day(4)),
          status: "CANCELLED",
        });
      });

      it("refuses a proposal whose slot has already started", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        const late = createRescheduleService({
          db,
          auth: createAuth({
            identity: {
              currentClerkUserId: async () => clerk("coord"),
              profile: async () => ({ email: null, displayName: null }),
            },
            store: prismaAuthStore(db),
          }),
          now: () => new Date(`${day(6)}T00:00:00Z`),
          log: () => {},
        });
        expect(await late.approveProposal({ proposalId: proposal.proposalId })).toEqual({
          ok: false,
          error: { code: "SLOT_PASSED" },
        });
      });

      it("re-checks the rules: a blackout added since the proposal blocks it", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        await db.blackout.create({ data: { teamId: target.teams.a, date: new Date(`${day(5)}`) } });
        expect(await as("coord").approveProposal({ proposalId: proposal.proposalId })).toEqual({
          ok: false,
          error: { code: "STALE_PROPOSAL", problems: ["NO_BLACKOUT_DATES"] },
        });
        expect((await gameRow(target.games.ab)).status).toBe("CANCELLED");
      });

      it("refuses to approve or reject once the league or the game is unpublished", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        await db.game.update({ where: { id: target.games.ab }, data: { published: false } });
        expect(await as("coord").approveProposal({ proposalId: proposal.proposalId })).toEqual({
          ok: false,
          error: { code: "NOT_PUBLISHED" },
        });
        await db.league.update({ where: { id: target.id }, data: { publishedAt: null } });
        for (const call of ["approveProposal", "rejectProposal"] as const) {
          expect(await as("coord")[call]({ proposalId: proposal.proposalId })).toEqual({
            ok: false,
            error: { code: "NOT_PUBLISHED" },
          });
        }
        expect(
          await db.rescheduleProposal.findUniqueOrThrow({ where: { id: proposal.proposalId } }),
        ).toMatchObject({ status: "PROPOSED", decidedById: null });
      });

      it("decides a proposal once: a second approve or a reject after it fails", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        await as("coord").approveProposal({ proposalId: proposal.proposalId });
        expect(await as("coord").approveProposal({ proposalId: proposal.proposalId })).toEqual({
          ok: false,
          error: { code: "NOT_PROPOSED", status: "APPROVED" },
        });
        expect(await as("coord").rejectProposal({ proposalId: proposal.proposalId })).toEqual({
          ok: false,
          error: { code: "NOT_PROPOSED", status: "APPROVED" },
        });
      });

      it("lets only one of a simultaneous approve and reject win", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        const [approved, rejected] = await Promise.all([
          as("coord").approveProposal({ proposalId: proposal.proposalId }),
          as("coord").rejectProposal({ proposalId: proposal.proposalId }),
        ]);
        expect([approved.ok, rejected.ok].filter(Boolean)).toHaveLength(1);
        const game = await gameRow(target.games.ab);
        if (approved.ok)
          expect(game).toEqual({ timeSlotId: proposal.toSlotId, status: "SCHEDULED" });
        else expect(game).toEqual({ timeSlotId: null, status: "CANCELLED" });
      });
    });

    describe("rejectProposal", () => {
      it("rejects, leaves the game cancelled with no slot, and logs it", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        expect((await as("coord").rejectProposal({ proposalId: proposal.proposalId })).ok).toBe(
          true,
        );
        expect(
          await db.rescheduleProposal.findUniqueOrThrow({ where: { id: proposal.proposalId } }),
        ).toMatchObject({ status: "REJECTED", decidedById: userIds.get("coord"), decidedAt: NOW });
        expect(await gameRow(target.games.ab)).toEqual({ timeSlotId: null, status: "CANCELLED" });
        expect(logs).toContainEqual({
          event: "reschedule.rejected",
          leagueId: target.id,
          gameId: target.games.ab,
          proposalId: proposal.proposalId,
          userId: userIds.get("coord"),
          at: NOW.toISOString(),
        });
      });
    });

    describe("access", () => {
      const denied = [
        ["capA", "FORBIDDEN"],
        ["playerA", "FORBIDDEN"],
        ["coordOther", "FORBIDDEN"],
        ["outsider", "FORBIDDEN"],
        [null, "UNAUTHENTICATED"],
      ] as const;

      it.each(denied)("refuses %s on cancel and close, and writes nothing", async (name, code) => {
        const target = await league();
        const before = await snapshot(target.id);
        expect(await as(name).cancelGame({ gameId: target.games.ab })).toEqual({
          ok: false,
          error: { code },
        });
        expect(
          await as(name).closeVenueForDay({ venueId: target.venues.v1, date: day(4) }),
        ).toEqual({ ok: false, error: { code } });
        expect(await snapshot(target.id)).toEqual(before);
        expect(await proposalsOf(target.id)).toHaveLength(0);
      });

      it.each(denied)(
        "refuses %s on approve and reject, and writes nothing",
        async (name, code) => {
          const target = await league();
          const proposal = await cancelled(target);
          const before = await snapshot(target.id);
          expect(await as(name).approveProposal({ proposalId: proposal.proposalId })).toEqual({
            ok: false,
            error: { code },
          });
          expect(await as(name).rejectProposal({ proposalId: proposal.proposalId })).toEqual({
            ok: false,
            error: { code },
          });
          expect(await snapshot(target.id)).toEqual(before);
          expect(
            await db.rescheduleProposal.findUniqueOrThrow({ where: { id: proposal.proposalId } }),
          ).toMatchObject({ status: "PROPOSED", decidedById: null, decidedAt: null });
        },
      );

      it.each(denied)("logs a denied cancel by %s with the league and time", async (name) => {
        const target = await league();
        await as(name).cancelGame({ gameId: target.games.ab });
        const entry = logs.find((e) => e.event === "reschedule.denied" && e.leagueId === target.id);
        expect(entry).toEqual({
          event: "reschedule.denied",
          leagueId: target.id,
          ...(name === null ? {} : { userId: userIds.get(name) }),
          at: NOW.toISOString(),
        });
      });

      it.each(denied)("hides open proposals from %s", async (name, code) => {
        const target = await league();
        await cancelled(target);
        expect(await as(name).listOpenProposals(target.id)).toEqual({ ok: false, error: { code } });
      });

      it("answers unknown games, venues and proposals like ones in another league", async () => {
        expect(await as("coord").cancelGame({ gameId: "missing" })).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
        expect(await as("coord").closeVenueForDay({ venueId: "missing", date: day(4) })).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
        expect(await as(null).approveProposal({ proposalId: "missing" })).toEqual({
          ok: false,
          error: { code: "UNAUTHENTICATED" },
        });
      });
    });

    describe("reads", () => {
      it("lists open proposals for the coordinator, from and to, with no emails", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        const result = await as("coord").listOpenProposals(target.id);
        if (!result.ok) throw new Error(result.error.code);
        expect(result.value).toEqual([
          {
            proposalId: proposal.proposalId,
            gameId: target.games.ab,
            homeTeam: "Team a",
            awayTeam: "Team b",
            division: "Open",
            from: { date: day(4), start: "19:00", venue: "V1" },
            to: { date: day(5), start: "19:00", venue: expect.stringMatching(/^V[12]$/) },
            reason: "rain",
            createdAt: expect.any(Date),
          },
        ]);
        expect(JSON.stringify(result.value)).not.toContain("@example.edu");
      });

      it("gives the coordinator the board: games with what can be cancelled, venues, proposals", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        const result = await as("coord").getRescheduleBoard(target.id);
        if (!result.ok) throw new Error(result.error.code);
        const { games, venues, proposals } = result.value;
        expect(venues.map((v) => v.name)).toEqual(["V1", "V2"]);
        expect(proposals.map((p) => p.proposalId)).toEqual([proposal.proposalId]);
        expect(games).toHaveLength(6);
        expect(games[0]).toEqual({
          gameId: target.games.ab,
          homeTeam: "Team a",
          awayTeam: "Team b",
          division: "Open",
          slot: { date: day(4), start: "19:00", venue: "V1" },
          status: "CANCELLED",
          cancellable: false,
        });
        expect(games.filter((g) => g.cancellable)).toHaveLength(5);
        expect(JSON.stringify(result.value)).not.toContain("@example.edu");
      });

      it.each([
        ["capA", "FORBIDDEN"],
        ["coordOther", "FORBIDDEN"],
        [null, "UNAUTHENTICATED"],
      ] as const)("hides the board from %s", async (name, code) => {
        const target = await league();
        expect(await as(name).getRescheduleBoard(target.id)).toEqual({
          ok: false,
          error: { code },
        });
      });

      it("keeps proposals out of the public schedule; only approved moves show", async () => {
        const target = await league();
        const proposal = await cancelled(target);
        const read = createPublicRead(db);

        const pending = await read.getPublishedSchedule(target.id);
        const game = pending?.games.find((g) => g.id === target.games.ab);
        expect(game).toMatchObject({ date: day(4), status: "CANCELLED" });
        const text = JSON.stringify(pending);
        expect(text).not.toContain(proposal.proposalId);
        expect(text).not.toContain("rain");
        expect(text).not.toContain(day(5));

        await as("coord").approveProposal({ proposalId: proposal.proposalId });
        const approved = await read.getPublishedSchedule(target.id);
        expect(approved?.games.find((g) => g.id === target.games.ab)).toMatchObject({
          date: day(5),
          status: "SCHEDULED",
        });
        expect(JSON.stringify(approved)).not.toContain(proposal.proposalId);
      });
    });
  },
);
