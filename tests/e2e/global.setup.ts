import { clerkSetup } from "@clerk/testing/playwright";
import { canRunSignedInFlows, ensureClerkUsers } from "./helpers/users";

/**
 * Gets a Clerk testing token (so bot protection lets the test browser through) and makes
 * sure the test users exist. Locally, without Clerk keys and a database, the signed-in
 * flows skip themselves; in CI they are required.
 */
export default async function globalSetup(): Promise<void> {
  if (!canRunSignedInFlows()) {
    if (process.env.CI) {
      throw new Error(
        "E2E in CI needs CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, DATABASE_URL and DATABASE_URL_UNPOOLED",
      );
    }
    console.warn(
      "Signed-in E2E flows skipped: they need Clerk keys and a database, and E2E_ALLOW_DEV_DB=1 outside CI",
    );
    return;
  }
  // dotenv: false keeps clerkSetup from reading .env files; keys come from the environment.
  await clerkSetup({ dotenv: false });
  await ensureClerkUsers();
}
