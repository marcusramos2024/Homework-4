import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import type { AuthStore, MembershipRow, Profile, SessionUser } from "./authCore";

const userFields = { id: true, clerkId: true } as const;

/** AuthStore backed by our User and Membership tables. */
export function prismaAuthStore(db: PrismaClient): AuthStore {
  return {
    async findUserByClerkId(clerkId: string): Promise<SessionUser | null> {
      return db.user.findUnique({ where: { clerkId }, select: userFields });
    },

    async upsertUser(clerkId: string, profile: Profile): Promise<SessionUser> {
      try {
        return await db.user.upsert({
          where: { clerkId },
          create: { clerkId, email: profile.email, displayName: profile.displayName },
          update: {},
          select: userFields,
        });
      } catch (e) {
        // Two first requests can race to insert the same clerkId: the loser reads the winner's row.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          return db.user.findUniqueOrThrow({ where: { clerkId }, select: userFields });
        }
        throw e;
      }
    },

    async membershipsOf(userId: string): Promise<MembershipRow[]> {
      return db.membership.findMany({
        where: { userId },
        select: { id: true, leagueId: true, role: true, teamId: true },
      });
    },
  };
}
