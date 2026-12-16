import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPublicRead } from "@/server/publicReadService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("public standings against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const leagueIds: string[] = [];
  const ids = { published: "", unpublished: "" };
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
      divisions,
    }: { published: boolean; divisions: { teams: number; games: GameSpec[] }[] },
  ): Promise<string> {
    const created = await db.league.create({
      data: {
        name: `${name} ${run}`,
        sport: "soccer",
        timeZone: "America/New_York",
        seasonStart: new Date("2027-01-04"),
        seasonEnd: new Date("2027-03-31"),
        playoffTeams: 4,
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

  it("seeds the playoff bracket per division, or null when a division is too small", async () => {
    const standings = await publicRead().getPublishedStandings(ids.published);
    const [a, b] = standings?.divisions ?? [];
    const name = (teamId: string) => a.rows.find((r) => r.teamId === teamId)?.teamName;

    expect(
      a.bracket?.map((m) => [m.highSeed, name(m.highTeamId), m.lowSeed, name(m.lowTeamId)]),
    ).toEqual([
      [1, "D0 Team 3", 4, "D0 Team 2"],
      [2, "D0 Team 0", 3, "D0 Team 1"],
    ]);
    expect(b.bracket).toBeNull();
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
