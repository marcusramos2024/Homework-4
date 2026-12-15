import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createPublicRead } from "@/server/publicReadService";
import { createRsvpService } from "@/server/rsvpService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("team schedule and RSVPs (US-6) against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const leagueIds: string[] = [];
  const userIds = new Map<string, string>();
  const NOW = new Date("2027-02-01T12:00:00Z");
  const HOUR = 3600_000;
  const ids = { league: "", other: "", venue: "", division: "", home: "", away: "", bystander: "" };
  let slotDay = 0;

  /** A service acting as `name` (or signed out). */
  const as = (name: string | null) => {
    const identity: Identity = {
      currentClerkUserId: async () => (name === null ? null : clerk(name)),
      profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
    };
    return createRsvpService({
      db,
      auth: createAuth({ identity, store: prismaAuthStore(db) }),
      now: () => NOW,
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

  /** A home-vs-away game in its own slot, by default published and starting a day after NOW. */
  async function game({
    published = true,
    startsAt = new Date(NOW.getTime() + 24 * HOUR),
    status = "SCHEDULED" as "SCHEDULED" | "CANCELLED" | "COMPLETED",
    slot = true,
    away = ids.away,
  } = {}): Promise<string> {
    const timeSlot = slot
      ? await db.timeSlot.create({
          data: {
            leagueId: ids.league,
            venueId: ids.venue,
            date: new Date(Date.UTC(2027, 1, 2 + slotDay++)),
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
        awayTeamId: away,
        timeSlotId: timeSlot?.id ?? null,
        round: 1,
        published,
        status,
      },
    });
    return created.id;
  }

  const rsvpsFor = (gameId: string) =>
    db.rsvp.findMany({ where: { gameId }, select: { userId: true, response: true } });

  /** Sets an RSVP and fails the test if the service refuses. */
  async function answer(name: string, gameId: string, response: "YES" | "NO") {
    const result = await as(name).setRsvp({ gameId, response });
    if (!result.ok) throw new Error(`rsvp failed for ${name}: ${result.error.code}`);
  }

  beforeAll(async () => {
    db = createTestDb();
    const league = await db.league.create({
      data: {
        name: `Turnout ${run}`,
        sport: "basketball",
        timeZone: "UTC",
        seasonStart: new Date("2027-01-01"),
        seasonEnd: new Date("2027-04-30"),
        publishedAt: new Date("2026-12-31T00:00:00Z"),
        minRosterSize: 2,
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
    await member("capBystander", ids.league, "CAPTAIN", ids.bystander);
    await member("playerHome", ids.league, "PLAYER", ids.home);
    await member("playerHome2", ids.league, "PLAYER", ids.home);
    await member("playerAway", ids.league, "PLAYER", ids.away);
    await member("playerBystander", ids.league, "PLAYER", ids.bystander);
    await db.user.create({ data: { clerkId: clerk("outsider") } });
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { id: { in: leagueIds } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  describe("setRsvp", () => {
    it("lets a player RSVP yes to their team's game", async () => {
      const gameId = await game();
      const result = await as("playerHome").setRsvp({ gameId, response: "YES" });
      expect(result).toEqual({ ok: true, value: { gameId, response: "YES" } });
      expect(await rsvpsFor(gameId)).toEqual([
        { userId: userIds.get("playerHome"), response: "YES" },
      ]);
    });

    it("lets a player change their answer before the game, keeping one row", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      const result = await as("playerHome").setRsvp({ gameId, response: "NO" });
      expect(result.ok).toBe(true);
      expect(await rsvpsFor(gameId)).toEqual([
        { userId: userIds.get("playerHome"), response: "NO" },
      ]);
    });

    it("lets a player of the away team RSVP to the same game", async () => {
      const gameId = await game();
      expect((await as("playerAway").setRsvp({ gameId, response: "YES" })).ok).toBe(true);
      expect(await rsvpsFor(gameId)).toEqual([
        { userId: userIds.get("playerAway"), response: "YES" },
      ]);
    });

    it("lets a captain RSVP too", async () => {
      const gameId = await game();
      expect((await as("capHome").setRsvp({ gameId, response: "YES" })).ok).toBe(true);
      expect(await rsvpsFor(gameId)).toEqual([{ userId: userIds.get("capHome"), response: "YES" }]);
    });

    it("refuses MAYBE and malformed input, and saves nothing", async () => {
      const gameId = await game();
      for (const input of [
        { gameId, response: "MAYBE" },
        { gameId, response: "yes" },
        { gameId },
        { gameId: "", response: "YES" },
        { gameId: "x".repeat(65), response: "YES" },
        null,
        "YES",
      ]) {
        expect(await as("playerHome").setRsvp(input)).toEqual({
          ok: false,
          error: { code: "INVALID_INPUT" },
        });
      }
      expect(await rsvpsFor(gameId)).toEqual([]);
    });

    it.each([
      ["a player of another team", "playerBystander"],
      ["a captain of another team", "capBystander"],
      ["a signed-in outsider", "outsider"],
      ["the league's coordinator", "coord"],
      ["another league's coordinator", "coordOther"],
    ])("refuses %s with FORBIDDEN and saves nothing", async (_, name) => {
      const gameId = await game();
      expect(await as(name).setRsvp({ gameId, response: "YES" })).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(await rsvpsFor(gameId)).toEqual([]);
    });

    it("refuses a signed-out caller with UNAUTHENTICATED and saves nothing", async () => {
      const gameId = await game();
      expect(await as(null).setRsvp({ gameId, response: "YES" })).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      expect(await rsvpsFor(gameId)).toEqual([]);
    });

    it("answers a missing game like a forbidden one", async () => {
      const missing = { gameId: `missing-${run}`, response: "YES" };
      expect(await as("playerHome").setRsvp(missing)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(await as(null).setRsvp(missing)).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
    });

    it.each([
      ["an unpublished game", { published: false }, "NOT_PUBLISHED"],
      ["a cancelled game", { status: "CANCELLED" as const }, "CANCELLED"],
      ["a completed game", { status: "COMPLETED" as const }, "COMPLETED"],
      ["a game with no slot", { slot: false }, "NO_SLOT"],
      ["a game that has started", { startsAt: new Date(NOW.getTime() - HOUR) }, "STARTED"],
      ["a game starting right now", { startsAt: NOW }, "STARTED"],
    ])("refuses an RSVP to %s and saves nothing", async (_, options, reason) => {
      const gameId = await game(options);
      expect(await as("playerHome").setRsvp({ gameId, response: "YES" })).toEqual({
        ok: false,
        error: { code: "RSVP_CLOSED", reason },
      });
      expect(await rsvpsFor(gameId)).toEqual([]);
    });

    it("keeps the earlier answer when a change comes after the game started", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      await db.timeSlot.updateMany({
        where: { game: { id: gameId } },
        data: { startsAt: new Date(NOW.getTime() - HOUR) },
      });
      expect(await as("playerHome").setRsvp({ gameId, response: "NO" })).toEqual({
        ok: false,
        error: { code: "RSVP_CLOSED", reason: "STARTED" },
      });
      expect(await rsvpsFor(gameId)).toEqual([
        { userId: userIds.get("playerHome"), response: "YES" },
      ]);
    });

    it("refuses and saves nothing if the membership is removed after the auth check", async () => {
      const gameId = await game();
      await member("leaver", ids.league, "PLAYER", ids.home);
      const identity: Identity = {
        currentClerkUserId: async () => clerk("leaver"),
        profile: async (clerkId) => ({ email: null, displayName: clerkId }),
      };
      const real = createAuth({ identity, store: prismaAuthStore(db) });
      // The caller passes the role check, then loses the membership before the write.
      const service = createRsvpService({
        db,
        now: () => NOW,
        auth: {
          requireUser: real.requireUser,
          requireRole: async (leagueId, role) => {
            const result = await real.requireRole(leagueId, role);
            // The service asks for CAPTAIN, then PLAYER: remove it after the last check.
            if (role === "PLAYER") {
              await db.membership.deleteMany({ where: { userId: userIds.get("leaver") } });
            }
            return result;
          },
        },
      });
      expect(await service.setRsvp({ gameId, response: "YES" })).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(await rsvpsFor(gameId)).toEqual([]);
    });

    it("ignores any team or user ID the client adds to the input", async () => {
      const gameId = await game();
      const result = await as("playerHome").setRsvp({
        gameId,
        response: "YES",
        userId: userIds.get("playerAway"),
        teamId: ids.away,
      });
      expect(result.ok).toBe(true);
      expect(await rsvpsFor(gameId)).toEqual([
        { userId: userIds.get("playerHome"), response: "YES" },
      ]);
    });
  });

  describe("getTeamSchedule", () => {
    it("shows a player their team's upcoming published games with their own answer", async () => {
      const upcoming = await game();
      const unanswered = await game({ away: ids.bystander });
      const started = await game({ startsAt: new Date(NOW.getTime() - HOUR) });
      const unpublished = await game({ published: false });
      const completed = await game({ status: "COMPLETED" });
      const cancelled = await game({ status: "CANCELLED" });
      await answer("playerHome", upcoming, "YES");
      await answer("playerHome2", unanswered, "NO");

      const result = await as("playerHome").getTeamSchedule(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.viewer).toBe("PLAYER");
      expect(result.value.team).toEqual({ id: ids.home, name: "Home" });
      expect(result.value.league).toMatchObject({ id: ids.league, published: true });

      const shown = new Map(result.value.games.map((g) => [g.gameId, g]));
      expect(shown.get(upcoming)).toMatchObject({
        side: "HOME",
        myResponse: "YES",
        rsvpOpen: true,
        status: "SCHEDULED",
      });
      // Another player's answer is not the caller's own.
      expect(shown.get(unanswered)).toMatchObject({ myResponse: null, rsvpOpen: true });
      // Still shown, so the team knows, but closed for RSVPs.
      expect(shown.get(cancelled)).toMatchObject({ status: "CANCELLED", rsvpOpen: false });
      expect(shown.has(started)).toBe(false);
      expect(shown.has(unpublished)).toBe(false);
      expect(shown.has(completed)).toBe(false);
    });

    it("shows the away team's captain the same game from their side", async () => {
      const gameId = await game();
      const result = await as("capAway").getTeamSchedule(ids.away);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.viewer).toBe("CAPTAIN");
      expect(result.value.games.find((g) => g.gameId === gameId)?.side).toBe("AWAY");
    });

    it("gives a player no captain-only fields and nothing personal", async () => {
      const gameId = await game();
      await answer("playerHome2", gameId, "YES");
      const result = await as("playerHome").getTeamSchedule(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(Object.keys(result.value).sort()).toEqual(["games", "league", "team", "viewer"]);
      expect(Object.keys(result.value.league)).not.toContain("minRosterSize");
      for (const g of result.value.games) {
        expect(Object.keys(g).sort()).toEqual(
          [
            "awayTeam",
            "date",
            "gameId",
            "homeTeam",
            "myResponse",
            "rsvpOpen",
            "side",
            "start",
            "status",
            "venue",
          ].sort(),
        );
      }
      const json = JSON.stringify(result.value);
      expect(json).not.toContain("@example.edu");
      expect(json).not.toContain("playerHome2");
      for (const userId of userIds.values()) expect(json).not.toContain(userId);
    });

    it.each([
      ["a player of another team", "playerAway"],
      ["a captain of another team", "capAway"],
      ["a signed-in outsider", "outsider"],
      ["the league's coordinator", "coord"],
    ])("refuses %s with FORBIDDEN", async (_, name) => {
      expect(await as(name).getTeamSchedule(ids.home)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("refuses a signed-out caller with UNAUTHENTICATED", async () => {
      expect(await as(null).getTeamSchedule(ids.home)).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
    });

    it("answers a missing team like a forbidden one, and rejects a malformed ID", async () => {
      expect(await as("playerHome").getTeamSchedule(`missing-${run}`)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(await as("playerHome").getTeamSchedule({ teamId: ids.home })).toEqual({
        ok: false,
        error: { code: "INVALID_INPUT" },
      });
    });
  });

  describe("getTeamRsvps", () => {
    it("shows a player their own team's answers only, without counts", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      await answer("capHome", gameId, "NO");
      await answer("playerAway", gameId, "YES");

      const result = await as("playerHome").getTeamRsvps(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.viewer).toBe("PLAYER");
      const entry = result.value.games.find((g) => g.gameId === gameId);
      expect(entry).toEqual({
        gameId,
        responses: [
          { name: "playerHome", response: "YES", mine: true },
          { name: "capHome", response: "NO", mine: false },
        ],
      });
      // Captain-only: no turnout for a player.
      for (const g of result.value.games)
        expect(Object.keys(g).sort()).toEqual(["gameId", "responses"]);
      const json = JSON.stringify(result.value);
      expect(json).not.toContain("playerAway");
      expect(json).not.toContain("@example.edu");
      for (const userId of userIds.values()) expect(json).not.toContain(userId);
    });

    it("shows the other team only its own answers to the same game", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      await answer("playerAway", gameId, "NO");
      const result = await as("playerAway").getTeamRsvps(ids.away);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.games.find((g) => g.gameId === gameId)?.responses).toEqual([
        { name: "playerAway", response: "NO", mine: true },
      ]);
    });

    it("gives the captain the yes count with a warning below the minimum roster size", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      await answer("playerHome2", gameId, "NO");
      await answer("playerAway", gameId, "YES");

      const result = await as("capHome").getTeamRsvps(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.viewer).toBe("CAPTAIN");
      expect(result.value.games.find((g) => g.gameId === gameId)?.turnout).toEqual({
        yes: 1,
        no: 1,
        minimum: 2,
        belowMinimum: true,
      });
    });

    it("drops the warning once enough of the team says yes", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      await answer("capHome", gameId, "YES");
      const result = await as("capHome").getTeamRsvps(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.games.find((g) => g.gameId === gameId)?.turnout).toEqual({
        yes: 2,
        no: 0,
        minimum: 2,
        belowMinimum: false,
      });
    });

    it("warns the captain about a game nobody has answered yet", async () => {
      const gameId = await game();
      const result = await as("capHome").getTeamRsvps(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.games.find((g) => g.gameId === gameId)).toEqual({
        gameId,
        responses: [],
        turnout: { yes: 0, no: 0, minimum: 2, belowMinimum: true },
      });
    });

    it("leaves out games that started, so old answers drop off", async () => {
      const gameId = await game({ startsAt: new Date(NOW.getTime() - HOUR) });
      const result = await as("capHome").getTeamRsvps(ids.home);
      if (!result.ok) throw new Error(result.error.code);
      expect(result.value.games.some((g) => g.gameId === gameId)).toBe(false);
    });

    it.each([
      ["a player of another team", "playerAway"],
      ["a captain of another team", "capBystander"],
      ["a signed-in outsider", "outsider"],
      ["the league's coordinator", "coord"],
      ["another league's coordinator", "coordOther"],
    ])("refuses %s with FORBIDDEN", async (_, name) => {
      expect(await as(name).getTeamRsvps(ids.home)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });

    it("refuses a signed-out caller with UNAUTHENTICATED", async () => {
      expect(await as(null).getTeamRsvps(ids.home)).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
    });

    it("answers a missing team like a forbidden one", async () => {
      expect(await as("playerHome").getTeamRsvps(`missing-${run}`)).toEqual({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    });
  });

  describe("listMyTeams", () => {
    it("lists the teams a player or captain belongs to", async () => {
      expect(await as("playerHome").listMyTeams()).toEqual({
        ok: true,
        value: [{ teamId: ids.home, teamName: "Home", leagueId: ids.league, role: "PLAYER" }],
      });
      expect(await as("capAway").listMyTeams()).toEqual({
        ok: true,
        value: [{ teamId: ids.away, teamName: "Away", leagueId: ids.league, role: "CAPTAIN" }],
      });
    });

    it("lists a team once for someone who is both its captain and a player", async () => {
      await member("dual", ids.league, "PLAYER", ids.bystander);
      await member("dual", ids.league, "CAPTAIN", ids.bystander);
      expect(await as("dual").listMyTeams()).toEqual({
        ok: true,
        value: [
          { teamId: ids.bystander, teamName: "Bystander", leagueId: ids.league, role: "CAPTAIN" },
        ],
      });
    });

    it("lists nothing for a coordinator, and refuses a signed-out caller", async () => {
      expect(await as("coord").listMyTeams()).toEqual({ ok: true, value: [] });
      expect(await as(null).listMyTeams()).toEqual({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
    });
  });

  describe("public read", () => {
    it("never returns RSVPs, rosters or user details on the public schedule", async () => {
      const gameId = await game();
      await answer("playerHome", gameId, "YES");
      await answer("playerAway", gameId, "NO");

      const schedule = await createPublicRead(db).getPublishedSchedule(ids.league);
      expect(schedule?.games.some((g) => g.id === gameId)).toBe(true);
      const json = JSON.stringify(schedule);
      expect(json).not.toMatch(/rsvp|response|"YES"|"NO"|roster|member/i);
      expect(json).not.toContain("@example.edu");
      for (const name of userIds.keys()) expect(json).not.toContain(name);
      for (const userId of userIds.values()) expect(json).not.toContain(userId);
    });
  });
});
