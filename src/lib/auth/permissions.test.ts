import { describe, expect, it } from "vitest";
import { captaincyOf, membershipFor, type Grant } from "./permissions";

const coordA: Grant = { leagueId: "league-a", role: "COORDINATOR", teamId: null };
const captainA1: Grant = { leagueId: "league-a", role: "CAPTAIN", teamId: "team-a1" };
const playerA1: Grant = { leagueId: "league-a", role: "PLAYER", teamId: "team-a1" };
const captainB1: Grant = { leagueId: "league-b", role: "CAPTAIN", teamId: "team-b1" };

describe("membershipFor (requireRole decision)", () => {
  it("allows a user whose membership has that role in that league", () => {
    expect(membershipFor([coordA], "league-a", "COORDINATOR")).toEqual(coordA);
  });

  it("rejects a user with no memberships", () => {
    expect(membershipFor([], "league-a", "COORDINATOR")).toBeNull();
  });

  it("rejects a user with a different role in the same league", () => {
    expect(membershipFor([captainA1, playerA1], "league-a", "COORDINATOR")).toBeNull();
  });

  it("rejects a coordinator of a different league", () => {
    expect(membershipFor([coordA], "league-b", "COORDINATOR")).toBeNull();
  });

  it("does not treat coordinator as a superset of captain or player", () => {
    expect(membershipFor([coordA], "league-a", "CAPTAIN")).toBeNull();
    expect(membershipFor([coordA], "league-a", "PLAYER")).toBeNull();
  });

  it("finds the matching grant when the user has roles in several leagues", () => {
    expect(membershipFor([coordA, captainB1], "league-b", "CAPTAIN")).toEqual(captainB1);
  });

  it("returns the caller's own grant object, so extra fields come through", () => {
    const row = { ...coordA, id: "m1" };
    expect(membershipFor([row], "league-a", "COORDINATOR")).toBe(row);
  });
});

describe("captaincyOf (requireCaptainOf decision)", () => {
  it("allows the captain of that team", () => {
    expect(captaincyOf([captainA1], "team-a1")).toEqual(captainA1);
  });

  it("rejects a user with no memberships", () => {
    expect(captaincyOf([], "team-a1")).toBeNull();
  });

  it("rejects the captain of another team", () => {
    expect(captaincyOf([captainB1], "team-a1")).toBeNull();
  });

  it("rejects a player on the same team", () => {
    expect(captaincyOf([playerA1], "team-a1")).toBeNull();
  });

  it("rejects a coordinator of the team's league", () => {
    expect(captaincyOf([coordA], "team-a1")).toBeNull();
  });

  it("never matches a membership without a team", () => {
    const odd: Grant = { leagueId: "league-a", role: "CAPTAIN", teamId: null };
    expect(captaincyOf([odd], "")).toBeNull();
  });
});
