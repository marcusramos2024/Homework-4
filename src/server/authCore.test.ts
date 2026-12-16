import { describe, expect, it } from "vitest";
import {
  createAuth,
  verifiedEmail,
  type AuthStore,
  type Identity,
  type MembershipRow,
} from "./authCore";

type Fakes = {
  signedInAs?: string | null;
  users?: { id: string; clerkId: string }[];
  memberships?: (MembershipRow & { userId: string })[];
};

function setup({ signedInAs = null, users = [], memberships = [] }: Fakes = {}) {
  const calls = { profile: 0, upsert: 0 };
  const rows = [...users];
  const identity: Identity = {
    currentClerkUserId: async () => signedInAs,
    profile: async (clerkId) => {
      calls.profile++;
      return { email: `${clerkId}@example.edu`, displayName: clerkId };
    },
  };
  const store: AuthStore = {
    findUserByClerkId: async (clerkId) => rows.find((u) => u.clerkId === clerkId) ?? null,
    upsertUser: async (clerkId) => {
      calls.upsert++;
      const existing = rows.find((u) => u.clerkId === clerkId);
      if (existing) return existing;
      const created = { id: `user-${rows.length + 1}`, clerkId };
      rows.push(created);
      return created;
    },
    membershipsOf: async (userId) =>
      memberships
        .filter((m) => m.userId === userId)
        .map(({ id, leagueId, role, teamId }) => ({ id, leagueId, role, teamId })),
  };
  return { auth: createAuth({ identity, store }), calls, rows };
}

describe("requireUser", () => {
  it("rejects a signed-out caller", async () => {
    const { auth } = setup({ signedInAs: null });
    expect(await auth.requireUser()).toEqual({ ok: false, error: { code: "UNAUTHENTICATED" } });
  });

  it("creates our User row on first sign-in from the Clerk profile", async () => {
    const { auth, calls, rows } = setup({ signedInAs: "clerk_1" });
    const result = await auth.requireUser();
    expect(result).toEqual({ ok: true, value: { id: "user-1", clerkId: "clerk_1" } });
    expect(rows).toHaveLength(1);
    expect(calls.profile).toBe(1);
  });

  it("returns the existing row without calling Clerk for the profile again", async () => {
    const { auth, calls } = setup({
      signedInAs: "clerk_1",
      users: [{ id: "u1", clerkId: "clerk_1" }],
    });
    expect(await auth.requireUser()).toEqual({ ok: true, value: { id: "u1", clerkId: "clerk_1" } });
    expect(calls.profile).toBe(0);
    expect(calls.upsert).toBe(0);
  });
});

const alice = { id: "u-alice", clerkId: "clerk_alice" };
const coordOfA = {
  id: "m1",
  userId: alice.id,
  leagueId: "league-a",
  role: "COORDINATOR" as const,
  teamId: null,
};
const captainOfA1 = {
  id: "m2",
  userId: alice.id,
  leagueId: "league-a",
  role: "CAPTAIN" as const,
  teamId: "team-a1",
};
const playerOfA1 = {
  id: "m3",
  userId: alice.id,
  leagueId: "league-a",
  role: "PLAYER" as const,
  teamId: "team-a1",
};
const captainOfB1 = {
  id: "m4",
  userId: alice.id,
  leagueId: "league-b",
  role: "CAPTAIN" as const,
  teamId: "team-b1",
};

describe("requireRole", () => {
  it("allows a coordinator of the league and returns the membership", async () => {
    const { auth } = setup({ signedInAs: alice.clerkId, users: [alice], memberships: [coordOfA] });
    expect(await auth.requireRole("league-a", "COORDINATOR")).toEqual({
      ok: true,
      value: {
        user: alice,
        membership: { id: "m1", leagueId: "league-a", role: "COORDINATOR", teamId: null },
      },
    });
  });

  it("rejects a signed-out caller", async () => {
    const { auth } = setup({ signedInAs: null });
    expect(await auth.requireRole("league-a", "COORDINATOR")).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("rejects a user with no membership", async () => {
    const { auth } = setup({ signedInAs: alice.clerkId, users: [alice] });
    expect(await auth.requireRole("league-a", "COORDINATOR")).toEqual({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
  });

  it("rejects a user with a different role in the league", async () => {
    const { auth } = setup({
      signedInAs: alice.clerkId,
      users: [alice],
      memberships: [captainOfA1, playerOfA1],
    });
    expect(await auth.requireRole("league-a", "COORDINATOR")).toEqual({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
  });

  it("rejects a coordinator of a different league", async () => {
    const { auth } = setup({ signedInAs: alice.clerkId, users: [alice], memberships: [coordOfA] });
    expect(await auth.requireRole("league-b", "COORDINATOR")).toEqual({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
  });

  it("only reads roles from the store, so another user's membership never counts", async () => {
    const { auth } = setup({
      signedInAs: alice.clerkId,
      users: [alice, { id: "u-bob", clerkId: "clerk_bob" }],
      memberships: [{ ...coordOfA, userId: "u-bob" }],
    });
    expect(await auth.requireRole("league-a", "COORDINATOR")).toEqual({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
  });
});

describe("requireCaptainOf", () => {
  const forbidden = { ok: false, error: { code: "FORBIDDEN" } };

  it("allows the captain of the team and returns the membership", async () => {
    const { auth } = setup({
      signedInAs: alice.clerkId,
      users: [alice],
      memberships: [captainOfA1],
    });
    expect(await auth.requireCaptainOf("team-a1")).toEqual({
      ok: true,
      value: {
        user: alice,
        membership: { id: "m2", leagueId: "league-a", role: "CAPTAIN", teamId: "team-a1" },
      },
    });
  });

  it("rejects a signed-out caller", async () => {
    const { auth } = setup({ signedInAs: null });
    expect(await auth.requireCaptainOf("team-a1")).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("rejects a captain of another team", async () => {
    const { auth } = setup({
      signedInAs: alice.clerkId,
      users: [alice],
      memberships: [captainOfB1],
    });
    expect(await auth.requireCaptainOf("team-a1")).toEqual(forbidden);
  });

  it("rejects a player on the same team", async () => {
    const { auth } = setup({
      signedInAs: alice.clerkId,
      users: [alice],
      memberships: [playerOfA1],
    });
    expect(await auth.requireCaptainOf("team-a1")).toEqual(forbidden);
  });

  it("rejects a coordinator of the team's league", async () => {
    const { auth } = setup({ signedInAs: alice.clerkId, users: [alice], memberships: [coordOfA] });
    expect(await auth.requireCaptainOf("team-a1")).toEqual(forbidden);
  });
});

describe("verifiedEmail", () => {
  const address = (status: string | null) => ({
    emailAddress: "sam@example.edu",
    verification: status === null ? null : { status },
  });

  it("keeps a verified email", () => {
    expect(verifiedEmail(address("verified"))).toBe("sam@example.edu");
  });

  it("drops an email nobody proved they own, since roles are granted by email", () => {
    expect(verifiedEmail(address("unverified"))).toBeNull();
    expect(verifiedEmail(address(null))).toBeNull();
    expect(verifiedEmail(null)).toBeNull();
  });
});
