import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createScoreService, type ScoreLogEntry } from "@/server/scoreService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("score reporting (US-5) against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const leagueIds: string[] = [];
  const logs: ScoreLogEntry[] = [];
  const userIds = new Map<string, string>();
  const NOW = new Date("2027-02-01T12:00:00Z");
  const ids = { league: "", other: "", venue: "", division: "", home: "", away: "", bystander: "" };
  let slotDay = 0;

  /** A service acting as `name` (or signed out). Each one has its own identity, so calls can overlap. */
  const as = (name: string | null) => {
    const identity: Identity = {
      currentClerkUserId: async () => (name === null ? null : clerk(name)),
      profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
    };
    return createScoreService({
      db,
      auth: createAuth({ identity, store: prismaAuthStore(db) }),
      now: () => NOW,
      log: (entry) => logs.push(entry),
    });
  };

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

  /** A home-vs-away game in its own slot, by default published and started an hour before NOW. */
  async function game({
    published = true,
    startsAt = new Date(NOW.getTime() - 3600_000),
    status = "SCHEDULED" as const,
    slot = true,
  }: {
    published?: boolean;
    startsAt?: Date;
    status?: "SCHEDULED" | "CANCELLED";
    slot?: boolean;
  } = {}): Promise<string> {
    const timeSlot = slot
      ? await db.timeSlot.create({
          data: {
            leagueId: ids.league,
            venueId: ids.venue,
            date: new Date(Date.UTC(2027, 0, 1 + slotDay++)),
            start: "19:00",
            durationMinutes: 60,
            startsAt,
          },
        })
      : null;
    const created = await db.game.create({
      data: {
        leagueId: ids.league,
        divisionId: ids.division,
        homeTeamId: ids.home,
        awayTeamId: ids.away,
        timeSlotId: timeSlot?.id ?? null,
        round: 1,
        published,
        status,
      },
    });
    return created.id;
  }

  /** A game with a PENDING report from the home captain (3 to 1). */
  async function reported(): Promise<{ gameId: string; reportId: string }> {
    const gameId = await game();
    const result = await as("capHome").reportScore({ gameId, homeScore: 3, awayScore: 1 });
    if (!result.ok) throw new Error(`report failed: ${result.error.code}`);
    return { gameId, reportId: result.value.reportId };
  }

  /** A game whose home-captain report the away captain disputed. */
  async function disputed(): Promise<{ gameId: string; reportId: string }> {
    const target = await reported();
    const result = await as("capAway").disputeScore({ reportId: target.reportId, note: "was 1-3" });
    if (!result.ok) throw new Error(`dispute failed: ${result.error.code}`);
    return target;
  }

  const reportsFor = (gameId: string) => db.scoreReport.findMany({ where: { gameId } });
  const scoresOf = (gameId: string) =>
    db.game.findUniqueOrThrow({
      where: { id: gameId },
      select: { homeScore: true, awayScore: true, status: true },
    });
  const reportRow = (reportId: string) =>
    db.scoreReport.findUniqueOrThrow({ where: { id: reportId } });

  beforeAll(async () => {
    db = createTestDb();
    const league = await db.league.create({
      data: {
        name: `Scores ${run}`,
        sport: "basketball",
        timeZone: "UTC",
        seasonStart: new Date("2027-01-01"),
        seasonEnd: new Date("2027-04-30"),
        publishedAt: new Date("2026-12-31T00:00:00Z"),
        divisions: { create: { name: "Open" } },
        venues: { create: { name: `Gym ${run}` } },
      },
      include: { divisions: true, venues: true },
    });
    leagueIds.push(league.id);
    ids.league = league.id;
    ids.division = league.divisions[0].id;
    ids.venue = league.venues[0].id;
    const team = (name: string) =>
      db.team.create({ data: { leagueId: ids.league, divisionId: ids.division, name } });
    ids.home = (await team("Home")).id;
    ids.away = (await team("Away")).id;
    ids.bystander = (await team("Bystander")).id;

    const other = await db.league.create({
      data: {
        name: `Other ${run}`,
        sport: "basketball",
        timeZone: "UTC",
        seasonStart: new Date("2027-01-01"),
        seasonEnd: new Date("2027-04-30"),
      },
    });
    leagueIds.push(other.id);
    ids.other = other.id;

    await member("coord", ids.league, "COORDINATOR");
    await member("coordOther", ids.other, "COORDINATOR");
    await member("capHome", ids.league, "CAPTAIN", ids.home);
    await member("capAway", ids.league, "CAPTAIN", ids.away);
    await member("capAway2", ids.league, "CAPTAIN", ids.away);
    await member("capBystander", ids.league, "CAPTAIN", ids.bystander);
    await member("playerHome", ids.league, "PLAYER", ids.home);
    await member("playerAway", ids.league, "PLAYER", ids.away);
    await db.user.create({ data: { clerkId: clerk("outsider") } });
  });

  afterAll(async () => {
    // Reports reference users without a cascade, so they go with their league first.
    await db.league.deleteMany({ where: { id: { in: leagueIds } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  describe("reportScore", () => {
    it("lets the home captain report, as a pending report from their team", async () => {
      const gameId = await game();
      const result = await as("capHome").reportScore({ gameId, homeScore: 4, awayScore: 2 });
      expect(result.ok).toBe(true);
      const [report] = await reportsFor(gameId);
      expect(report).toMatchObject({
        status: "PENDING",
        reportingTeamId: ids.home,
        reportedById: userIds.get("capHome"),
        homeScore: 4,
        awayScore: 2,
      });
    });

    it("logs a report with the user id and time, and nothing personal", async () => {
      const { gameId, reportId } = await reported();
      expect(logs).toContainEqual({
        event: "score.reported",
        leagueId: ids.league,
        gameId,
        reportId,
        userId: userIds.get("capHome"),
        at: NOW.toISOString(),
      });
      expect(JSON.stringify(logs)).not.toContain("@example.edu");
    });

    it("lets the away captain report", async () => {
      const gameId = await game();
      const result = await as("capAway").reportScore({ gameId, homeScore: 0, awayScore: 1 });
      expect(result.ok).toBe(true);
      expect((await reportsFor(gameId))[0]?.reportingTeamId).toBe(ids.away);
    });

    it.each([
      ["playerHome", "FORBIDDEN"],
      ["capBystander", "FORBIDDEN"],
      ["coord", "FORBIDDEN"],
      ["coordOther", "FORBIDDEN"],
      ["outsider", "FORBIDDEN"],
      [null, "UNAUTHENTICATED"],
    ] as const)("rejects %s with %s and saves nothing", async (name, code) => {
      const gameId = await game();
      expect(await as(name).reportScore({ gameId, homeScore: 1, awayScore: 0 })).toEqual({
        ok: false,
        error: { code },
      });
      expect(await reportsFor(gameId)).toHaveLength(0);
    });

    it("answers an unknown game like one in another league", async () => {
      expect(
        await as("capHome").reportScore({ gameId: "nope", homeScore: 1, awayScore: 0 }),
      ).toEqual({ ok: false, error: { code: "FORBIDDEN" } });
    });

    it.each([
      ["before the game starts", { startsAt: new Date(NOW.getTime() + 60_000) }, "NOT_STARTED"],
      ["on an unpublished game", { published: false }, "NOT_PUBLISHED"],
      ["on a cancelled game", { status: "CANCELLED" as const }, "CANCELLED"],
      ["on a game without a slot", { slot: false }, "NO_SLOT"],
    ])("saves no report %s", async (_label, options, reason) => {
      const gameId = await game(options);
      expect(await as("capHome").reportScore({ gameId, homeScore: 1, awayScore: 0 })).toEqual({
        ok: false,
        error: { code: "NOT_REPORTABLE", reason },
      });
      expect(await reportsFor(gameId)).toHaveLength(0);
    });

    it("rejects scores that are negative, fractional or too large", async () => {
      const gameId = await game();
      for (const [homeScore, awayScore] of [
        [-1, 0],
        [1.5, 0],
        [0, 1000],
      ]) {
        expect(await as("capHome").reportScore({ gameId, homeScore, awayScore })).toEqual({
          ok: false,
          error: { code: "INVALID_SCORE" },
        });
      }
      expect(
        await as("capHome").reportScore({ gameId, homeScore: "3", awayScore: 1 }),
      ).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
      expect(await reportsFor(gameId)).toHaveLength(0);
    });

    it("keeps one report per game", async () => {
      const { gameId } = await reported();
      expect(await as("capAway").reportScore({ gameId, homeScore: 0, awayScore: 9 })).toEqual({
        ok: false,
        error: { code: "REPORT_EXISTS", status: "PENDING" },
      });
      expect(await reportsFor(gameId)).toHaveLength(1);
    });

    it("lets only one of two simultaneous reports through", async () => {
      const gameId = await game();
      const results = await Promise.all([
        as("capHome").reportScore({ gameId, homeScore: 2, awayScore: 0 }),
        as("capAway").reportScore({ gameId, homeScore: 0, awayScore: 2 }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await reportsFor(gameId)).toHaveLength(1);
    });
  });

  describe("confirmScore and disputeScore", () => {
    it("does not count a pending report", async () => {
      const { gameId } = await reported();
      expect(await scoresOf(gameId)).toEqual({
        homeScore: null,
        awayScore: null,
        status: "SCHEDULED",
      });
    });

    it.each([
      ["capHome", "FORBIDDEN"],
      ["playerAway", "FORBIDDEN"],
      ["playerHome", "FORBIDDEN"],
      ["capBystander", "FORBIDDEN"],
      ["coord", "FORBIDDEN"],
      ["outsider", "FORBIDDEN"],
      [null, "UNAUTHENTICATED"],
    ] as const)(
      "rejects confirm and dispute from %s with %s and changes nothing",
      async (name, code) => {
        const { gameId, reportId } = await reported();
        expect(await as(name).confirmScore({ reportId })).toEqual({ ok: false, error: { code } });
        expect(await as(name).disputeScore({ reportId, note: "no" })).toEqual({
          ok: false,
          error: { code },
        });
        expect(await reportRow(reportId)).toMatchObject({
          status: "PENDING",
          confirmedById: null,
          disputedById: null,
          note: null,
        });
        expect((await scoresOf(gameId)).homeScore).toBeNull();
      },
    );

    it("confirms: the opposing captain's confirmation sets the game's score", async () => {
      const { gameId, reportId } = await reported();
      expect(await as("capAway").confirmScore({ reportId })).toEqual({
        ok: true,
        value: { homeScore: 3, awayScore: 1 },
      });
      expect(await reportRow(reportId)).toMatchObject({
        status: "CONFIRMED",
        confirmedById: userIds.get("capAway"),
        confirmedAt: NOW,
      });
      expect(await scoresOf(gameId)).toEqual({
        homeScore: 3,
        awayScore: 1,
        status: "COMPLETED",
      });
      expect(logs).toContainEqual({
        event: "score.confirmed",
        leagueId: ids.league,
        gameId,
        reportId,
        userId: userIds.get("capAway"),
        at: NOW.toISOString(),
      });
    });

    it("does not let a captain who switched teams confirm their own report (#37)", async () => {
      await member("mover", ids.league, "CAPTAIN", ids.home);
      const gameId = await game();
      const report = await as("mover").reportScore({ gameId, homeScore: 9, awayScore: 0 });
      if (!report.ok) throw new Error(report.error.code);
      await db.membership.updateMany({
        where: { userId: userIds.get("mover"), leagueId: ids.league },
        data: { teamId: ids.away },
      });
      const target = { reportId: report.value.reportId };
      expect(await as("mover").confirmScore(target)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect((await scoresOf(gameId)).status).toBe("SCHEDULED");
      // Disputing is still open to them: it only sends the score to the coordinator.
      expect((await as("mover").disputeScore({ ...target, note: "switched teams" })).ok).toBe(true);
    });

    it("does not let a confirmed score be disputed, confirmed again or re-reported", async () => {
      const { gameId, reportId } = await reported();
      await as("capAway").confirmScore({ reportId });
      expect(await as("capAway").disputeScore({ reportId })).toEqual({
        ok: false,
        error: { code: "NOT_PENDING", status: "CONFIRMED" },
      });
      expect(await as("capAway2").confirmScore({ reportId })).toEqual({
        ok: false,
        error: { code: "NOT_PENDING", status: "CONFIRMED" },
      });
      expect(await as("capAway").reportScore({ gameId, homeScore: 0, awayScore: 5 })).toEqual({
        ok: false,
        error: { code: "REPORT_EXISTS", status: "CONFIRMED" },
      });
    });

    it.each([
      ["cancelled", { status: "CANCELLED" as const }, "CANCELLED", "CANCELLED"],
      ["unpublished", { published: false }, "NOT_PUBLISHED", "SCHEDULED"],
    ] as const)(
      "does not confirm or count a score once the game is %s",
      async (_label, change, reason, status) => {
        const { gameId, reportId } = await reported();
        await db.game.update({ where: { id: gameId }, data: change });
        expect(await as("capAway").confirmScore({ reportId })).toEqual({
          ok: false,
          error: { code: "NOT_REPORTABLE", reason },
        });
        expect(await reportRow(reportId)).toMatchObject({ status: "PENDING", confirmedById: null });
        expect(await scoresOf(gameId)).toEqual({ homeScore: null, awayScore: null, status });
      },
    );

    it.each([
      ["cancelled", { status: "CANCELLED" as const }, "CANCELLED"],
      ["unpublished", { published: false }, "NOT_PUBLISHED"],
    ] as const)("does not dispute a score once the game is %s", async (_label, change, reason) => {
      const { gameId, reportId } = await reported();
      await db.game.update({ where: { id: gameId }, data: change });
      expect(await as("capAway").disputeScore({ reportId, note: "late" })).toEqual({
        ok: false,
        error: { code: "NOT_REPORTABLE", reason },
      });
      expect(await reportRow(reportId)).toMatchObject({
        status: "PENDING",
        disputedById: null,
        note: null,
      });
    });

    it("records who disputed and when, and leaves the game unscored", async () => {
      const { gameId, reportId } = await disputed();
      expect(await reportRow(reportId)).toMatchObject({
        status: "DISPUTED",
        disputedById: userIds.get("capAway"),
        disputedAt: NOW,
        note: "was 1-3",
        confirmedById: null,
      });
      expect((await scoresOf(gameId)).homeScore).toBeNull();
      expect(logs).toContainEqual({
        event: "score.disputed",
        leagueId: ids.league,
        gameId,
        reportId,
        userId: userIds.get("capAway"),
        at: NOW.toISOString(),
      });
    });

    it("leaves a disputed report to the coordinator: no confirm, no new report", async () => {
      const { gameId, reportId } = await disputed();
      expect(await as("capAway").confirmScore({ reportId })).toEqual({
        ok: false,
        error: { code: "NOT_PENDING", status: "DISPUTED" },
      });
      expect(await as("capHome").reportScore({ gameId, homeScore: 3, awayScore: 1 })).toEqual({
        ok: false,
        error: { code: "REPORT_EXISTS", status: "DISPUTED" },
      });
    });

    it("leaves one consistent state when confirm and dispute race", async () => {
      for (let i = 0; i < 3; i++) {
        const { gameId, reportId } = await reported();
        const [confirmed, disputedResult] = await Promise.all([
          as("capAway").confirmScore({ reportId }),
          as("capAway2").disputeScore({ reportId }),
        ]);
        expect([confirmed.ok, disputedResult.ok].filter(Boolean)).toHaveLength(1);

        const report = await reportRow(reportId);
        const scores = await scoresOf(gameId);
        if (confirmed.ok) {
          expect(report).toMatchObject({ status: "CONFIRMED", disputedById: null });
          expect(scores).toMatchObject({ homeScore: 3, awayScore: 1 });
          expect(disputedResult).toEqual({
            ok: false,
            error: { code: "NOT_PENDING", status: "CONFIRMED" },
          });
        } else {
          expect(report).toMatchObject({ status: "DISPUTED", confirmedById: null });
          expect(scores).toMatchObject({ homeScore: null, awayScore: null });
          expect(confirmed).toEqual({
            ok: false,
            error: { code: "NOT_PENDING", status: "DISPUTED" },
          });
        }
      }
    });
  });

  describe("resolveDispute", () => {
    it.each([
      ["capHome", "FORBIDDEN"],
      ["capAway", "FORBIDDEN"],
      ["playerHome", "FORBIDDEN"],
      ["coordOther", "FORBIDDEN"],
      ["outsider", "FORBIDDEN"],
      [null, "UNAUTHENTICATED"],
    ] as const)("rejects %s with %s and changes nothing", async (name, code) => {
      const { gameId, reportId } = await disputed();
      expect(await as(name).resolveDispute({ reportId, homeScore: 1, awayScore: 3 })).toEqual({
        ok: false,
        error: { code },
      });
      expect((await reportRow(reportId)).status).toBe("DISPUTED");
      expect((await scoresOf(gameId)).homeScore).toBeNull();
    });

    it("lets the league's coordinator set the final score, and logs it", async () => {
      const { gameId, reportId } = await disputed();
      expect(await as("coord").resolveDispute({ reportId, homeScore: 1, awayScore: 3 })).toEqual({
        ok: true,
        value: { homeScore: 1, awayScore: 3 },
      });
      expect(await reportRow(reportId)).toMatchObject({
        status: "RESOLVED",
        resolvedById: userIds.get("coord"),
        resolvedAt: NOW,
        homeScore: 1,
        awayScore: 3,
      });
      expect(await scoresOf(gameId)).toEqual({
        homeScore: 1,
        awayScore: 3,
        status: "COMPLETED",
      });
      expect(logs).toContainEqual({
        event: "score.resolved",
        leagueId: ids.league,
        gameId,
        reportId,
        userId: userIds.get("coord"),
        at: NOW.toISOString(),
        reported: { homeScore: 3, awayScore: 1 },
        final: { homeScore: 1, awayScore: 3 },
      });
      expect(JSON.stringify(logs)).not.toContain("@example.edu");
    });

    it("treats a resolution as final", async () => {
      const { gameId, reportId } = await disputed();
      await as("coord").resolveDispute({ reportId, homeScore: 2, awayScore: 2 });
      expect(await as("coord").resolveDispute({ reportId, homeScore: 9, awayScore: 0 })).toEqual({
        ok: false,
        error: { code: "FINAL" },
      });
      expect(await as("capAway").confirmScore({ reportId })).toMatchObject({
        ok: false,
        error: { code: "NOT_PENDING" },
      });
      expect(await as("capAway").disputeScore({ reportId })).toMatchObject({
        ok: false,
        error: { code: "NOT_PENDING" },
      });
      expect(await as("capHome").reportScore({ gameId, homeScore: 9, awayScore: 0 })).toEqual({
        ok: false,
        error: { code: "REPORT_EXISTS", status: "RESOLVED" },
      });
      expect(await scoresOf(gameId)).toMatchObject({ homeScore: 2, awayScore: 2 });
    });

    it.each([
      ["cancelled", { status: "CANCELLED" as const }, "CANCELLED", "CANCELLED"],
      ["unpublished", { published: false }, "NOT_PUBLISHED", "SCHEDULED"],
    ] as const)(
      "does not resolve or count a score once the game is %s",
      async (_label, change, reason, status) => {
        const { gameId, reportId } = await disputed();
        await db.game.update({ where: { id: gameId }, data: change });
        expect(await as("coord").resolveDispute({ reportId, homeScore: 1, awayScore: 3 })).toEqual({
          ok: false,
          error: { code: "NOT_REPORTABLE", reason },
        });
        expect(await reportRow(reportId)).toMatchObject({ status: "DISPUTED", resolvedById: null });
        expect(await scoresOf(gameId)).toEqual({ homeScore: null, awayScore: null, status });
      },
    );

    it("only resolves disputed reports", async () => {
      const { reportId } = await reported();
      expect(await as("coord").resolveDispute({ reportId, homeScore: 1, awayScore: 0 })).toEqual({
        ok: false,
        error: { code: "NOT_DISPUTED", status: "PENDING" },
      });
    });
  });

  describe("reads", () => {
    it("shows each captain what they can do on their team's games", async () => {
      const fresh = await game();
      const { gameId: pending } = await reported();
      const hidden = await game({ published: false });

      const home = await as("capHome").getTeamScores(ids.home);
      if (!home.ok) throw new Error(home.error.code);
      const byId = new Map(home.value.games.map((g) => [g.gameId, g]));
      expect(byId.get(fresh)?.action).toBe("REPORT");
      expect(byId.get(pending)?.action).toBe("NONE");
      expect(byId.has(hidden)).toBe(false);

      const away = await as("capAway").getTeamScores(ids.away);
      if (!away.ok) throw new Error(away.error.code);
      const awayPending = away.value.games.find((g) => g.gameId === pending);
      expect(awayPending).toMatchObject({
        action: "RESPOND",
        side: "AWAY",
        report: { status: "PENDING", homeScore: 3, awayScore: 1, reportingTeamName: "Home" },
      });
    });

    it("lets the team's players and the coordinator look, with no actions", async () => {
      for (const name of ["playerHome", "coord"]) {
        const result = await as(name).getTeamScores(ids.home);
        if (!result.ok) throw new Error(result.error.code);
        expect(result.value.games.every((g) => g.action === "NONE")).toBe(true);
      }
    });

    it.each([
      ["capBystander", "FORBIDDEN"],
      ["playerAway", "FORBIDDEN"],
      ["coordOther", "FORBIDDEN"],
      ["outsider", "FORBIDDEN"],
      [null, "UNAUTHENTICATED"],
    ] as const)("hides a team's scores from %s", async (name, code) => {
      expect(await as(name).getTeamScores(ids.home)).toEqual({ ok: false, error: { code } });
    });

    it("lists open disputes for the coordinator, with no emails", async () => {
      const { reportId } = await disputed();
      const result = await as("coord").listOpenDisputes(ids.league);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.find((d) => d.reportId === reportId)).toMatchObject({
        homeTeam: "Home",
        awayTeam: "Away",
        reportingTeam: "Home",
        disputingTeam: "Away",
        reported: { homeScore: 3, awayScore: 1 },
        disputedBy: "capAway",
        disputedAt: NOW,
        note: "was 1-3",
      });
      expect(result.value.every((d) => d.reportId && d.disputedAt)).toBe(true);
      expect(JSON.stringify(result.value)).not.toContain("@example.edu");
    });

    it.each([
      ["cancelled", { status: "CANCELLED" as const }],
      ["unpublished", { published: false }],
    ] as const)(
      "leaves a dispute off the open list once the game is %s",
      async (_label, change) => {
        const { gameId, reportId } = await disputed();
        await db.game.update({ where: { id: gameId }, data: change });
        const result = await as("coord").listOpenDisputes(ids.league);
        if (!result.ok) throw new Error(result.error.code);
        expect(result.value.map((d) => d.reportId)).not.toContain(reportId);
      },
    );

    it.each([
      ["capHome", "FORBIDDEN"],
      ["coordOther", "FORBIDDEN"],
      [null, "UNAUTHENTICATED"],
    ] as const)("hides open disputes from %s", async (name, code) => {
      expect(await as(name).listOpenDisputes(ids.league)).toEqual({ ok: false, error: { code } });
    });
  });
});
