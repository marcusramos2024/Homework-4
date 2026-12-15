import { describeProblem } from "@/lib/league/messages";
import type { Result } from "@/lib/result";
import type { LeagueServiceError } from "@/server/leagues";

/** What a league form shows after a submit. Plain data, so it can cross to the client. */
export type FormState = { status: "idle" | "ok" | "error"; messages: string[] };

export const initialFormState: FormState = { status: "idle", messages: [] };

export const invalidForm: FormState = {
  status: "error",
  messages: ["Some fields are missing. Reload the page and try again."],
};

export function errorState(error: LeagueServiceError): FormState {
  switch (error.code) {
    case "UNAUTHENTICATED":
      return { status: "error", messages: ["Sign in to continue."] };
    case "FORBIDDEN":
      return { status: "error", messages: ["Only this league's coordinators can do that."] };
    case "NOT_FOUND":
      return { status: "error", messages: ["That item no longer exists. Reload the page."] };
    case "INVALID":
      return { status: "error", messages: [...new Set(error.problems.map(describeProblem))] };
  }
}

export function toFormState(result: Result<unknown, LeagueServiceError>): FormState {
  return result.ok ? { status: "ok", messages: ["Saved."] } : errorState(result.error);
}
