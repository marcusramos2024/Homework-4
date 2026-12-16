import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  addMemberSchema,
  matchByEmail,
  memberConflict,
  TEAM_ROLES,
  type EmailMatchError,
  type MemberConflict,
  type TeamRole,
} from "@/lib/members/rules";
import { err, ok, type Result } from "@/lib/result";
import type { Auth, AuthError } from "./authCore";
import { lockLeague } from "./leagueLock";

// Team rosters (#37): a league's coordinator adds captains and players by email, and removes
// them. Allowed while the league is published, since a roster change doesn't move any game.
// - The league always comes from the loaded team or membership row, never from the client,
//   and the caller must be COORDINATOR there. A missing row is answered like someone else's.
// - The role check runs before the input is validated or any user is looked up. A coordinator
//   does learn whether an email has an account; anyone signed in can create a league, so
//   failed lookups are logged.
// - The stored User.email only finds candidates. Who gets the role is decided by asking Clerk
//   for each candidate's verified email now, since the stored one may be old or unverified.
// - Only an email and role are ever returned about a member: no names or user IDs.
// - Only CAPTAIN and PLAYER rows can be created or removed here, never COORDINATOR.

export type MemberServiceError =
  AuthError | { code: "INVALID_INPUT"; message: string } | EmailMatchError | MemberConflict;

type ServiceResult<T> = Promise<Result<T, MemberServiceError>>;

export type TeamMember = { id: string; teamId: string; role: TeamRole; email: string | null };

export type MemberService = {
  addMember(teamId: string, input: unknown): ServiceResult<{ id: string }>;
  removeMember(membershipId: string): ServiceResult<{ id: string }>;
  /** Every captain and player in the league, for the manage page. Coordinator only. */
  listMembers(leagueId: string): ServiceResult<TeamMember[]>;
};

/**
 * Audit line for role changes (A09): IDs and role only, never an email or name. A removal
 * deletes the row, so its log line is the record of who held the role and who took it away.
 */
export type MemberLogEntry =
  | {
      event: "member.added" | "member.removed";
      leagueId: string;
      teamId: string;
      memberId: string;
      role: TeamRole;
      userId: string;
      at: string;
    }
  /** A coordinator's add that was refused. Repeated NO_SUCH_USER from one user is probing. */
  | {
      event: "member.not_added";
      reason: (EmailMatchError | MemberConflict)["code"];
      leagueId: string;
      teamId: string;
      userId: string;
      at: string;
    }
  /** leagueId is missing when the target row doesn't exist; userId when signed out. */
  | { event: "member.denied"; leagueId?: string; userId?: string; at: string };

type Deps = {
  db: PrismaClient;
  auth: Pick<Auth, "requireUser" | "requireRole">;
  /** The account's verified primary email right now, or null if it has none or is gone. */
  currentEmail: (clerkId: string) => Promise<string | null>;
  now?: () => Date;
  log?: (entry: MemberLogEntry) => void;
};

const idSchema = z.string().trim().min(1).max(64);

function invalidInput(error: z.ZodError): Result<never, MemberServiceError> {
  return err({ code: "INVALID_INPUT", message: error.issues[0]?.message ?? "invalid input" });
}

const isTeamRole = (role: string): role is TeamRole => TEAM_ROLES.some((r) => r === role);

export function createMemberService({
  db,
  auth,
  currentEmail,
  now = () => new Date(),
  log = (entry) => console.info(JSON.stringify(entry)),
}: Deps): MemberService {
  /** The caller's user ID if they coordinate `leagueId` (null: no such row). Logs refusals. */
  async function coordinatorOf(leagueId: string | null): ServiceResult<string> {
    const at = now().toISOString();
    const user = await auth.requireUser();
    if (!user.ok) {
      log({ event: "member.denied", ...(leagueId ? { leagueId } : {}), at });
      return user;
    }
    const userId = user.value.id;
    if (leagueId === null) {
      log({ event: "member.denied", userId, at });
      return err({ code: "FORBIDDEN" });
    }
    const caller = await auth.requireRole(leagueId, "COORDINATOR");
    if (!caller.ok) {
      log({ event: "member.denied", leagueId, userId, at });
      return caller;
    }
    return ok(userId);
  }

  async function findByEmail(email: string): Promise<Result<{ id: string }, EmailMatchError>> {
    // "insensitive" compiles to ILIKE, where "_" is a wildcard; matchByEmail compares exactly.
    const stored = await db.user.findMany({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, clerkId: true, email: true },
    });
    const candidates = stored.filter((user) => user.email?.toLowerCase() === email);
    const current = await Promise.all(
      candidates.map(async ({ id, clerkId }) => ({ id, email: await currentEmail(clerkId) })),
    );
    return matchByEmail(current, email);
  }

  return {
    async addMember(rawTeamId, input) {
      const teamId = idSchema.safeParse(rawTeamId);
      if (!teamId.success) return invalidInput(teamId.error);
      const team = await db.team.findUnique({
        where: { id: teamId.data },
        select: { id: true, leagueId: true },
      });
      const caller = await coordinatorOf(team?.leagueId ?? null);
      if (!caller.ok) return caller;
      if (!team) return err({ code: "FORBIDDEN" });

      const parsed = addMemberSchema.safeParse(input);
      if (!parsed.success) return invalidInput(parsed.error);
      const { email, role } = parsed.data;
      const grantedAt = now();
      const refused = (
        error: EmailMatchError | MemberConflict,
      ): Result<never, MemberServiceError> => {
        log({
          event: "member.not_added",
          reason: error.code,
          leagueId: team.leagueId,
          teamId: team.id,
          userId: caller.value,
          at: grantedAt.toISOString(),
        });
        return err(error);
      };

      // Asks Clerk, so it runs before the transaction: no network call under the league lock.
      const user = await findByEmail(email);
      if (!user.ok) return refused(user.error);

      const added = await db.$transaction(async (tx): ServiceResult<{ id: string }> => {
        // Serializes adds in this league, so two can't both pass the one-team check.
        if (!(await lockLeague(tx, team.leagueId))) return err({ code: "FORBIDDEN" });
        const grants = await tx.membership.findMany({
          where: { userId: user.value.id, leagueId: team.leagueId },
          select: { leagueId: true, role: true, teamId: true },
        });
        const conflict = memberConflict(grants, team);
        if (conflict) return refused(conflict);
        const row = await tx.membership.create({
          data: {
            userId: user.value.id,
            leagueId: team.leagueId,
            teamId: team.id,
            role,
            grantedById: caller.value,
            grantedAt,
          },
          select: { id: true },
        });
        return ok(row);
      });
      if (!added.ok) return added;
      log({
        event: "member.added",
        leagueId: team.leagueId,
        teamId: team.id,
        memberId: user.value.id,
        role,
        userId: caller.value,
        at: grantedAt.toISOString(),
      });
      return added;
    },

    async removeMember(rawMembershipId) {
      const membershipId = idSchema.safeParse(rawMembershipId);
      if (!membershipId.success) return invalidInput(membershipId.error);
      const row = await db.membership.findUnique({
        where: { id: membershipId.data },
        select: { id: true, leagueId: true, teamId: true, role: true, userId: true },
      });
      const caller = await coordinatorOf(row?.leagueId ?? null);
      if (!caller.ok) return caller;
      // Coordinator rows can't be removed here, or a league could lose its last coordinator.
      if (!row || row.teamId === null || !isTeamRole(row.role)) {
        return err({ code: "FORBIDDEN" });
      }

      // Already gone (a double submit) is fine: the outcome is the same, and only one logs.
      const { count } = await db.membership.deleteMany({
        where: { id: row.id, role: { in: [...TEAM_ROLES] } },
      });
      if (count > 0) {
        log({
          event: "member.removed",
          leagueId: row.leagueId,
          teamId: row.teamId,
          memberId: row.userId,
          role: row.role,
          userId: caller.value,
          at: now().toISOString(),
        });
      }
      return ok({ id: row.id });
    },

    async listMembers(rawLeagueId) {
      const leagueId = idSchema.safeParse(rawLeagueId);
      if (!leagueId.success) return invalidInput(leagueId.error);
      const caller = await auth.requireRole(leagueId.data, "COORDINATOR");
      if (!caller.ok) return caller;
      const rows = await db.membership.findMany({
        where: { leagueId: leagueId.data, role: { in: [...TEAM_ROLES] }, teamId: { not: null } },
        select: { id: true, teamId: true, role: true, user: { select: { email: true } } },
        orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      });
      return ok(
        rows.flatMap(({ id, teamId, role, user }) =>
          teamId !== null && isTeamRole(role) ? [{ id, teamId, role, email: user.email }] : [],
        ),
      );
    },
  };
}
