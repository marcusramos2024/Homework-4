import { describe, expect, it } from "vitest";
import type { Grant } from "@/lib/auth/permissions";
import { addMemberSchema, matchByEmail, memberConflict } from "./rules";

describe("addMemberSchema (#37)", () => {
  it("trims and lowercases the email", () => {
    expect(addMemberSchema.parse({ email: "  Sam.Lee@Example.EDU ", role: "PLAYER" })).toEqual({
      email: "sam.lee@example.edu",
      role: "PLAYER",
    });
  });

  it.each(["", "   ", "sam", "sam@", "%@example.edu", `${"a".repeat(250)}@example.edu`])(
    "refuses %j as an email",
    (email) => {
      expect(addMemberSchema.safeParse({ email, role: "PLAYER" }).success).toBe(false);
    },
  );

  it("accepts only CAPTAIN and PLAYER, so nobody can be made a coordinator here", () => {
    const parse = (role: unknown) => addMemberSchema.safeParse({ email: "a@example.edu", role });
    expect(parse("CAPTAIN").success).toBe(true);
    expect(parse("PLAYER").success).toBe(true);
    expect(parse("COORDINATOR").success).toBe(false);
    expect(parse(undefined).success).toBe(false);
  });
});

describe("matchByEmail (#37)", () => {
  const user = (id: string, email: string | null) => ({ id, email });

  it("finds the one user with that email, ignoring case", () => {
    expect(matchByEmail([user("u1", "Sam@Example.edu")], "sam@example.edu")).toEqual({
      ok: true,
      value: user("u1", "Sam@Example.edu"),
    });
  });

  it("ignores candidates a database wildcard let through", () => {
    expect(
      matchByEmail([user("u1", "samXlee@example.edu"), user("u2", null)], "sam_lee@example.edu"),
    ).toEqual({ ok: false, error: { code: "NO_SUCH_USER" } });
  });

  it("never guesses when two accounts share the email", () => {
    expect(
      matchByEmail(
        [user("u1", "sam@example.edu"), user("u2", "SAM@example.edu")],
        "sam@example.edu",
      ),
    ).toEqual({ ok: false, error: { code: "EMAIL_AMBIGUOUS" } });
  });
});

describe("memberConflict (#37)", () => {
  const grant = (role: Grant["role"], teamId: string | null, leagueId = "l1"): Grant => ({
    leagueId,
    role,
    teamId,
  });
  const team = { id: "t1", leagueId: "l1" };

  it("allows someone with no team in the league", () => {
    expect(memberConflict([], team)).toBeNull();
  });

  it("lets a coordinator also join a team", () => {
    expect(memberConflict([grant("COORDINATOR", null)], team)).toBeNull();
  });

  it("ignores teams in other leagues", () => {
    expect(memberConflict([grant("PLAYER", "t9", "l2")], team)).toBeNull();
  });

  it.each(["CAPTAIN", "PLAYER"] as const)("refuses a %s who is already on this team", (role) => {
    expect(memberConflict([grant(role, "t1")], team)).toEqual({ code: "ALREADY_ON_TEAM" });
  });

  it.each(["CAPTAIN", "PLAYER"] as const)("refuses a %s of another team in the league", (role) => {
    expect(memberConflict([grant(role, "t2")], team)).toEqual({ code: "ON_ANOTHER_TEAM" });
  });
});
