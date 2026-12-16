import { z } from "zod";
import type { Grant } from "@/lib/auth/permissions";
import { err, ok, type Result } from "@/lib/result";

// Pure rules for team rosters (#37). Coordinators add captains and players by email.

/** Roles a coordinator can grant on a team. COORDINATOR is deliberately not one of them. */
export const TEAM_ROLES = ["CAPTAIN", "PLAYER"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const addMemberSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, "that email is too long")
    .pipe(z.email("enter a valid email address")),
  role: z.enum(TEAM_ROLES, "pick captain or player"),
});

export type EmailMatchError = { code: "NO_SUCH_USER" } | { code: "EMAIL_AMBIGUOUS" };

/**
 * The one candidate whose email is exactly `email` (already lowercased), ignoring case.
 * Emails aren't unique in our User table (a deleted and recreated account leaves two rows),
 * and the role must not go to a guess, so more than one match is an error. Comparing here
 * also drops rows that only matched because the database read "_" as a wildcard.
 */
export function matchByEmail<U extends { email: string | null }>(
  candidates: readonly U[],
  email: string,
): Result<U, EmailMatchError> {
  const matches = candidates.filter((user) => user.email?.toLowerCase() === email);
  if (matches.length > 1) return err({ code: "EMAIL_AMBIGUOUS" });
  return matches[0] ? ok(matches[0]) : err({ code: "NO_SUCH_USER" });
}

export type MemberConflict = { code: "ALREADY_ON_TEAM" } | { code: "ON_ANOTHER_TEAM" };

/**
 * Why someone with these memberships can't join `team`, or null. A person is a captain or
 * player on at most one team per league: scores and RSVPs take the caller's team from their
 * membership, so two would be ambiguous. Coordinating the league doesn't count.
 */
export function memberConflict(
  grants: readonly Grant[],
  team: { id: string; leagueId: string },
): MemberConflict | null {
  const current = grants.find((g) => g.leagueId === team.leagueId && g.role !== "COORDINATOR");
  if (!current) return null;
  return { code: current.teamId === team.id ? "ALREADY_ON_TEAM" : "ON_ANOTHER_TEAM" };
}
