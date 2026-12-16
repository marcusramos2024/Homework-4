import { expect, test } from "@playwright/test";
import { isoDay, publicPage, signedInPage } from "./helpers/session";
import { lit, runSql } from "./helpers/sql";
import { E2E_USERS, canRunSignedInFlows } from "./helpers/users";

// docs/testing.md E2E flow 1 (#16): a coordinator creates a league, generates a schedule
// and publishes it, and the public schedule shows it.
test.describe("coordinator flow", () => {
  test.skip(!canRunSignedInFlows(), "needs Clerk keys and a database");

  let leagueId = "";
  test.afterAll(() => {
    // Cascades to everything the flow created, so local runs leave nothing behind.
    if (leagueId) runSql(`DELETE FROM "League" WHERE id = ${lit(leagueId)};`);
  });

  test("creates a league, generates and publishes a schedule, and the public sees it", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "coordinator");
    const leagueName = `E2E League ${Date.now().toString(36)}`;

    await page.goto("/leagues/new");
    await page.getByLabel("League name").fill(leagueName);
    await page.getByLabel("Sport", { exact: true }).fill("Basketball");
    await page.getByLabel("Season starts").fill(isoDay(7));
    await page.getByLabel("Season ends").fill(isoDay(60));
    await page.getByRole("button", { name: "Create league" }).click();
    await page.waitForURL(/\/leagues\/[^/]+\/manage$/);
    leagueId = new URL(page.url()).pathname.split("/")[2];

    for (const team of ["Hawks", "Owls"]) {
      await page.getByLabel("New team").fill(team);
      await page.getByRole("button", { name: "Add team" }).click();
      await expect(page.locator(`input[name="name"][value="${team}"]`)).toBeVisible();
    }

    await page.getByLabel("New venue").fill("Main Gym");
    await page.getByRole("button", { name: "Add venue" }).click();
    await expect(page.locator('input[name="name"][value="Main Gym"]')).toBeVisible();

    const slotDate = isoDay(14);
    await page.getByLabel("Date", { exact: true }).fill(slotDate);
    await page.getByLabel("Start", { exact: true }).fill("19:00");
    await page.getByLabel("Minutes", { exact: true }).fill("60");
    await page.getByRole("button", { name: "Add slot" }).click();
    await expect(page.locator(`input[name="date"][value="${slotDate}"]`)).toBeVisible();

    await page.getByRole("button", { name: "Generate schedule" }).click();
    await expect(page.getByText(/Generated 1 games/)).toBeVisible();
    await page.getByRole("button", { name: "Publish schedule" }).click();
    await expect(
      page.getByText(/Published 1 games|The schedule is published/).first(),
    ).toBeVisible();

    const visitor = await publicPage(browser);
    await visitor.goto(`/leagues/${leagueId}/schedule`);
    await expect(visitor.getByRole("heading", { name: leagueName })).toBeVisible();
    await expect(visitor.getByText(/Hawks\s+vs\s+Owls|Owls\s+vs\s+Hawks/)).toBeVisible();
    await expect(visitor.getByText("Main Gym", { exact: false })).toBeVisible();

    const html = await visitor.content();
    expect(html).not.toContain(E2E_USERS.coordinator.email);
    expect(html).not.toContain(E2E_USERS.coordinator.firstName);
  });
});
