import { currentEmail, requireRole, requireUser } from "./auth";
import { db } from "./db";
import { createMemberService, type MemberService } from "./memberService";

/** Team rosters (#37), wired to Clerk and the app database. See memberService.ts. */
export const members: MemberService = createMemberService({
  auth: { requireUser, requireRole },
  currentEmail,
  db,
});

export type { MemberServiceError, TeamMember } from "./memberService";
