import { createClerkClient } from "@clerk/nextjs/server";

/**
 * Test users in the Clerk dev instance. `+clerk_test` marks them as Clerk test addresses:
 * no real mail is ever sent. Global setup creates them once; later runs reuse them.
 */
export const E2E_USERS = {
  coordinator: {
    email: "fixture-e2e-coordinator+clerk_test@example.com",
    firstName: "E2E Coordinator",
  },
  homeCaptain: { email: "fixture-e2e-home+clerk_test@example.com", firstName: "E2E Home Captain" },
  awayCaptain: { email: "fixture-e2e-away+clerk_test@example.com", firstName: "E2E Away Captain" },
} as const;

export type E2EUser = keyof typeof E2E_USERS;

/**
 * True when the signed-in flows can run: Clerk keys, a database, and a throwaway database to
 * seed. CI's database is a container; locally the seed would hit the Neon dev branch, so it
 * needs an explicit E2E_ALLOW_DEV_DB=1.
 */
export function canRunSignedInFlows(): boolean {
  return Boolean(
    process.env.CLERK_SECRET_KEY &&
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
    process.env.DATABASE_URL &&
    process.env.DATABASE_URL_UNPOOLED &&
    (process.env.CI || process.env.E2E_ALLOW_DEV_DB === "1"),
  );
}

function clerkClient(): ReturnType<typeof createClerkClient> {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) throw new Error("CLERK_SECRET_KEY is not set");
  // Test users must only ever be created in a Clerk dev instance.
  if (!secretKey.startsWith("sk_test_")) {
    throw new Error("E2E needs a Clerk dev instance key (sk_test_...), never a production key");
  }
  return createClerkClient({ secretKey });
}

/** Creates any missing test user and returns each user's Clerk ID. */
export async function ensureClerkUsers(): Promise<Record<E2EUser, string>> {
  const clerk = clerkClient();
  const ids = {} as Record<E2EUser, string>;
  for (const [key, user] of Object.entries(E2E_USERS) as [E2EUser, (typeof E2E_USERS)[E2EUser]][]) {
    const existing = await clerk.users.getUserList({ emailAddress: [user.email] });
    const found = existing.data[0];
    ids[key] = found
      ? found.id
      : (
          await clerk.users.createUser({
            emailAddress: [user.email],
            firstName: user.firstName,
            skipPasswordRequirement: true,
          })
        ).id;
  }
  return ids;
}
