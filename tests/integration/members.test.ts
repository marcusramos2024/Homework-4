import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createAuth, type Identity } from "@/server/authCore";
import { prismaAuthStore } from "@/server/authStore";
import {
  createMemberService,
  type MemberLogEntry,
  type MemberService,
} from "@/server/memberService";
import { createTestDb, hasTestDb, uniqueSuffix } from "./helpers/testDb";

describe.skipIf(!hasTestDb)("team members (#37) against the database", () => {
  let db: PrismaClient;
  const run = uniqueSuffix();
  const clerk = (name: string) => `clerk_${name}_${run}`;
  const email = (name: string) => `${name}_${run}@example.edu`;
  const NOW = new Date("2027-01-02T12:00:00Z");
  let signedInAs: string | null = null;
  const logs: MemberLogEntry[] = [];
  const users: Record<string, string> = {};
  /** What Clerk says now, where it differs from the email stored on the User row. */
  const clerkSays = new Map<string, string | null>();

  const identity: Identity = {
    currentClerkUserId: async () => signedInAs,
    profile: async (clerkId) => ({ email: `${clerkId}@example.edu`, displayName: clerkId }),
  };
  const as = (name: string | null): MemberService => {
    signedInAs = name === null ? null : clerk(name);
    return createMemberService({
      db,
      auth: createAuth({ identity, store: prismaAuthStore(db) }),
      currentEmail: async (clerkId) => {
        const override = clerkSays.get(clerkId);
        if (override !== undefined) return override;
        const row = await db.user.findUniqueOrThrow({ where: { clerkId } });
        return row.email;
      },
      now: () => NOW,
      log: (entry) => logs.push(entry),
    });
  };

  async function league(name: string, publishedAt: Date | null = null) {
    const created = await db.league.create({
      data: {
        name: `${name} ${run}`,
        sport: "basketball",
        timeZone: "America/New_York",
        seasonStart: new Date("2027-01-04"),
        seasonEnd: new Date("2027-03-31"),
        publishedAt,
        divisions: { create: { name: "Open" } },
      },
      include: { divisions: true },
    });
    const teams: string[] = [];
    for (const team of ["Hawks", "Owls"]) {
      const row = await db.team.create({
        data: { leagueId: created.id, divisionId: created.divisions[0].id, name: team },
      });
      teams.push(row.id);
    }
    return { id: created.id, teams };
  }

  const grant = (
    name: string,
    leagueId: string,
    role: "COORDINATOR" | "CAPTAIN" | "PLAYER",
    teamId: string | null = null,
  ) =>
    db.membership.create({
      data: { userId: users[name], leagueId, role, teamId },
      select: { id: true },
    });

  let main: { id: string; teams: string[] };
  let other: { id: string; teams: string[] };
  let published: { id: string; teams: string[] };
  let captainMembership = "";
  let coordinatorMembership = "";

  beforeAll(async () => {
    db = createTestDb();
    for (const name of ["coord", "coord2", "captain", "player", "outsider", "newbie"]) {
      const row = await db.user.create({
        data: { clerkId: clerk(name), email: email(name), displayName: `Secret ${name}` },
      });
      users[name] = row.id;
    }
    main = await league("Main");
    other = await league("Other");
    published = await league("Published", new Date("2027-01-01T00:00:00Z"));
    coordinatorMembership = (await grant("coord", main.id, "COORDINATOR")).id;
    await grant("coord", published.id, "COORDINATOR");
    await grant("coord2", other.id, "COORDINATOR");
    captainMembership = (await grant("captain", main.id, "CAPTAIN", main.teams[0])).id;
    await grant("player", main.id, "PLAYER", main.teams[0]);
  });

  beforeEach(async () => {
    logs.length = 0;
    clerkSays.clear();
    // "newbie" is the person each test adds; start every test with them on no team.
    await db.membership.deleteMany({ where: { userId: users.newbie } });
    await db.user.deleteMany({ where: { clerkId: clerk("ghost") } });
  });

  afterAll(async () => {
    const ids = [main, other, published].filter(Boolean).map((l) => l.id);
    await db.league.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { clerkId: { endsWith: run } } });
    await db.$disconnect();
  });

  const newbieRows = () =>
    db.membership.findMany({
      where: { userId: users.newbie },
      select: { leagueId: true, teamId: true, role: true, grantedById: true, grantedAt: true },
    });

  it.each(["CAPTAIN", "PLAYER"] as const)(
    "lets the coordinator add a %s by email, and records who granted it and when",
    async (role) => {
      const result = await as("coord").addMember(main.teams[0], {
        email: ` ${email("newbie").toUpperCase()} `,
        role,
      });
      expect(result.ok).toBe(true);
      expect(await newbieRows()).toEqual([
        {
          leagueId: main.id,
          teamId: main.teams[0],
          role,
          grantedById: users.coord,
          grantedAt: NOW,
        },
      ]);
      expect(logs).toEqual([
        {
          event: "member.added",
          leagueId: main.id,
          teamId: main.teams[0],
          memberId: users.newbie,
          role,
          userId: users.coord,
          at: NOW.toISOString(),
        },
      ]);
    },
  );

  it.each([
    ["captain", "FORBIDDEN"],
    ["player", "FORBIDDEN"],
    ["outsider", "FORBIDDEN"],
    ["coord2", "FORBIDDEN"],
    [null, "UNAUTHENTICATED"],
  ])("refuses %s adding, removing or listing members", async (caller, code) => {
    const refusal = { ok: false, error: { code } };
    const input = { email: email("newbie"), role: "PLAYER" };
    expect(await as(caller).addMember(main.teams[0], input)).toEqual(refusal);
    expect(await as(caller).removeMember(captainMembership)).toEqual(refusal);
    expect(await as(caller).listMembers(main.id)).toEqual(refusal);
    expect(await newbieRows()).toEqual([]);
    expect(await db.membership.count({ where: { id: captainMembership } })).toBe(1);
    expect(logs.map((entry) => entry.event)).toEqual(["member.denied", "member.denied"]);
  });

  it("doesn't tell someone without the role whether an email has an account", async () => {
    const add = (address: string) =>
      as("captain").addMember(main.teams[0], { email: address, role: "PLAYER" });
    expect(await add(email("newbie"))).toEqual(await add(email("nobody")));
  });

  it("says so when nobody with that email has signed in", async () => {
    expect(
      await as("coord").addMember(main.teams[0], { email: email("nobody"), role: "PLAYER" }),
    ).toEqual({ ok: false, error: { code: "NO_SUCH_USER" } });
  });

  it("doesn't treat _ in an email as a wildcard", async () => {
    // Only matches newbie's address if "_" stands for any character.
    const address = email("newbie").replace("newbie", "new_ie");
    expect(await as("coord").addMember(main.teams[0], { email: address, role: "PLAYER" })).toEqual({
      ok: false,
      error: { code: "NO_SUCH_USER" },
    });
  });

  it("refuses to guess between two accounts with the same email", async () => {
    for (const n of [1, 2]) {
      await db.user.create({ data: { clerkId: clerk(`twin${n}`), email: email("twin") } });
    }
    expect(
      await as("coord").addMember(main.teams[0], { email: email("twin"), role: "PLAYER" }),
    ).toEqual({ ok: false, error: { code: "EMAIL_AMBIGUOUS" } });
  });

  it.each([
    ["is no longer verified or was deleted", null],
    ["was changed to another address", "someone-else@example.edu"],
  ])("refuses a stored email that %s in Clerk", async (_, current) => {
    clerkSays.set(clerk("newbie"), current);
    expect(
      await as("coord").addMember(main.teams[0], { email: email("newbie"), role: "CAPTAIN" }),
    ).toEqual({ ok: false, error: { code: "NO_SUCH_USER" } });
    expect(await newbieRows()).toEqual([]);
  });

  it("picks the account that still holds a shared email", async () => {
    await db.user.create({ data: { clerkId: clerk("ghost"), email: email("newbie") } });
    clerkSays.set(clerk("ghost"), null);
    const result = await as("coord").addMember(main.teams[0], {
      email: email("newbie"),
      role: "PLAYER",
    });
    expect(result.ok).toBe(true);
    expect(await newbieRows()).toHaveLength(1);
  });

  it("logs a failed lookup by the coordinator, without the email", async () => {
    await as("coord").addMember(main.teams[0], { email: email("nobody"), role: "PLAYER" });
    expect(logs).toEqual([
      {
        event: "member.not_added",
        reason: "NO_SUCH_USER",
        leagueId: main.id,
        teamId: main.teams[0],
        userId: users.coord,
        at: NOW.toISOString(),
      },
    ]);
  });

  it("never grants COORDINATOR", async () => {
    const result = await as("coord").addMember(main.teams[0], {
      email: email("newbie"),
      role: "COORDINATOR",
    });
    expect(result).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await newbieRows()).toEqual([]);
  });

  it("keeps a person on at most one team per league", async () => {
    const add = (teamId: string, role: string) =>
      as("coord").addMember(teamId, { email: email("newbie"), role });
    expect((await add(main.teams[0], "PLAYER")).ok).toBe(true);
    expect(await add(main.teams[0], "CAPTAIN")).toEqual({
      ok: false,
      error: { code: "ALREADY_ON_TEAM" },
    });
    expect(await add(main.teams[1], "CAPTAIN")).toEqual({
      ok: false,
      error: { code: "ON_ANOTHER_TEAM" },
    });
    expect(await newbieRows()).toHaveLength(1);
  });

  it("keeps one team per league when two adds race", async () => {
    const service = as("coord");
    const results = await Promise.all([
      service.addMember(main.teams[0], { email: email("newbie"), role: "PLAYER" }),
      service.addMember(main.teams[1], { email: email("newbie"), role: "CAPTAIN" }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await newbieRows()).toHaveLength(1);
  });

  it("works while the league is published", async () => {
    const added = await as("coord").addMember(published.teams[0], {
      email: email("newbie"),
      role: "PLAYER",
    });
    if (!added.ok) throw new Error(added.error.code);
    expect((await as("coord").removeMember(added.value.id)).ok).toBe(true);
    expect(await newbieRows()).toEqual([]);
  });

  it("removes a member and logs who did it", async () => {
    const row = await grant("newbie", main.id, "PLAYER", main.teams[1]);
    expect(await as("coord").removeMember(row.id)).toEqual({ ok: true, value: { id: row.id } });
    expect(await newbieRows()).toEqual([]);
    expect(logs).toEqual([
      {
        event: "member.removed",
        leagueId: main.id,
        teamId: main.teams[1],
        memberId: users.newbie,
        role: "PLAYER",
        userId: users.coord,
        at: NOW.toISOString(),
      },
    ]);
  });

  it("never removes a coordinator, and answers a missing row the same way", async () => {
    const refusal = { ok: false, error: { code: "FORBIDDEN" } };
    expect(await as("coord").removeMember(coordinatorMembership)).toEqual(refusal);
    expect(await as("coord").removeMember("nope")).toEqual(refusal);
    expect(await as("coord").addMember("nope", { email: email("newbie"), role: "PLAYER" })).toEqual(
      refusal,
    );
    expect(await db.membership.count({ where: { id: coordinatorMembership } })).toBe(1);
  });

  it("lists captains and players with their email and role, and nothing else about them", async () => {
    const result = await as("coord").listMembers(main.id);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value).toHaveLength(2);
    expect(result.value[0]).toEqual({
      id: captainMembership,
      teamId: main.teams[0],
      role: "CAPTAIN",
      email: email("captain"),
    });
    expect(JSON.stringify(result.value)).not.toContain("Secret");
  });
});
