import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { createAuth, verifiedEmail, type Identity } from "./authCore";
import { prismaAuthStore } from "./authStore";
import { db } from "./db";

// Clerk tells us who is signed in. That's all we take from it: roles and team IDs
// come from our Membership table (ADR-7), never from Clerk metadata or the client.
const clerkIdentity: Identity = {
  async currentClerkUserId() {
    const { userId } = await auth();
    return userId;
  },
  async profile(clerkId) {
    const user = await (await clerkClient()).users.getUser(clerkId);
    return {
      email: verifiedEmail(user.primaryEmailAddress),
      displayName: user.fullName ?? user.username ?? null,
    };
  },
};

/**
 * Server-side guards. Each returns a Result: `{ ok: false, error: { code } }` with
 * UNAUTHENTICATED (no session) or FORBIDDEN (signed in, but not allowed). Call one at
 * the top of every server action and every non-public read, and return early on error.
 */
export const { requireUser, requireRole, requireCaptainOf } = createAuth({
  identity: clerkIdentity,
  store: prismaAuthStore(db),
});

/**
 * The account's verified primary email as Clerk has it now, or null if it has none or the
 * account was deleted. Any other Clerk failure throws, so a grant never goes ahead unchecked.
 */
export async function currentEmail(clerkId: string): Promise<string | null> {
  try {
    return (await clerkIdentity.profile(clerkId)).email;
  } catch (e) {
    if (isClerkAPIResponseError(e) && e.status === 404) return null;
    throw e;
  }
}

export type { AuthError, MemberContext, SessionUser } from "./authCore";
export type { Role } from "@/lib/auth/permissions";
