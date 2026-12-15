import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createLeagueService, type LeagueService } from "@/server/leagueService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("league setup service (US-1)", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  let signedInAs: string | null = null;
  const ids = {
    leagueA: "",
    leagueB: "",
    divisionA: "",
    divisionB: "",
    teamA1: "",
    venueA: "",
    slotA: "",
    venueB: "",
  };

  const identity: Identity = {
    currentClerkUserId: async () => signedInAs,
    profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
  };
  const service = (): LeagueService =>
    createLeagueService({ auth: createAuth({ identity, store: prismaAuthStore(db) }), db });
  const as = (name: string | null): LeagueService => {
    signedInAs = name === null ? null : clerk(name);
    return service();
  };

  const basics = {
    name: `Spring Basketball ${run}`,
    sport: "Basketball",
    seasonStart: "2027-01-18",
    seasonEnd: "2027-03-26",
    timeZone: "America/New_York",
  };

  async function league(name: string) {
    const created = await db.league.create({
      data: {
        name: `${name} ${run}`,
        sport: "basketball",
        timeZone: "America/New_York",
        seasonStart: new Date("2027-01-18"),
        seasonEnd: new Date("2027-03-26"),
        divisions: { create: { name: "Open" } },
        venues: { create: { name: "Marino" } },
      },
      include: { divisions: true, venues: true },
    });
    return { id: created.id, divisionId: created.divisions[0].id, venueId: created.venues[0].id };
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

  /** Everything US-1 lets a coordinator change in a league, to check nothing was saved. */
  async function snapshot(leagueId: string) {
    return db.league.findUniqueOrThrow({
      where: { id: leagueId },
      select: {
        name: true,
        sport: true,
        seasonStart: true,
        seasonEnd: true,
        timeZone: true,
        divisions: { select: { id: true, name: true }, orderBy: { id: "asc" } },
        teams: { select: { id: true, name: true }, orderBy: { id: "asc" } },
        venues: {
          select: {
            id: true,
            name: true,
            slots: {
              select: { id: true, date: true, start: true, durationMinutes: true },
              orderBy: { id: "asc" },
            },
          },
          orderBy: { id: "asc" },
        },
      },
    });
  }

  const leagueCount = () => db.league.count({ where: { name: { endsWith: run } } });

  beforeAll(async () => {
    db = createTestDb();
    const a = await league("A");
    const b = await league("B");
    ids.leagueA = a.id;
    ids.leagueB = b.id;
    ids.divisionA = a.divisionId;
    ids.divisionB = b.divisionId;
    ids.venueA = a.venueId;
    ids.venueB = b.venueId;
    ids.teamA1 = (
      await db.team.create({ data: { leagueId: a.id, divisionId: a.divisionId, name: "A1" } })
    ).id;
    ids.slotA = (
      await db.timeSlot.create({
        data: {
          leagueId: a.id,
          venueId: a.venueId,
          date: new Date("2027-01-20"),
          start: "19:00",
          durationMinutes: 60,
          startsAt: new Date("2027-01-21T00:00:00Z"),
        },
      })
    ).id;

    await member("coordA", ids.leagueA, "COORDINATOR");
    await member("coordB", ids.leagueB, "COORDINATOR");
    await member("captainA1", ids.leagueA, "CAPTAIN", ids.teamA1);
    await member("playerA1", ids.leagueA, "PLAYER", ids.teamA1);
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { name: { endsWith: run } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  describe("createLeague", () => {
    it("creates the league, its divisions and a coordinator membership for the caller", async () => {
      const result = await as("founder").createLeague({ ...basics, divisions: ["Open", "Rec"] });
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const created = await db.league.findUniqueOrThrow({
        where: { id: result.value.id },
        include: { divisions: true, memberships: { include: { user: true } } },
      });
      expect(created.name).toBe(basics.name);
      expect(created.timeZone).toBe("America/New_York");
      expect(created.seasonStart.toISOString().slice(0, 10)).toBe("2027-01-18");
      expect(created.divisions.map((d) => d.name).sort()).toEqual(["Open", "Rec"]);
      expect(created.memberships).toHaveLength(1);
      expect(created.memberships[0]).toMatchObject({ role: "COORDINATOR", teamId: null });
      expect(created.memberships[0].user.clerkId).toBe(clerk("founder"));
      // A09: the grant is recorded with who granted it.
      expect(created.memberships[0].grantedById).toBe(created.memberships[0].userId);
      expect(created.memberships[0].grantedAt).not.toBeNull();
    });

    it("rejects a signed-out user and saves nothing", async () => {
      const before = await leagueCount();
      expect(await as(null).createLeague({ ...basics, divisions: ["Open"] })).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      expect(await leagueCount()).toBe(before);
    });

    it("requires one or more divisions", async () => {
      const before = await leagueCount();
      const result = await as("founder").createLeague({ ...basics, divisions: [] });
      expect(result.ok || result.error.code).toBe("INVALID");
      expect(await leagueCount()).toBe(before);
    });

    it("rejects a season that ends before it starts", async () => {
      const result = await as("founder").createLeague({
        ...basics,
        seasonStart: "2027-03-01",
        seasonEnd: "2027-02-01",
        divisions: ["Open"],
      });
      expect(result).toEqual({
        ok: false,
        error: {
          code: "INVALID",
          problems: [
            { code: "SEASON_END_BEFORE_START", seasonStart: "2027-03-01", seasonEnd: "2027-02-01" },
          ],
        },
      });
    });
  });

  describe("coordinator edits", () => {
    it("adds and renames a division", async () => {
      const added = await as("coordA").addDivision(ids.leagueA, { name: "Competitive" });
      expect(added.ok).toBe(true);
      if (!added.ok) return;
      expect(await as("coordA").renameDivision(added.value.id, { name: "Comp" })).toEqual({
        ok: true,
        value: { id: added.value.id },
      });
      const row = await db.division.findUniqueOrThrow({ where: { id: added.value.id } });
      expect(row).toMatchObject({ leagueId: ids.leagueA, name: "Comp" });
    });

    it("reports a duplicate division name as invalid input", async () => {
      const result = await as("coordA").addDivision(ids.leagueA, { name: "Open" });
      expect(result.ok || result.error.code).toBe("INVALID");
    });

    it("refuses division names that differ only in case, on add and on rename", async () => {
      const before = await snapshot(ids.leagueA);
      expect(await as("coordA").addDivision(ids.leagueA, { name: " open " })).toEqual({
        ok: false,
        error: {
          code: "INVALID",
          problems: [{ code: "DUPLICATE_NAME", kind: "division", name: "open" }],
        },
      });
      const other = await as("coordA").addDivision(ids.leagueA, { name: `Rec ${run}` });
      if (!other.ok) throw new Error("setup failed");
      expect(await as("coordA").renameDivision(other.value.id, { name: "OPEN" })).toEqual({
        ok: false,
        error: {
          code: "INVALID",
          problems: [{ code: "DUPLICATE_NAME", kind: "division", name: "OPEN" }],
        },
      });
      // Renaming a division to a different case of its own name is fine.
      expect((await as("coordA").renameDivision(other.value.id, { name: `REC ${run}` })).ok).toBe(
        true,
      );
      const after = await snapshot(ids.leagueA);
      expect(after.divisions.filter((d) => d.name.toLowerCase() === "open")).toEqual(
        before.divisions.filter((d) => d.name.toLowerCase() === "open"),
      );
    });

    it("adds a team to a division and renames it, in the division's league", async () => {
      const added = await as("coordA").addTeam(ids.divisionA, { name: "Huskies" });
      expect(added.ok).toBe(true);
      if (!added.ok) return;
      expect((await as("coordA").renameTeam(added.value.id, { name: "Dogs" })).ok).toBe(true);
      const row = await db.team.findUniqueOrThrow({ where: { id: added.value.id } });
      expect(row).toMatchObject({ leagueId: ids.leagueA, divisionId: ids.divisionA, name: "Dogs" });
    });

    it("adds and renames a venue", async () => {
      const added = await as("coordA").addVenue(ids.leagueA, { name: "Cabot Gym" });
      expect(added.ok).toBe(true);
      if (!added.ok) return;
      expect((await as("coordA").renameVenue(added.value.id, { name: "Cabot" })).ok).toBe(true);
      expect((await db.venue.findUniqueOrThrow({ where: { id: added.value.id } })).name).toBe(
        "Cabot",
      );
    });

    it("updates the league basics", async () => {
      const result = await as("coordA").updateLeague(ids.leagueA, {
        ...basics,
        name: `A renamed ${run}`,
        sport: "Volleyball",
      });
      expect(result.ok).toBe(true);
      const row = await db.league.findUniqueOrThrow({ where: { id: ids.leagueA } });
      expect(row).toMatchObject({ name: `A renamed ${run}`, sport: "Volleyball" });
    });

    it("rejects new season dates that would leave existing slots outside the season", async () => {
      const before = await snapshot(ids.leagueA);
      const result = await as("coordA").updateLeague(ids.leagueA, {
        ...basics,
        seasonStart: "2027-02-01",
      });
      expect(result).toEqual({
        ok: false,
        error: {
          code: "INVALID",
          problems: [{ code: "SLOT_OUTSIDE_SEASON", venueId: ids.venueA, slotId: ids.slotA }],
        },
      });
      expect(await snapshot(ids.leagueA)).toEqual(before);
    });

    it("answers a missing row like another league's row, so IDs can't be probed", async () => {
      const calls: ((s: LeagueService) => Promise<unknown>)[] = [
        (s) => s.addTeam("no-such-division", { name: "Ghosts" }),
        (s) => s.renameDivision("no-such-division", { name: "Ghosts" }),
        (s) => s.renameTeam("no-such-team", { name: "Ghosts" }),
        (s) => s.renameVenue("no-such-venue", { name: "Ghosts" }),
        (s) => s.addTimeSlot("no-such-venue", { date: "2027-02-01", start: "19:00" }),
        (s) => s.updateTimeSlot("no-such-slot", { date: "2027-02-01", start: "19:00" }),
        (s) => s.updateLeague("no-such-league", basics),
      ];
      for (const call of calls) {
        expect(await call(as("coordA"))).toEqual({ ok: false, error: { code: "FORBIDDEN" } });
        expect(await call(as(null))).toEqual({ ok: false, error: { code: "UNAUTHENTICATED" } });
      }
    });
  });

  describe("time slots", () => {
    let venueId = "";

    beforeAll(async () => {
      const venue = await as("coordA").addVenue(ids.leagueA, { name: "Slot Court" });
      if (!venue.ok) throw new Error("could not create venue");
      venueId = venue.value.id;
    });

    it("adds a time slot with a date, start time and duration, and its UTC start", async () => {
      const result = await as("coordA").addTimeSlot(venueId, {
        date: "2027-02-01",
        start: "19:00",
        durationMinutes: "60",
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const row = await db.timeSlot.findUniqueOrThrow({ where: { id: result.value.id } });
      expect(row).toMatchObject({ leagueId: ids.leagueA, start: "19:00", durationMinutes: 60 });
      expect(row.date.toISOString().slice(0, 10)).toBe("2027-02-01");
      expect(row.startsAt.toISOString()).toBe("2027-02-02T00:00:00.000Z");
    });

    it("rejects time slots outside the season dates", async () => {
      const result = await as("coordA").addTimeSlot(venueId, {
        date: "2027-04-01",
        start: "19:00",
        durationMinutes: 60,
      });
      expect(result.ok || result.error.code).toBe("INVALID");
      if (!result.ok && result.error.code === "INVALID") {
        expect(result.error.problems[0]).toMatchObject({ code: "SLOT_OUTSIDE_SEASON" });
      }
      expect(await db.timeSlot.count({ where: { venueId, date: new Date("2027-04-01") } })).toBe(0);
    });

    it("rejects two time slots at the same venue that overlap", async () => {
      await as("coordA").addTimeSlot(venueId, {
        date: "2027-02-03",
        start: "19:00",
        durationMinutes: 60,
      });
      const result = await as("coordA").addTimeSlot(venueId, {
        date: "2027-02-03",
        start: "19:30",
        durationMinutes: 60,
      });
      expect(result.ok || result.error.code).toBe("INVALID");
      if (!result.ok && result.error.code === "INVALID") {
        expect(result.error.problems[0]).toMatchObject({ code: "SLOT_OVERLAP" });
      }
      expect(await db.timeSlot.count({ where: { venueId, date: new Date("2027-02-03") } })).toBe(1);
    });

    it("allows the same time at a different venue", async () => {
      const result = await as("coordA").addTimeSlot(ids.venueA, {
        date: "2027-02-03",
        start: "19:30",
        durationMinutes: 60,
      });
      expect(result.ok).toBe(true);
    });

    it("refuses two overlapping slots added at the same moment", async () => {
      const results = await Promise.all(
        ["20:00", "20:30"].map((start) =>
          as("coordA").addTimeSlot(venueId, { date: "2027-02-05", start, durationMinutes: 60 }),
        ),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await db.timeSlot.count({ where: { venueId, date: new Date("2027-02-05") } })).toBe(1);
    });

    it("edits a slot, but not into an overlap", async () => {
      const first = await as("coordA").addTimeSlot(venueId, {
        date: "2027-02-10",
        start: "18:00",
        durationMinutes: 60,
      });
      const second = await as("coordA").addTimeSlot(venueId, {
        date: "2027-02-10",
        start: "20:00",
        durationMinutes: 60,
      });
      if (!first.ok || !second.ok) throw new Error("setup failed");

      // Moving within its own old time range is fine.
      expect(
        (
          await as("coordA").updateTimeSlot(first.value.id, {
            date: "2027-02-10",
            start: "18:30",
            durationMinutes: 60,
          })
        ).ok,
      ).toBe(true);
      const overlap = await as("coordA").updateTimeSlot(first.value.id, {
        date: "2027-02-10",
        start: "19:30",
        durationMinutes: 60,
      });
      expect(overlap.ok || overlap.error.code).toBe("INVALID");
      const row = await db.timeSlot.findUniqueOrThrow({ where: { id: first.value.id } });
      expect(row.start).toBe("18:30");
      expect(row.startsAt.toISOString()).toBe("2027-02-10T23:30:00.000Z");
    });
  });

  describe("changes that would bypass scheduling rules", () => {
    it("moves slot UTC instants when the time zone changes and no games exist", async () => {
      const created = await as("zoner").createLeague({
        ...basics,
        name: `Zone ${run}`,
        divisions: ["Open"],
      });
      if (!created.ok) throw new Error("setup failed");
      const leagueId = created.value.id;
      const venue = await as("zoner").addVenue(leagueId, { name: "Court" });
      if (!venue.ok) throw new Error("setup failed");
      const slot = await as("zoner").addTimeSlot(venue.value.id, {
        date: "2027-02-01",
        start: "19:00",
        durationMinutes: 60,
      });
      if (!slot.ok) throw new Error("setup failed");

      const result = await as("zoner").updateLeague(leagueId, {
        ...basics,
        name: `Zone ${run}`,
        timeZone: "America/Los_Angeles",
      });
      expect(result.ok).toBe(true);
      const row = await db.timeSlot.findUniqueOrThrow({ where: { id: slot.value.id } });
      expect(row.start).toBe("19:00");
      expect(row.startsAt.toISOString()).toBe("2027-02-02T03:00:00.000Z");
    });

    it("refuses to edit a slot that has a game (reschedules go through a proposal)", async () => {
      const teamB = await db.team.create({
        data: { leagueId: ids.leagueA, divisionId: ids.divisionA, name: `B ${run}` },
      });
      const slot = await as("coordA").addTimeSlot(ids.venueA, {
        date: "2027-03-01",
        start: "19:00",
        durationMinutes: 60,
      });
      if (!slot.ok) throw new Error("setup failed");
      await db.game.create({
        data: {
          leagueId: ids.leagueA,
          divisionId: ids.divisionA,
          homeTeamId: ids.teamA1,
          awayTeamId: teamB.id,
          timeSlotId: slot.value.id,
          round: 1,
        },
      });

      const result = await as("coordA").updateTimeSlot(slot.value.id, {
        date: "2027-03-02",
        start: "19:00",
        durationMinutes: 60,
      });
      expect(result.ok || result.error.code).toBe("INVALID");
      const row = await db.timeSlot.findUniqueOrThrow({ where: { id: slot.value.id } });
      expect(row.date.toISOString().slice(0, 10)).toBe("2027-03-01");

      // With a game in the league, the time zone is locked too.
      const zone = await as("coordA").updateLeague(ids.leagueA, {
        ...basics,
        timeZone: "America/Chicago",
      });
      expect(zone.ok || zone.error.code).toBe("INVALID");
    });
  });

  describe("reads", () => {
    it("lists only the caller's leagues, with their role", async () => {
      const result = await as("captainA1").listMyLeagues();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.map((l) => l.id)).toEqual([ids.leagueA]);
      expect(result.value[0].roles).toEqual(["CAPTAIN"]);
    });

    it("rejects a signed-out user listing leagues", async () => {
      expect((await as(null).listMyLeagues()).ok).toBe(false);
    });

    it("gives the coordinator the full league to manage", async () => {
      const result = await as("coordA").getLeagueForManage(ids.leagueA);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.id).toBe(ids.leagueA);
      expect(result.value.seasonStart).toBe("2027-01-18");
      const venue = result.value.venues.find((v) => v.id === ids.venueA);
      expect(venue?.slots).toContainEqual({
        id: ids.slotA,
        date: "2027-01-20",
        start: "19:00",
        durationMinutes: 60,
      });
      expect(result.value.divisions.find((d) => d.id === ids.divisionA)?.teams).toContainEqual({
        id: ids.teamA1,
        name: "A1",
      });
    });

    it.each([
      ["captainA1", "FORBIDDEN"],
      ["playerA1", "FORBIDDEN"],
      ["coordB", "FORBIDDEN"],
      [null, "UNAUTHENTICATED"],
    ] as const)("does not show the manage view to %s", async (caller, code) => {
      expect(await as(caller).getLeagueForManage(ids.leagueA)).toEqual({
        ok: false,
        error: { code },
      });
    });
  });

  describe("only coordinators of the league can create or edit it", () => {
    const slot = { date: "2027-02-20", start: "10:00", durationMinutes: 60 };
    const mutations: [string, (s: LeagueService) => Promise<{ ok: boolean }>][] = [
      ["updateLeague", (s) => s.updateLeague(ids.leagueA, { ...basics, name: `Hacked ${run}` })],
      ["addDivision", (s) => s.addDivision(ids.leagueA, { name: "Hacked" })],
      ["renameDivision", (s) => s.renameDivision(ids.divisionA, { name: "Hacked" })],
      ["addTeam", (s) => s.addTeam(ids.divisionA, { name: "Hacked" })],
      ["renameTeam", (s) => s.renameTeam(ids.teamA1, { name: "Hacked" })],
      ["addVenue", (s) => s.addVenue(ids.leagueA, { name: "Hacked" })],
      ["renameVenue", (s) => s.renameVenue(ids.venueA, { name: "Hacked" })],
      ["addTimeSlot", (s) => s.addTimeSlot(ids.venueA, slot)],
      ["updateTimeSlot", (s) => s.updateTimeSlot(ids.slotA, slot)],
    ];
    const denied = [
      ["a captain", "captainA1", "FORBIDDEN"],
      ["a player", "playerA1", "FORBIDDEN"],
      ["a coordinator of a different league", "coordB", "FORBIDDEN"],
      ["a signed-in user with no role", "stranger", "FORBIDDEN"],
      ["a signed-out user", null, "UNAUTHENTICATED"],
    ] as const;

    for (const [label, caller, code] of denied) {
      it.each(mutations)(`${label} gets ${code} on %s and nothing is saved`, async (_, call) => {
        const before = await snapshot(ids.leagueA);
        expect(await call(as(caller))).toEqual({ ok: false, error: { code } });
        expect(await snapshot(ids.leagueA)).toEqual(before);
      });
    }

    it("checks the role before validating input", async () => {
      expect(await as("captainA1").updateLeague(ids.leagueA, { name: "" })).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(await as("captainA1").addTimeSlot(ids.venueA, { date: "nope" })).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("uses the league of the loaded resource, not one the caller is coordinator of", async () => {
      // coordB coordinates league B, but the division, team, venue and slot are in league A.
      const before = await snapshot(ids.leagueA);
      for (const [, call] of mutations.slice(1)) {
        expect((await call(as("coordB"))).ok).toBe(false);
      }
      expect(await snapshot(ids.leagueA)).toEqual(before);
    });
  });

  describe("once the schedule is published (#24)", () => {
    type Fixture = {
      id: string;
      divisionId: string;
      teamId: string;
      venueId: string;
      slotId: string;
    };
    const published = {} as Fixture;
    const draft = {} as Fixture;

    async function setup(name: string, target: Fixture) {
      const created = await league(name);
      const teamId = (
        await db.team.create({
          data: { leagueId: created.id, divisionId: created.divisionId, name: "T1" },
        })
      ).id;
      const slotId = (
        await db.timeSlot.create({
          data: {
            leagueId: created.id,
            venueId: created.venueId,
            date: new Date("2027-01-20"),
            start: "19:00",
            durationMinutes: 60,
            startsAt: new Date("2027-01-21T00:00:00Z"),
          },
        })
      ).id;
      Object.assign(target, { ...created, teamId, slotId });
      await member("coordP", created.id, "COORDINATOR");
    }

    beforeAll(async () => {
      await setup("Published", published);
      await setup("Draft", draft);
      await db.league.update({
        where: { id: published.id },
        data: { publishedAt: new Date("2027-01-10T12:00:00Z") },
      });
    });

    const mutations: [string, (s: LeagueService, f: Fixture) => Promise<{ ok: boolean }>][] = [
      [
        "updateLeague",
        (s, f) =>
          s.updateLeague(f.id, { ...basics, name: `Renamed ${run}`, seasonEnd: "2027-03-27" }),
      ],
      [
        "updateLeague (time zone)",
        (s, f) =>
          s.updateLeague(f.id, { ...basics, name: `Zoned ${run}`, timeZone: "America/Chicago" }),
      ],
      ["addDivision", (s, f) => s.addDivision(f.id, { name: "Late division" })],
      ["renameDivision", (s, f) => s.renameDivision(f.divisionId, { name: "Renamed division" })],
      ["addTeam", (s, f) => s.addTeam(f.divisionId, { name: "Late team" })],
      ["renameTeam", (s, f) => s.renameTeam(f.teamId, { name: "Renamed team" })],
      ["addVenue", (s, f) => s.addVenue(f.id, { name: "Late venue" })],
      ["renameVenue", (s, f) => s.renameVenue(f.venueId, { name: "Renamed venue" })],
      [
        "addTimeSlot",
        (s, f) =>
          s.addTimeSlot(f.venueId, { date: "2027-01-25", start: "19:00", durationMinutes: 60 }),
      ],
      [
        "updateTimeSlot",
        (s, f) =>
          s.updateTimeSlot(f.slotId, { date: "2027-01-26", start: "20:00", durationMinutes: 60 }),
      ],
    ];

    it.each(mutations)("refuses %s with LEAGUE_PUBLISHED and saves nothing", async (_, call) => {
      const before = await snapshot(published.id);
      expect(await call(as("coordP"), published)).toEqual({
        ok: false,
        error: { code: "LEAGUE_PUBLISHED" },
      });
      expect(await snapshot(published.id)).toEqual(before);
    });

    it.each(mutations)("still allows %s before publish", async (_, call) => {
      expect((await call(as("coordP"), draft)).ok).toBe(true);
    });

    it("still answers other callers with FORBIDDEN, not LEAGUE_PUBLISHED", async () => {
      expect(await as("coordA").addTeam(published.divisionId, { name: "Probe" })).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("lets the coordinator read the published league for the manage page", async () => {
      const result = await as("coordP").getLeagueForManage(published.id);
      expect(result.ok && result.value.published).toBe(true);
    });
  });
});
