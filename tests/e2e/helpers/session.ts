import type { Browser, Page } from "@playwright/test";
import { clerk } from "@clerk/testing/playwright";
import { E2E_USERS, type E2EUser } from "./users";

/** A fresh browser context signed in as one of the test users. */
export async function signedInPage(browser: Browser, user: E2EUser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/");
  await clerk.signIn({ page, emailAddress: E2E_USERS[user].email });
  return page;
}

/** A fresh, signed-out browser context: what the public sees. */
export async function publicPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

/** A local calendar date `days` from today, as YYYY-MM-DD. */
export function isoDay(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
