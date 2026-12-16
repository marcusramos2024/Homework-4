import { captaincyOf, membershipFor, type Grant, type Role } from "@/lib/auth/permissions";
import { err, ok, type Result } from "@/lib/result";

// Auth helpers built from two ports so the rules can be tested without Clerk or a database:
// - Identity: who is signed in (Clerk). Identity only; never roles.
// - AuthStore: our User and Membership tables. The only source of roles and team IDs.
// src/server/auth.ts wires the real Clerk + Prisma implementations.

export type Profile = { email: string | null; displayName: string | null };

/**
 * The address if its owner proved they control it, else null. Coordinators grant roles by
 * email (#37), so an unverified one could let someone claim another person's place on a team.
 */
export function verifiedEmail(
  address: { emailAddress: string; verification: { status: string } | null } | null,
): string | null {
  return address?.verification?.status === "verified" ? address.emailAddress : null;
}

export type Identity = {
  /** Clerk user ID of the signed-in caller, or null when signed out. */
  currentClerkUserId(): Promise<string | null>;
  /** Profile fields copied onto our User row the first time we see this Clerk user. */
  profile(clerkId: string): Promise<Profile>;
};

export type SessionUser = { id: string; clerkId: string };

export type MembershipRow = Grant & { id: string };

export type AuthStore = {
  findUserByClerkId(clerkId: string): Promise<SessionUser | null>;
  /** Creates the row, or returns the existing one if another request created it first. */
  upsertUser(clerkId: string, profile: Profile): Promise<SessionUser>;
  membershipsOf(userId: string): Promise<MembershipRow[]>;
};

export type AuthError = { code: "UNAUTHENTICATED" } | { code: "FORBIDDEN" };

export type MemberContext = { user: SessionUser; membership: MembershipRow };

export type Auth = {
  requireUser(): Promise<Result<SessionUser, AuthError>>;
  requireRole(leagueId: string, role: Role): Promise<Result<MemberContext, AuthError>>;
  requireCaptainOf(teamId: string): Promise<Result<MemberContext, AuthError>>;
};

export function createAuth({ identity, store }: { identity: Identity; store: AuthStore }): Auth {
  async function requireUser(): Promise<Result<SessionUser, AuthError>> {
    const clerkId = await identity.currentClerkUserId();
    if (!clerkId) return err({ code: "UNAUTHENTICATED" });

    const existing = await store.findUserByClerkId(clerkId);
    if (existing) return ok(existing);

    // First sign-in: copy the profile from Clerk once.
    return ok(await store.upsertUser(clerkId, await identity.profile(clerkId)));
  }

  async function requireRole(
    leagueId: string,
    role: Role,
  ): Promise<Result<MemberContext, AuthError>> {
    const user = await requireUser();
    if (!user.ok) return user;
    const membership = membershipFor(await store.membershipsOf(user.value.id), leagueId, role);
    if (!membership) return err({ code: "FORBIDDEN" });
    return ok({ user: user.value, membership });
  }

  async function requireCaptainOf(teamId: string): Promise<Result<MemberContext, AuthError>> {
    const user = await requireUser();
    if (!user.ok) return user;
    const membership = captaincyOf(await store.membershipsOf(user.value.id), teamId);
    if (!membership) return err({ code: "FORBIDDEN" });
    return ok({ user: user.value, membership });
  }

  return { requireUser, requireRole, requireCaptainOf };
}
