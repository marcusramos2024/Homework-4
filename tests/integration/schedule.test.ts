import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createPublicRead } from "@/server/publicReadService";
import { createScheduleService, type ScheduleLogEntry } from "@/server/scheduleService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("schedule generation and publishing against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const leagueIds: string[] = [];
  const logs: ScheduleLogEntry[] = [];
  let signedInAs: string | null = null;
  const ids = {
    leagueA: "",
    leagueB: "",
    tight: "",
    empty: "",
    big: "",
    drift: "",
    stale: "",
    grow: "",
    growDivision: "",
    captainTeam: "",
    driftTeam: "",
    staleTeams: [] as string[],
  };
  const userIds = new Map<string, string>();
  const NOW = new Date("2027-01-02T12:00:00Z");

  const identity: Identity = {
    currentClerkUserId: async () => signedInAs,
    profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
  };
  const as = (name: string | null, testOnlyAfterSearch?: () => Promise<void>) => {
    signedInAs = name === null ? null : clerk(name);
    return createScheduleService({
      db,
      auth: createAuth({ identity, store: prismaAuthStore(db) }),
      now: () => NOW,
      log: (entry) => logs.push(entry),
      testOnlyAfterSearch,
    });
  };
  const publicRead = () => createPublicRead(db);

  /** Every other day from Jan 4, 2027, at 19:00 and 21:00 local (UTC-5 in winter). */
  async function league(
    name: string,
    {
      teams,
      days,
      blackouts = {},
    }: { teams: number; days: number; blackouts?: Record<number, string[]> },
  ) {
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
    const divisionId = created.divisions[0].id;
    const teamIds: string[] = [];
    for (let t = 0; t < teams; t++) {
      const team = await db.team.create({
        data: {
          leagueId: created.id,
          divisionId,
          name: `Team ${t}`,
          blackouts: { create: (blackouts[t] ?? []).map((date) => ({ date: new Date(date) })) },
        },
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

  const gameCount = (leagueId: string) => db.game.count({ where: { leagueId } });

  beforeAll(async () => {
    db = createTestDb();
    const a = await league("A", {
      teams: 4,
      days: 12,
      blackouts: { 0: ["2027-01-04"], 1: ["2027-01-06", "2027-01-08"] },
    });
    ids.leagueA = a.id;
    ids.captainTeam = a.teamIds[0];
    ids.leagueB = (await league("B", { teams: 2, days: 2 })).id;
    ids.tight = (await league("Tight", { teams: 4, days: 1 })).id;
    ids.empty = (await league("Empty", { teams: 4, days: 6 })).id;
    ids.big = (await league("Big", { teams: 65, days: 2 })).id;
    const drift = await league("Drift", { teams: 4, days: 6 });
    ids.drift = drift.id;
    ids.driftTeam = drift.teamIds[0];
    const stale = await league("Stale", { teams: 4, days: 6 });
    ids.stale = stale.id;
    ids.staleTeams = stale.teamIds;
    const grow = await league("Grow", { teams: 4, days: 6 });
    ids.grow = grow.id;
    ids.growDivision = (
      await db.team.findUniqueOrThrow({ where: { id: grow.teamIds[0] } })
    ).divisionId;
    // A second division with one team: nothing to play, so generation notes and skips it.
    const solo = await db.division.create({ data: { leagueId: grow.id, name: "Solo" } });
    await db.team.create({ data: { leagueId: grow.id, divisionId: solo.id, name: "Lone" } });

    await member("coordA", ids.leagueA, "COORDINATOR");
    await member("coordA", ids.tight, "COORDINATOR");
    await member("coordA", ids.empty, "COORDINATOR");
    await member("coordA", ids.big, "COORDINATOR");
    await member("coordA", ids.drift, "COORDINATOR");
    await member("coordA", ids.stale, "COORDINATOR");
    await member("coordA", ids.grow, "COORDINATOR");
    await member("coordB", ids.leagueB, "COORDINATOR");
    await member("captainA", ids.leagueA, "CAPTAIN", ids.captainTeam);
    await member("playerA", ids.leagueA, "PLAYER", ids.captainTeam);
    await db.user.create({ data: { clerkId: clerk("outsider") } });
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { id: { in: leagueIds } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  describe("generateSchedule", () => {
    it("rejects a signed-out caller and writes nothing", async () => {
      expect(await as(null).generateSchedule({ leagueId: ids.leagueA })).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      expect(await gameCount(ids.leagueA)).toBe(0);
    });

    it.each(["captainA", "playerA", "outsider", "coordB"])(
      "rejects %s with FORBIDDEN and writes nothing",
      async (name) => {
        expect(await as(name).generateSchedule({ leagueId: ids.leagueA })).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
        expect(await gameCount(ids.leagueA)).toBe(0);
      },
    );

    it("logs denied attempts with the user id and time, and nothing personal", () => {
      expect(logs).toContainEqual({
        event: "schedule.denied",
        leagueId: ids.leagueA,
        at: NOW.toISOString(),
      });
      expect(logs).toContainEqual({
        event: "schedule.denied",
        leagueId: ids.leagueA,
        userId: userIds.get("captainA"),
        at: NOW.toISOString(),
      });
      expect(JSON.stringify(logs)).not.toContain("@example.edu");
    });

    it("rejects malformed input", async () => {
      const result = await as("coordA").generateSchedule({ leagueId: "" });
      expect(result.ok || result.error.code).toBe("INVALID_INPUT");
    });

    it("lets the league's coordinator generate an unpublished round robin", async () => {
      const result = await as("coordA").generateSchedule({ leagueId: ids.leagueA });
      expect(result.ok && result.value.games).toBe(6);

      const games = await db.game.findMany({
        where: { leagueId: ids.leagueA },
        include: { timeSlot: true, homeTeam: { include: { blackouts: true } } },
      });
      expect(games).toHaveLength(6);
      expect(games.every((g) => !g.published && g.timeSlot !== null)).toBe(true);
      const blackoutDates = await db.blackout.findMany({
        where: { team: { leagueId: ids.leagueA } },
      });
      for (const b of blackoutDates) {
        const clash = games.find(
          (g) =>
            (g.homeTeamId === b.teamId || g.awayTeamId === b.teamId) &&
            g.timeSlot?.date.getTime() === b.date.getTime(),
        );
        expect(clash).toBeUndefined();
      }
    });

    it("replaces the unpublished games when run again", async () => {
      const before = await db.game.findMany({ where: { leagueId: ids.leagueA } });
      const result = await as("coordA").generateSchedule({ leagueId: ids.leagueA });
      expect(result.ok).toBe(true);
      const after = await db.game.findMany({ where: { leagueId: ids.leagueA } });
      expect(after).toHaveLength(6);
      expect(after.some((g) => before.some((b) => b.id === g.id))).toBe(false);
    });

    it("returns the unsatisfied constraints and writes nothing when no schedule fits", async () => {
      const result = await as("coordA").generateSchedule({ leagueId: ids.tight });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "NO_VALID_SCHEDULE", unsatisfied: ["ENOUGH_SLOTS"] },
      });
      expect(await gameCount(ids.tight)).toBe(0);
    });

    it("refuses a league over the size limits before searching", async () => {
      const result = await as("coordA").generateSchedule({ leagueId: ids.big });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "TOO_LARGE", limit: "TEAMS_PER_DIVISION", max: 64, actual: 65 },
      });
      expect(await gameCount(ids.big)).toBe(0);
    });

    it("returns STALE_INPUT and writes nothing if blackouts change during the search", async () => {
      const result = await as("coordA", async () => {
        await db.blackout.create({ data: { teamId: ids.driftTeam, date: new Date("2027-01-04") } });
      }).generateSchedule({ leagueId: ids.drift });
      expect(result.ok || result.error.code).toBe("STALE_INPUT");
      expect(await gameCount(ids.drift)).toBe(0);
    });
  });

  describe("public read before publishing", () => {
    it("returns null for an unpublished league, so not even its name leaks", async () => {
      expect(await publicRead().getPublishedSchedule(ids.leagueA)).toBeNull();
    });

    it("returns null for an unknown league", async () => {
      expect(await publicRead().getPublishedSchedule(`missing-${run}`)).toBeNull();
    });
  });

  // Tests run in order within this file: publishing league A below relies on the generate
  // tests above, and the public read tests rely on the publish.
  describe("publishSchedule", () => {
    it.each(["captainA", "playerA", "outsider", "coordB"])(
      "rejects %s with FORBIDDEN and publishes nothing",
      async (name) => {
        expect(await as(name).publishSchedule({ leagueId: ids.leagueA })).toEqual({
          ok: false,
          error: { code: "FORBIDDEN" },
        });
        const league = await db.league.findUniqueOrThrow({ where: { id: ids.leagueA } });
        expect(league.publishedAt).toBeNull();
        expect(await db.game.count({ where: { leagueId: ids.leagueA, published: true } })).toBe(0);
      },
    );

    it("refuses to publish games that now fall on a blackout date", async () => {
      const generated = await as("coordA").generateSchedule({ leagueId: ids.stale });
      expect(generated.ok).toBe(true);
      const game = await db.game.findFirstOrThrow({
        where: { leagueId: ids.stale },
        include: { timeSlot: true },
      });
      await db.blackout.create({
        data: { teamId: game.homeTeamId, date: game.timeSlot?.date ?? new Date() },
      });

      const result = await as("coordA").publishSchedule({ leagueId: ids.stale });
      expect(result.ok || result.error.code).toBe("STALE_SCHEDULE");
      const league = await db.league.findUniqueOrThrow({ where: { id: ids.stale } });
      expect(league.publishedAt).toBeNull();
      expect(await db.game.count({ where: { leagueId: ids.stale, published: true } })).toBe(0);
    });

    it("notes divisions with fewer than 2 teams, then refuses to publish after a team is added", async () => {
      const generated = await as("coordA").generateSchedule({ leagueId: ids.grow });
      expect(generated).toMatchObject({
        ok: true,
        value: { games: 6, skippedDivisions: ["Solo"] },
      });

      await db.team.create({
        data: { leagueId: ids.grow, divisionId: ids.growDivision, name: "Latecomer" },
      });
      const result = await as("coordA").publishSchedule({ leagueId: ids.grow });
      // The new team's late count (0) may also unbalance late slots, so only require the pair rule.
      expect(result).toMatchObject({ ok: false, error: { code: "STALE_SCHEDULE" } });
      expect(
        !result.ok && result.error.code === "STALE_SCHEDULE" && result.error.problems,
      ).toContain("EVERY_PAIR_ONCE");
      const league = await db.league.findUniqueOrThrow({ where: { id: ids.grow } });
      expect(league.publishedAt).toBeNull();
      expect(await db.game.count({ where: { leagueId: ids.grow, published: true } })).toBe(0);
    });

    it("refuses to publish a league with no games", async () => {
      const result = await as("coordA").publishSchedule({ leagueId: ids.empty });
      expect(result.ok || result.error.code).toBe("NOTHING_TO_PUBLISH");
      const league = await db.league.findUniqueOrThrow({ where: { id: ids.empty } });
      expect(league.publishedAt).toBeNull();
    });

    it("lets the coordinator publish, which locks blackouts and logs who did it", async () => {
      const result = await as("coordA").publishSchedule({ leagueId: ids.leagueA });
      expect(result).toEqual({ ok: true, value: { games: 6, publishedAt: NOW } });

      const league = await db.league.findUniqueOrThrow({ where: { id: ids.leagueA } });
      expect(league.publishedAt).toEqual(NOW);
      expect(await db.game.count({ where: { leagueId: ids.leagueA, published: false } })).toBe(0);
      expect(logs).toContainEqual({
        event: "schedule.published",
        leagueId: ids.leagueA,
        userId: userIds.get("coordA"),
        at: NOW.toISOString(),
      });
    });

    it("refuses to regenerate or republish once published", async () => {
      const regenerate = await as("coordA").generateSchedule({ leagueId: ids.leagueA });
      expect(regenerate.ok || regenerate.error.code).toBe("ALREADY_PUBLISHED");
      const republish = await as("coordA").publishSchedule({ leagueId: ids.leagueA });
      expect(republish.ok || republish.error.code).toBe("ALREADY_PUBLISHED");
      expect(await db.game.count({ where: { leagueId: ids.leagueA, published: true } })).toBe(6);
    });
  });

  describe("public read after publishing", () => {
    it("returns the published games with only non-personal fields", async () => {
      const schedule = await publicRead().getPublishedSchedule(ids.leagueA);
      expect(schedule?.published).toBe(true);
      expect(schedule?.games).toHaveLength(6);
      for (const game of schedule?.games ?? []) {
        expect(Object.keys(game).sort()).toEqual(
          [
            "awayTeam",
            "date",
            "division",
            "homeTeam",
            "id",
            "round",
            "score",
            "start",
            "status",
            "venue",
          ].sort(),
        );
      }
      const json = JSON.stringify(schedule);
      expect(json).not.toContain("@example.edu");
      expect(json).not.toContain("clerk_");
      for (const userId of userIds.values()) expect(json).not.toContain(userId);
    });

    it("shows a final score only once the game is completed", async () => {
      const [first] = await db.game.findMany({
        where: { leagueId: ids.leagueA, published: true },
        orderBy: { id: "asc" },
        take: 1,
      });
      await db.game.update({
        where: { id: first.id },
        data: { status: "COMPLETED", homeScore: 3, awayScore: 1 },
      });

      const schedule = await publicRead().getPublishedSchedule(ids.leagueA);
      const games = schedule?.games ?? [];
      expect(games.find((game) => game.id === first.id)?.score).toEqual({ home: 3, away: 1 });
      for (const game of games.filter((game) => game.id !== first.id)) {
        expect(game.score).toBeNull();
      }
    });

    it("still hides another league's unpublished schedule", async () => {
      expect(await publicRead().getPublishedSchedule(ids.tight)).toBeNull();
    });
  });
});
