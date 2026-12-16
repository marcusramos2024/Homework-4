import { createClerkClient } from "@clerk/backend";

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

/** True when Clerk keys and a database are available, so the signed-in flows can run. */
export function canRunSignedInFlows(): boolean {
  return Boolean(
    process.env.CLERK_SECRET_KEY &&
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
    process.env.DATABASE_URL,
  );
}

function clerkClient(): ReturnType<typeof createClerkClient> {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) throw new Error("CLERK_SECRET_KEY is not set");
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
