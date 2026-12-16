import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import { createPublicRead } from "@/server/publicReadService";
import { createScoreService } from "@/server/scoreService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("public standings against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const leagueIds: string[] = [];
  const ids = { published: "", unpublished: "", oddPlayoff: "" };
  const publicRead = () => createPublicRead(db);

  type GameSpec = {
    home: number;
    away: number;
    score?: [number, number];
    published?: boolean;
  };

  /** A league whose divisions hold the given team counts and games (team indexes per division). */
  async function league(
    name: string,
    {
      published,
      playoffTeams = 4,
      divisions,
    }: {
      published: boolean;
      playoffTeams?: number;
      divisions: { teams: number; games: GameSpec[] }[];
    },
  ): Promise<string> {
    const created = await db.league.create({
      data: {
        name: `${name} ${run}`,
        sport: "soccer",
        timeZone: "America/New_York",
        seasonStart: new Date("2027-01-04"),
        seasonEnd: new Date("2027-03-31"),
        playoffTeams,
        publishedAt: published ? new Date("2027-01-02T12:00:00Z") : null,
      },
    });
    leagueIds.push(created.id);

    for (const [d, spec] of divisions.entries()) {
      const division = await db.division.create({
        data: { leagueId: created.id, name: `Division ${String.fromCharCode(65 + d)}` },
      });
      const teamIds: string[] = [];
      for (let t = 0; t < spec.teams; t++) {
        const team = await db.team.create({
          data: { leagueId: created.id, divisionId: division.id, name: `D${d} Team ${t}` },
        });
        teamIds.push(team.id);
      }
      for (const [round, game] of spec.games.entries()) {
        await db.game.create({
          data: {
            leagueId: created.id,
            divisionId: division.id,
            homeTeamId: teamIds[game.home],
            awayTeamId: teamIds[game.away],
            round: round + 1,
            published: game.published ?? published,
            status: game.score ? "COMPLETED" : "SCHEDULED",
            homeScore: game.score?.[0] ?? null,
            awayScore: game.score?.[1] ?? null,
          },
        });
      }
    }
    return created.id;
  }

  beforeAll(async () => {
    db = createTestDb();
    ids.published = await league("Standings", {
      published: true,
      divisions: [
        {
          teams: 4,
          games: [
            { home: 0, away: 1, score: [2, 1] },
            { home: 2, away: 3, score: [0, 3] },
            { home: 0, away: 3, score: [1, 1] },
            // No confirmed score yet: must not count.
            { home: 1, away: 2 },
            // Scored but not published: must not count.
            { home: 1, away: 2, score: [9, 0], published: false },
          ],
        },
        { teams: 3, games: [{ home: 0, away: 1, score: [4, 0] }] },
      ],
    });
    ids.unpublished = await league("Hidden", {
      published: false,
      divisions: [{ teams: 4, games: [{ home: 0, away: 1, score: [1, 0] }] }],
    });

    ids.oddPlayoff = await league("Odd playoff", {
      published: true,
      playoffTeams: 3,
      divisions: [{ teams: 4, games: [] }],
    });

    // A captain with an email on a published team, to prove it never leaks.
    const team = await db.team.findFirstOrThrow({ where: { leagueId: ids.published } });
    const user = await db.user.create({
      data: { clerkId: `clerk_captain_${run}`, email: `captain_${run}@example.edu` },
    });
    await db.membership.create({
      data: { userId: user.id, leagueId: ids.published, role: "CAPTAIN", teamId: team.id },
    });
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { id: { in: leagueIds } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  it("returns null for an unpublished league, so not even its name leaks", async () => {
    expect(await publicRead().getPublishedStandings(ids.unpublished)).toBeNull();
  });

  it("returns null for an unknown or malformed league id", async () => {
    expect(await publicRead().getPublishedStandings(`missing-${run}`)).toBeNull();
    expect(await publicRead().getPublishedStandings("")).toBeNull();
    expect(await publicRead().getPublishedStandings({ id: ids.published })).toBeNull();
  });

  it("ranks each division from confirmed scores of published games only", async () => {
    const standings = await publicRead().getPublishedStandings(ids.published);
    expect(standings?.league).toEqual({ name: `Standings ${run}`, sport: "soccer" });
    expect(standings?.playoffTeams).toBe(4);

    const [a, b] = standings?.divisions ?? [];
    expect(a.division).toBe("Division A");
    expect(
      a.rows.map((r) => [
        r.teamName,
        r.rank,
        r.wins,
        r.losses,
        r.ties,
        r.pointsFor,
        r.pointsAgainst,
      ]),
    ).toEqual([
      // D0 Team 3 and D0 Team 0 both have 1 win; they tied head-to-head, Team 3 has the better diff.
      ["D0 Team 3", 1, 1, 0, 1, 4, 1],
      ["D0 Team 0", 2, 1, 0, 1, 3, 2],
      ["D0 Team 1", 3, 0, 1, 0, 1, 2],
      ["D0 Team 2", 4, 0, 1, 0, 0, 3],
    ]);
    expect(b.division).toBe("Division B");
    expect(b.rows.map((r) => r.teamName)).toEqual(["D1 Team 0", "D1 Team 2", "D1 Team 1"]);
  });

  it("seeds the playoff bracket per division, or says the division is too small", async () => {
    const standings = await publicRead().getPublishedStandings(ids.published);
    const [a, b] = standings?.divisions ?? [];
    const name = (teamId: string) => a.rows.find((r) => r.teamId === teamId)?.teamName;

    if (!a.bracket.ok) throw new Error(`no bracket: ${a.bracket.error.code}`);
    expect(
      a.bracket.value.map((m) => [m.highSeed, name(m.highTeamId), m.lowSeed, name(m.lowTeamId)]),
    ).toEqual([
      [1, "D0 Team 3", 4, "D0 Team 2"],
      [2, "D0 Team 0", 3, "D0 Team 1"],
    ]);
    expect(b.bracket).toEqual({
      ok: false,
      error: { code: "NOT_ENOUGH_TEAMS", size: 4, teams: 3 },
    });
  });

  it("tells an odd playoff size apart from too few teams", async () => {
    const standings = await publicRead().getPublishedStandings(ids.oddPlayoff);
    expect(standings?.playoffTeams).toBe(3);
    expect(standings?.divisions[0].bracket).toEqual({
      ok: false,
      error: { code: "INVALID_BRACKET_SIZE", size: 3 },
    });
  });

  it("never returns emails, rosters, RSVPs or user ids", async () => {
    const standings = await publicRead().getPublishedStandings(ids.published);
    const json = JSON.stringify(standings);
    expect(json).not.toContain("@example.edu");
    expect(json).not.toContain("clerk_");
    for (const division of standings?.divisions ?? []) {
      for (const row of division.rows) {
        expect(Object.keys(row).sort()).toEqual(
          [
            "teamId",
            "teamName",
            "rank",
            "played",
            "wins",
            "losses",
            "ties",
            "pointsFor",
            "pointsAgainst",
            "pointDiff",
          ].sort(),
        );
      }
    }
  });
});

describe.skipIf(!hasTestDb)("public standings follow the score reporting flow", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const NOW = new Date("2027-02-01T12:00:00Z");
  const ids = { league: "", division: "", venue: "", home: "", away: "" };
  let slotDay = 0;

  const scores = (name: string) => {
    const identity: Identity = {
      currentClerkUserId: async () => clerk(name),
      profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
    };
    return createScoreService({
      db,
      auth: createAuth({ identity, store: prismaAuthStore(db) }),
      now: () => NOW,
      log: () => {},
    });
  };

  async function captain(name: string, teamId: string): Promise<void> {
    const user = await db.user.create({
      data: { clerkId: clerk(name), email: `${name}_${run}@example.edu` },
    });
    await db.membership.create({
      data: { userId: user.id, leagueId: ids.league, role: "CAPTAIN", teamId },
    });
  }

  /** A published Home vs Away game that started an hour before NOW. */
  async function startedGame(): Promise<string> {
    const slot = await db.timeSlot.create({
      data: {
        leagueId: ids.league,
        venueId: ids.venue,
        date: new Date(Date.UTC(2027, 0, 1 + slotDay++)),
        start: "19:00",
        durationMinutes: 60,
        startsAt: new Date(NOW.getTime() - 3600_000),
      },
    });
    const game = await db.game.create({
      data: {
        leagueId: ids.league,
        divisionId: ids.division,
        homeTeamId: ids.home,
        awayTeamId: ids.away,
        timeSlotId: slot.id,
        round: 1,
        published: true,
      },
    });
    return game.id;
  }

  async function homeRecord(): Promise<[number, number, number]> {
    const standings = await createPublicRead(db).getPublishedStandings(ids.league);
    const home = standings?.divisions[0].rows.find((r) => r.teamId === ids.home);
    if (!home) throw new Error("no row for the home team");
    return [home.wins, home.losses, home.played];
  }

  beforeAll(async () => {
    db = createTestDb();
    const league = await db.league.create({
      data: {
        name: `Score flow ${run}`,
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
    ids.league = league.id;
    ids.division = league.divisions[0].id;
    ids.venue = league.venues[0].id;
    const team = (name: string) =>
      db.team.create({ data: { leagueId: ids.league, divisionId: ids.division, name } });
    ids.home = (await team("Home")).id;
    ids.away = (await team("Away")).id;
    await captain("capHome", ids.home);
    await captain("capAway", ids.away);
  });

  afterAll(async () => {
    await db.league.deleteMany({ where: { id: ids.league } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: `_${run}` } } });
    await db.$disconnect();
  });

  it("ignores pending and disputed reports, and counts a confirmed one", async () => {
    const pendingGame = await startedGame();
    const pending = await scores("capHome").reportScore({
      gameId: pendingGame,
      homeScore: 3,
      awayScore: 1,
    });
    expect(pending.ok).toBe(true);
    expect(await homeRecord()).toEqual([0, 0, 0]);

    if (!pending.ok) return;
    const disputed = await scores("capAway").disputeScore({ reportId: pending.value.reportId });
    expect(disputed.ok).toBe(true);
    expect(await homeRecord()).toEqual([0, 0, 0]);

    const confirmedGame = await startedGame();
    const report = await scores("capHome").reportScore({
      gameId: confirmedGame,
      homeScore: 2,
      awayScore: 0,
    });
    if (!report.ok) throw new Error(`report failed: ${report.error.code}`);
    expect((await scores("capAway").confirmScore({ reportId: report.value.reportId })).ok).toBe(
      true,
    );
    expect(await homeRecord()).toEqual([1, 0, 1]);
  });
});
