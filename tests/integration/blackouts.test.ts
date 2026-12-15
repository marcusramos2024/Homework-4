import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import {
  createBlackoutService,
  type BlackoutLogEntry,
  type BlackoutService,
} from "@/server/blackoutService";
import { createScheduleService } from "@/server/scheduleService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("blackout dates (US-2) against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const leagueIds: string[] = [];
  let signedInAs: string | null = null;
  const logs: BlackoutLogEntry[] = [];
  const userIds = new Map<string, string>();
  const NOW = new Date("2027-01-02T12:00:00Z");

  const identity: Identity = {
    currentClerkUserId: async () => signedInAs,
    profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
  };
  const auth = () => createAuth({ identity, store: prismaAuthStore(db) });
  const as = (name: string | null): BlackoutService => {
    signedInAs = name === null ? null : clerk(name);
    return createBlackoutService({
      db,
      auth: auth(),
      now: () => NOW,
      log: (entry) => logs.push(entry),
    });
  };

  /** Season Jan 4 - Mar 31, 2027; slots every other day from Jan 4 at 19:00 and 21:00. */
  async function league(name: string, { teams, days }: { teams: number; days: number }) {
    const created = await db.league.create({
      data: {
        name: `${name} ${run}`,
        sport: "basketball",
        timeZone: "America/New_York",
        seasonStart: new Date("2027-01-04"),
        seasonEnd: new Date("2027-03-31"),
        divisions: { create: { name: "Open" } },
        venues: { create: { name: `Gym ${run}` } },
      },
      include: { divisions: true, venues: true },
    });
    leagueIds.push(created.id);
    const teamIds: string[] = [];
    for (let t = 0; t < teams; t++) {
      const team = await db.team.create({
        data: { leagueId: created.id, divisionId: created.divisions[0].id, name: `Team ${t}` },
      });
      teamIds.push(team.id);
    }
    const slots = Array.from({ length: days }, (_, i) => {
      const date = new Date(Date.UTC(2027, 0, 4 + i * 2));
      return ["19:00", "21:00"].map((start) => ({
        leagueId: created.id,
        venueId: created.venues[0].id,
        date,
        start,
        durationMinutes: 60,
        startsAt: new Date(date.getTime() + (Number(start.slice(0, 2)) + 5) * 3600_000),
      }));
    }).flat();
    await db.timeSlot.createMany({ data: slots });
    return { id: created.id, teamIds };
  }

  async function member(
    name: string,
    leagueId: string,
    role: "COORDINATOR" | "CAPTAIN" | "PLAYER",
    teamId: string | null = null,
  ) {
    const user = await db.user.upsert({
      where: { clerkId: clerk(name) },
      create: { clerkId: clerk(name), email: `${name}_${run}@example.edu`, displayName: name },
      update: {},
    });
    userIds.set(name, user.id);
    await db.membership.create({ data: { userId: user.id, leagueId, role, teamId } });
  }

  const datesOf = async (teamId: string) =>
    (
      await db.blackout.findMany({
        where: { teamId },
        select: { date: true },
        orderBy: { date: "asc" },
      })
    ).map((b) => b.date.toISOString().slice(0, 10));

  const ids = {
    league: "",
    team: "",
    otherTeam: "",
    logTeam: "",
    otherLeagueTeam: "",
    published: "",
    publishedTeam: "",
    publishedBlackout: "",
    scheduled: "",
    scheduledTeams: [] as string[],
  };

  beforeAll(async () => {
    db = createTestDb();
    const a = await league("A", { teams: 2, days: 2 });
    ids.league = a.id;
    [ids.team, ids.otherTeam] = a.teamIds;
    const b = await league("B", { teams: 2, days: 2 });
    ids.otherLeagueTeam = b.teamIds[0];
    ids.logTeam = (
      await db.team.create({
        data: {
          leagueId: a.id,
          divisionId: (await db.team.findUniqueOrThrow({ where: { id: ids.team } })).divisionId,
          name: "Logged",
        },
      })
    ).id;

    const p = await league("Published", { teams: 2, days: 2 });
    ids.published = p.id;
    ids.publishedTeam = p.teamIds[0];
    ids.publishedBlackout = (
      await db.blackout.create({
        data: { teamId: ids.publishedTeam, date: new Date("2027-02-10") },
      })
    ).id;
    await db.league.update({ where: { id: p.id }, data: { publishedAt: new Date() } });

    const s = await league("Scheduled", { teams: 4, days: 12 });
    ids.scheduled = s.id;
    ids.scheduledTeams = s.teamIds;

    await member("captain", ids.league, "CAPTAIN", ids.team);
    await member("otherCaptain", ids.league, "CAPTAIN", ids.otherTeam);
    await member("player", ids.league, "PLAYER", ids.team);
    await member("coord", ids.league, "COORDINATOR");
    await member("captainB", b.id, "CAPTAIN", ids.otherLeagueTeam);
    await member("logCaptain", ids.league, "CAPTAIN", ids.logTeam);
    await member("pubCaptain", ids.published, "CAPTAIN", ids.publishedTeam);
    await member("schedCoord", ids.scheduled, "COORDINATOR");
    for (const [i, teamId] of s.teamIds.entries()) {
      await member(`schedCaptain${i}`, ids.scheduled, "CAPTAIN", teamId);
    }
    await db.user.create({ data: { clerkId: clerk("outsider") } });
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { id: { in: leagueIds } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  describe("addBlackout", () => {
    it("lets the team's captain add a blackout date", async () => {
      const result = await as("captain").addBlackout(ids.team, { date: "2027-02-01" });
      expect(result.ok).toBe(true);
      expect(await datesOf(ids.team)).toEqual(["2027-02-01"]);
    });

    it("refuses a signed-out user with UNAUTHENTICATED and saves nothing", async () => {
      expect(await as(null).addBlackout(ids.team, { date: "2027-02-02" })).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      expect(await datesOf(ids.team)).toEqual(["2027-02-01"]);
    });

    it.each(["otherCaptain", "player", "coord", "captainB", "outsider"])(
      "refuses %s with FORBIDDEN and saves nothing",
      async (name) => {
        expect(await as(name).addBlackout(ids.team, { date: "2027-02-02" })).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
        expect(await datesOf(ids.team)).toEqual(["2027-02-01"]);
      },
    );

    it("answers an unknown team like someone else's team", async () => {
      expect(await as("captain").addBlackout(`missing_${run}`, { date: "2027-02-02" })).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("parses input with Zod before anything else, for any caller", async () => {
      const result = await as("captain").addBlackout(ids.team, { date: "2027-02-30" });
      expect(result.ok || result.error.code).toBe("INVALID_INPUT");
      const outsider = await as("outsider").addBlackout(ids.team, { date: "nope" });
      expect(outsider.ok || outsider.error.code).toBe("INVALID_INPUT");
      const signedOut = await as(null).addBlackout(ids.team, { date: "nope" });
      expect(signedOut.ok || signedOut.error.code).toBe("INVALID_INPUT");
      expect(await datesOf(ids.team)).toEqual(["2027-02-01"]);
    });

    it.each(["", "   ", "x".repeat(65)])("rejects a malformed team ID %j", async (teamId) => {
      const result = await as("captain").addBlackout(teamId, { date: "2027-02-02" });
      expect(result.ok || result.error.code).toBe("INVALID_INPUT");
    });

    it("rejects a date outside the season", async () => {
      expect(await as("captain").addBlackout(ids.team, { date: "2027-04-01" })).toEqual({
        ok: false,
        error: {
          code: "INVALID",
          problems: [
            {
              code: "BLACKOUT_OUTSIDE_SEASON",
              date: "2027-04-01",
              season: { start: "2027-01-04", end: "2027-03-31" },
            },
          ],
        },
      });
      expect(await datesOf(ids.team)).toEqual(["2027-02-01"]);
    });

    it("rejects a duplicate date", async () => {
      expect(await as("captain").addBlackout(ids.team, { date: "2027-02-01" })).toEqual({
        ok: false,
        error: { code: "INVALID", problems: [{ code: "BLACKOUT_DUPLICATE", date: "2027-02-01" }] },
      });
    });

    it("rejects blackout N+1 (default N = 3)", async () => {
      const captain = as("captain");
      expect((await captain.addBlackout(ids.team, { date: "2027-02-02" })).ok).toBe(true);
      expect((await captain.addBlackout(ids.team, { date: "2027-02-03" })).ok).toBe(true);
      expect(await captain.addBlackout(ids.team, { date: "2027-02-04" })).toEqual({
        ok: false,
        error: { code: "INVALID", problems: [{ code: "BLACKOUT_LIMIT", max: 3 }] },
      });
      expect(await datesOf(ids.team)).toEqual(["2027-02-01", "2027-02-02", "2027-02-03"]);
    });

    it("never lets concurrent adds pass the limit", async () => {
      // The other team has 0 of 3: five adds at once, so exactly three can win.
      const captain = as("otherCaptain");
      const dates = ["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"];
      const results = await Promise.all(
        dates.map((date) => captain.addBlackout(ids.otherTeam, { date })),
      );
      expect(results.filter((r) => r.ok)).toHaveLength(3);
      expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.error)).toEqual([
        { code: "INVALID", problems: [{ code: "BLACKOUT_LIMIT", max: 3 }] },
        { code: "INVALID", problems: [{ code: "BLACKOUT_LIMIT", max: 3 }] },
      ]);
      expect(await datesOf(ids.otherTeam)).toHaveLength(3);
    });

    it("is refused once the league is published, and saves nothing", async () => {
      expect(await as("pubCaptain").addBlackout(ids.publishedTeam, { date: "2027-02-11" })).toEqual(
        { ok: false, error: { code: "LEAGUE_PUBLISHED" } },
      );
      expect(await datesOf(ids.publishedTeam)).toEqual(["2027-02-10"]);
    });
  });

  describe("removeBlackout", () => {
    const blackoutOn = async (teamId: string, date: string) =>
      (await db.blackout.findFirstOrThrow({ where: { teamId, date: new Date(date) } })).id;

    it("refuses a signed-out user and removes nothing", async () => {
      const id = await blackoutOn(ids.team, "2027-02-01");
      expect(await as(null).removeBlackout(id)).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      expect(await datesOf(ids.team)).toContain("2027-02-01");
    });

    it.each(["otherCaptain", "player", "coord", "captainB", "outsider"])(
      "refuses %s with FORBIDDEN and removes nothing",
      async (name) => {
        const id = await blackoutOn(ids.team, "2027-02-01");
        expect(await as(name).removeBlackout(id)).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
        expect(await datesOf(ids.team)).toContain("2027-02-01");
      },
    );

    it.each(["", "   ", "x".repeat(65)])("rejects a malformed blackout ID %j", async (id) => {
      const result = await as("captain").removeBlackout(id);
      expect(result.ok || result.error.code).toBe("INVALID_INPUT");
    });

    it("answers an unknown blackout like someone else's", async () => {
      expect(await as("captain").removeBlackout(`missing_${run}`)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("lets the team's captain remove a blackout, freeing a place", async () => {
      const captain = as("captain");
      const id = await blackoutOn(ids.team, "2027-02-01");
      expect(await captain.removeBlackout(id)).toEqual({ ok: true, value: { id } });
      expect(await datesOf(ids.team)).toEqual(["2027-02-02", "2027-02-03"]);
      expect((await captain.addBlackout(ids.team, { date: "2027-02-04" })).ok).toBe(true);
    });

    it("is refused once the league is published, and removes nothing", async () => {
      expect(await as("pubCaptain").removeBlackout(ids.publishedBlackout)).toEqual({
        ok: false,
        error: { code: "LEAGUE_PUBLISHED" },
      });
      expect(await datesOf(ids.publishedTeam)).toEqual(["2027-02-10"]);
    });
  });

  describe("getTeamBlackouts", () => {
    it("shows the team's captain the team, league, blackouts and remaining count", async () => {
      const result = await as("captain").getTeamBlackouts(ids.team);
      expect(result).toEqual({
        ok: true,
        value: {
          team: { id: ids.team, name: "Team 0" },
          league: {
            id: ids.league,
            name: `A ${run}`,
            sport: "basketball",
            seasonStart: "2027-01-04",
            seasonEnd: "2027-03-31",
            maxBlackouts: 3,
            published: false,
          },
          blackouts: [
            { id: expect.any(String), date: "2027-02-02" },
            { id: expect.any(String), date: "2027-02-03" },
            { id: expect.any(String), date: "2027-02-04" },
          ],
          remaining: 0,
        },
      });
    });

    it("reports published leagues with nothing remaining", async () => {
      const result = await as("pubCaptain").getTeamBlackouts(ids.publishedTeam);
      expect(result.ok && result.value.league.published).toBe(true);
      expect(result.ok && result.value.remaining).toBe(0);
    });

    it.each(["", "   ", "x".repeat(65)])("rejects a malformed team ID %j", async (teamId) => {
      const result = await as("captain").getTeamBlackouts(teamId);
      expect(result.ok || result.error.code).toBe("INVALID_INPUT");
    });

    it("refuses anyone but the team's captain", async () => {
      expect(await as(null).getTeamBlackouts(ids.team)).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      for (const name of ["otherCaptain", "player", "coord", "captainB", "outsider"]) {
        expect(await as(name).getTeamBlackouts(ids.team)).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
      }
    });
  });

  describe("listMyCaptainTeams", () => {
    it("lists only the teams the caller captains", async () => {
      expect(await as("captain").listMyCaptainTeams()).toEqual({
        ok: true,
        value: [{ teamId: ids.team, teamName: "Team 0", leagueId: ids.league }],
      });
      expect(await as("player").listMyCaptainTeams()).toEqual({ ok: true, value: [] });
      expect(await as("coord").listMyCaptainTeams()).toEqual({ ok: true, value: [] });
      expect((await as(null).listMyCaptainTeams()).ok).toBe(false);
    });
  });

  it("a generated schedule puts no game on a team's blackout date", async () => {
    // Slot days are Jan 4, 6, 8, ... Each captain blacks out two of them.
    const picks = [
      ["2027-01-04", "2027-01-10"],
      ["2027-01-06", "2027-01-12"],
      ["2027-01-08", "2027-01-14"],
      ["2027-01-04", "2027-01-16"],
    ];
    for (const [i, teamId] of ids.scheduledTeams.entries()) {
      for (const date of picks[i]) {
        expect((await as(`schedCaptain${i}`).addBlackout(teamId, { date })).ok).toBe(true);
      }
    }

    signedInAs = clerk("schedCoord");
    const schedule = createScheduleService({ db, auth: auth(), log: () => {} });
    const generated = await schedule.generateSchedule({ leagueId: ids.scheduled, seed: 7 });
    expect(generated.ok).toBe(true);

    const games = await db.game.findMany({
      where: { leagueId: ids.scheduled },
      select: { homeTeamId: true, awayTeamId: true, timeSlot: { select: { date: true } } },
    });
    expect(games).toHaveLength(6);
    for (const game of games) {
      const day = game.timeSlot!.date.toISOString().slice(0, 10);
      for (const teamId of [game.homeTeamId, game.awayTeamId]) {
        expect(picks[ids.scheduledTeams.indexOf(teamId)]).not.toContain(day);
      }
    }
  });

  describe("audit log (A09)", () => {
    const at = NOW.toISOString();

    it("logs added and removed blackouts with the user, team and time", async () => {
      const captain = as("logCaptain");
      const added = await captain.addBlackout(ids.logTeam, { date: "2027-02-15" });
      expect(added.ok).toBe(true);
      const userId = userIds.get("logCaptain");
      expect(logs).toContainEqual({ event: "blackout.added", teamId: ids.logTeam, userId, at });
      if (!added.ok) return;
      expect((await captain.removeBlackout(added.value.id)).ok).toBe(true);
      expect(logs).toContainEqual({ event: "blackout.removed", teamId: ids.logTeam, userId, at });
    });

    it("logs denied attempts, with the user ID when signed in", async () => {
      const blackout = await db.blackout.create({
        data: { teamId: ids.logTeam, date: new Date("2027-02-16") },
      });
      await as("otherCaptain").addBlackout(ids.logTeam, { date: "2027-02-17" });
      await as("player").removeBlackout(blackout.id);
      await as(null).addBlackout(ids.logTeam, { date: "2027-02-17" });
      expect(logs).toContainEqual({
        event: "blackout.denied",
        teamId: ids.logTeam,
        userId: userIds.get("otherCaptain"),
        at,
      });
      expect(logs).toContainEqual({
        event: "blackout.denied",
        teamId: ids.logTeam,
        userId: userIds.get("player"),
        at,
      });
      expect(logs).toContainEqual({ event: "blackout.denied", at });
    });

    it("logs nothing personal", () => {
      expect(logs.length).toBeGreaterThan(0);
      expect(JSON.stringify(logs)).not.toContain("@example.edu");
      expect(JSON.stringify(logs)).not.toContain("logCaptain");
    });
  });
});
