import { describeProblem } from "@/lib/league/messages";
import type { Result } from "@/lib/result";
import type { LeagueServiceError } from "@/server/leagues";
import type { FormState } from "@/components/formState";

// Maps league service results to what the shared ActionForm shows.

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
    case "LEAGUE_PUBLISHED":
      return {
        status: "error",
        messages: ["The schedule is published, so league setup can't change anymore."],
      };
    case "INVALID":
      return { status: "error", messages: [...new Set(error.problems.map(describeProblem))] };
  }
}

export function toFormState(result: Result<unknown, LeagueServiceError>): FormState {
  return result.ok ? { status: "ok", messages: ["Saved."] } : errorState(result.error);
}
