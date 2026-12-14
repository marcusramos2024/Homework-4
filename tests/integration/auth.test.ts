import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("auth helpers against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const leagueIds: string[] = [];
  let signedInAs: string | null = null;
  const ids = { leagueA: "", leagueB: "", divisionA: "", teamA1: "", teamA2: "", teamB1: "" };

  const identity: Identity = {
    currentClerkUserId: async () => signedInAs,
    profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
  };
  const auth = () => createAuth({ identity, store: prismaAuthStore(db) });
  const as = (name: string) => {
    signedInAs = clerk(name);
    return auth();
  };

  async function league(name: string) {
    const created = await db.league.create({
      data: {
        name: `${name} ${run}`,
        sport: "basketball",
        timeZone: "America/New_York",
        seasonStart: new Date("2027-01-10"),
        seasonEnd: new Date("2027-03-10"),
        divisions: { create: { name: "Open" } },
      },
      include: { divisions: true },
    });
    leagueIds.push(created.id);
    return { id: created.id, divisionId: created.divisions[0].id };
  }

  async function team(l: { id: string; divisionId: string }, name: string) {
    const t = await db.team.create({ data: { leagueId: l.id, divisionId: l.divisionId, name } });
    return t.id;
  }

  async function member(
    name: string,
    leagueId: string,
    role: "COORDINATOR" | "CAPTAIN" | "PLAYER",
    teamId: string | null = null,
  ) {
    const user = await db.user.upsert({
      where: { clerkId: clerk(name) },
      create: { clerkId: clerk(name) },
      update: {},
    });
    await db.membership.create({ data: { userId: user.id, leagueId, role, teamId } });
  }

  beforeAll(async () => {
    db = createTestDb();
    const a = await league("A");
    const b = await league("B");
    ids.leagueA = a.id;
    ids.leagueB = b.id;
    ids.divisionA = a.divisionId;
    ids.teamA1 = await team(a, "A1");
    ids.teamA2 = await team(a, "A2");
    ids.teamB1 = await team(b, "B1");

    await member("coordA", ids.leagueA, "COORDINATOR");
    await member("coordB", ids.leagueB, "COORDINATOR");
    await member("captainA1", ids.leagueA, "CAPTAIN", ids.teamA1);
    await member("captainA2", ids.leagueA, "CAPTAIN", ids.teamA2);
    await member("playerA1", ids.leagueA, "PLAYER", ids.teamA1);
    // One person, two leagues: coordinates B, captains a team in A.
    await member("mixed", ids.leagueB, "COORDINATOR");
    await member("mixed", ids.leagueA, "CAPTAIN", ids.teamA2);
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { id: { in: leagueIds } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  describe("requireUser", () => {
    it("rejects a signed-out caller", async () => {
      signedInAs = null;
      expect(await auth().requireUser()).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
    });

    it("creates exactly one User row on first sign-in, then reuses it", async () => {
      const first = await as("newcomer").requireUser();
      const second = await as("newcomer").requireUser();
      expect(first.ok && second.ok && first.value.id === second.value.id).toBe(true);

      const rows = await db.user.findMany({ where: { clerkId: clerk("newcomer") } });
      expect(rows).toHaveLength(1);
      expect(rows[0].email).toBe(`${clerk("newcomer")}@example.edu`);
    });

    it("does not create duplicates when first requests race", async () => {
      const results = await Promise.all([1, 2, 3].map(() => as("racer").requireUser()));
      expect(results.every((r) => r.ok)).toBe(true);
      expect(await db.user.count({ where: { clerkId: clerk("racer") } })).toBe(1);
    });
  });

  describe("requireRole", () => {
    it("allows the coordinator of the league", async () => {
      const result = await as("coordA").requireRole(ids.leagueA, "COORDINATOR");
      expect(result.ok && result.value.membership.leagueId).toBe(ids.leagueA);
    });

    it("rejects a user with no membership", async () => {
      expect(await as("stranger").requireRole(ids.leagueA, "COORDINATOR")).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("rejects a user with a different role in the league", async () => {
      expect((await as("captainA1").requireRole(ids.leagueA, "COORDINATOR")).ok).toBe(false);
      expect((await as("playerA1").requireRole(ids.leagueA, "CAPTAIN")).ok).toBe(false);
    });

    it("rejects a coordinator of a different league", async () => {
      expect((await as("coordB").requireRole(ids.leagueA, "COORDINATOR")).ok).toBe(false);
    });

    it("keeps roles per league for a user who is in two leagues", async () => {
      expect((await as("mixed").requireRole(ids.leagueB, "COORDINATOR")).ok).toBe(true);
      expect((await as("mixed").requireRole(ids.leagueA, "CAPTAIN")).ok).toBe(true);
      expect((await as("mixed").requireRole(ids.leagueA, "COORDINATOR")).ok).toBe(false);
    });
  });

  describe("requireCaptainOf", () => {
    it("allows the captain of the team", async () => {
      const result = await as("captainA1").requireCaptainOf(ids.teamA1);
      expect(result.ok && result.value.membership.teamId).toBe(ids.teamA1);
    });

    it("rejects a captain of another team", async () => {
      expect((await as("captainA2").requireCaptainOf(ids.teamA1)).ok).toBe(false);
    });

    it("rejects a player on the same team", async () => {
      expect((await as("playerA1").requireCaptainOf(ids.teamA1)).ok).toBe(false);
    });

    it("rejects the league's coordinator", async () => {
      expect((await as("coordA").requireCaptainOf(ids.teamA1)).ok).toBe(false);
    });
  });

  describe("schema", () => {
    it("refuses a membership whose team belongs to another league", async () => {
      const user = await db.user.create({ data: { clerkId: clerk("crossLeague") } });
      await expect(
        db.membership.create({
          data: { userId: user.id, leagueId: ids.leagueA, role: "CAPTAIN", teamId: ids.teamB1 },
        }),
      ).rejects.toThrow();
    });

    it("refuses a game placed in another league's time slot", async () => {
      const venueB = await db.venue.create({ data: { leagueId: ids.leagueB, name: `Gym ${run}` } });
      const slotB = await db.timeSlot.create({
        data: {
          leagueId: ids.leagueB,
          venueId: venueB.id,
          date: new Date("2027-01-15"),
          start: "19:00",
          durationMinutes: 60,
          startsAt: new Date("2027-01-16T00:00:00Z"),
        },
      });
      await expect(
        db.game.create({
          data: {
            leagueId: ids.leagueA,
            divisionId: ids.divisionA,
            homeTeamId: ids.teamA1,
            awayTeamId: ids.teamA2,
            timeSlotId: slotB.id,
            round: 1,
          },
        }),
      ).rejects.toThrow();
    });
  });
});
