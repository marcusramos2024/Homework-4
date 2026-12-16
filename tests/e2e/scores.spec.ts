import { expect, test } from "@playwright/test";
import { isoDay, publicPage, signedInPage } from "./helpers/session";
import { lit, runSql } from "./helpers/sql";
import { E2E_USERS, canRunSignedInFlows, ensureClerkUsers } from "./helpers/users";

// docs/testing.md E2E flow 2 (#16): a captain reports a score, the other captain confirms
// it, and the public page updates. There is no UI for granting captain roles yet, so the
// league, a game that has already started, and both captaincies are seeded directly.
test.describe("score flow", () => {
  test.skip(!canRunSignedInFlows(), "needs Clerk keys and a database");

  const suffix = Date.now().toString(36);
  const ids = {
    league: `e2e_league_${suffix}`,
    division: `e2e_division_${suffix}`,
    homeTeam: `e2e_home_${suffix}`,
    awayTeam: `e2e_away_${suffix}`,
    venue: `e2e_venue_${suffix}`,
    slot: `e2e_slot_${suffix}`,
    game: `e2e_game_${suffix}`,
  };
  const names = { home: `Home ${suffix}`, away: `Away ${suffix}` };

  test.beforeAll(async () => {
    const clerkIds = await ensureClerkUsers();
    const yesterday = isoDay(-1);

    const users = (["homeCaptain", "awayCaptain"] as const).map(
      (key) =>
        `INSERT INTO "User" (id, "clerkId", email, "displayName", "updatedAt")
         VALUES (${lit(`e2e_user_${key}_${suffix}`)}, ${lit(clerkIds[key])}, ${lit(E2E_USERS[key].email)},
                 ${lit(E2E_USERS[key].firstName)}, now())
         ON CONFLICT ("clerkId") DO NOTHING;`,
    );
    const captaincy = (key: "homeCaptain" | "awayCaptain", teamId: string) =>
      `INSERT INTO "Membership" (id, "userId", "leagueId", role, "teamId", "grantedAt")
       SELECT ${lit(`e2e_member_${key}_${suffix}`)}, id, ${lit(ids.league)}, 'CAPTAIN', ${lit(teamId)}, now()
       FROM "User" WHERE "clerkId" = ${lit(clerkIds[key])};`;

    runSql(
      [
        ...users,
        `INSERT INTO "League" (id, name, sport, "seasonStart", "seasonEnd", "timeZone", "publishedAt", "updatedAt")
         VALUES (${lit(ids.league)}, ${lit(`E2E Scores ${suffix}`)}, 'Volleyball',
                 ${lit(isoDay(-30))}, ${lit(isoDay(30))}, 'UTC', now(), now());`,
        `INSERT INTO "Division" (id, "leagueId", name) VALUES (${lit(ids.division)}, ${lit(ids.league)}, 'Open');`,
        `INSERT INTO "Team" (id, "leagueId", "divisionId", name) VALUES
           (${lit(ids.homeTeam)}, ${lit(ids.league)}, ${lit(ids.division)}, ${lit(names.home)}),
           (${lit(ids.awayTeam)}, ${lit(ids.league)}, ${lit(ids.division)}, ${lit(names.away)});`,
        `INSERT INTO "Venue" (id, "leagueId", name) VALUES (${lit(ids.venue)}, ${lit(ids.league)}, 'Court 1');`,
        `INSERT INTO "TimeSlot" (id, "leagueId", "venueId", date, start, "durationMinutes", "startsAt")
         VALUES (${lit(ids.slot)}, ${lit(ids.league)}, ${lit(ids.venue)}, ${lit(yesterday)}, '19:00', 60,
                 ${lit(`${yesterday} 19:00:00`)});`,
        `INSERT INTO "Game" (id, "leagueId", "divisionId", "homeTeamId", "awayTeamId", "timeSlotId", round, published, "updatedAt")
         VALUES (${lit(ids.game)}, ${lit(ids.league)}, ${lit(ids.division)}, ${lit(ids.homeTeam)},
                 ${lit(ids.awayTeam)}, ${lit(ids.slot)}, 1, true, now());`,
        captaincy("homeCaptain", ids.homeTeam),
        captaincy("awayCaptain", ids.awayTeam),
      ].join("\n"),
    );
  });

  test.afterAll(() => {
    // Cascades to the division, teams, venue, slot, game, score report and memberships.
    runSql(`DELETE FROM "League" WHERE id = ${lit(ids.league)};`);
  });

  test("one captain reports, the other confirms, and the public schedule and standings update", async ({
    browser,
  }) => {
    const reporter = await signedInPage(browser, "homeCaptain");
    await reporter.goto(`/teams/${ids.homeTeam}`);
    await reporter.getByLabel(names.home, { exact: true }).fill("3");
    await reporter.getByLabel(names.away, { exact: true }).fill("1");
    await reporter.getByRole("button", { name: "Report score" }).click();
    await expect(reporter.getByText(/Waiting for .* to confirm/)).toBeVisible();

    const confirmer = await signedInPage(browser, "awayCaptain");
    await confirmer.goto(`/teams/${ids.awayTeam}`);
    await confirmer.getByRole("button", { name: "Confirm" }).click();
    await expect(confirmer.getByText("Final:")).toBeVisible();

    const visitor = await publicPage(browser);
    await visitor.goto(`/leagues/${ids.league}/schedule`);
    await expect(visitor.getByText("Final 3–1")).toBeVisible();

    // Public pages never show captains, rosters or emails.
    const scheduleHtml = await visitor.content();
    for (const user of [E2E_USERS.homeCaptain, E2E_USERS.awayCaptain]) {
      expect(scheduleHtml).not.toContain(user.email);
      expect(scheduleHtml).not.toContain(user.firstName);
    }

    await visitor.getByRole("link", { name: "Standings" }).click();
    await expect(visitor).toHaveURL(new RegExp(`/leagues/${ids.league}/standings$`));

    const rows = visitor.locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText(names.home);
    await expect(rows.nth(0)).toContainText("1-0-0");
    await expect(rows.nth(0)).toContainText("+2");
    await expect(rows.nth(1)).toContainText(names.away);
    await expect(rows.nth(1)).toContainText("0-1-0");
    await expect(rows.nth(1)).toContainText("-2");
    await expect(
      visitor.getByText("Not enough teams in this division for a 4-team bracket."),
    ).toBeVisible();

    const standingsHtml = await visitor.content();
    for (const user of [E2E_USERS.homeCaptain, E2E_USERS.awayCaptain]) {
      expect(standingsHtml).not.toContain(user.email);
      expect(standingsHtml).not.toContain(user.firstName);
    }
  });
});
