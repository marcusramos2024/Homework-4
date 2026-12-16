"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/components/formState";
import type { Result } from "@/lib/result";
import { members, type MemberServiceError } from "@/server/members";

// Server actions for team rosters (#37). Each one parses the bound ID and the FormData with
// Zod (shape only), then calls the service, which loads the target row, checks COORDINATOR
// for that row's league, and only then validates the values. They are reachable by direct
// POST, so none of them trust the page.

const id = z.string().trim().min(1).max(64);
const addForm = z.object({ email: z.string().max(320), role: z.string().max(20) });

const invalidForm: FormState = {
  status: "error",
  messages: ["Some fields are missing. Reload the page and try again."],
};

function describe(error: MemberServiceError): string {
  switch (error.code) {
    case "UNAUTHENTICATED":
      return "Sign in to continue.";
    case "FORBIDDEN":
      return "Only this league's coordinators can do that.";
    case "INVALID_INPUT":
      return `Couldn't add them: ${error.message}.`;
    case "NO_SUCH_USER":
      return "Nobody with that email has signed in to Fixture yet. Ask them to sign in once and open their dashboard, then try again.";
    case "EMAIL_AMBIGUOUS":
      return "More than one account uses that email, so we can't tell which one to add.";
    case "ALREADY_ON_TEAM":
      return "They're already on this team. To change their role, remove them and add them again.";
    case "ON_ANOTHER_TEAM":
      return "They're already on another team in this league. Remove them there first.";
  }
}

function toState(result: Result<unknown, MemberServiceError>, done: string): FormState {
  if (!result.ok) return { status: "error", messages: [describe(result.error)] };
  refresh();
  return { status: "ok", messages: [done] };
}

export async function addMemberAction(
  teamId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const target = id.safeParse(teamId);
  const form = addForm.safeParse(Object.fromEntries(formData));
  if (!target.success || !form.success) return invalidForm;
  return toState(await members.addMember(target.data, form.data), "Added.");
}

export async function removeMemberAction(
  membershipId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  void formData;
  const target = id.safeParse(membershipId);
  if (!target.success) return invalidForm;
  return toState(await members.removeMember(target.data), "Removed.");
}
