import type { FormState } from "@/components/formState";
import { describeBlackoutProblem } from "@/lib/league/messages";
import type { Result } from "@/lib/result";
import type { BlackoutServiceError } from "@/server/blackouts";

// Maps blackout service results to what the shared ActionForm shows.

export const invalidForm: FormState = {
  status: "error",
  messages: ["Some fields are missing. Reload the page and try again."],
};

export function blackoutErrorState(error: BlackoutServiceError): FormState {
  switch (error.code) {
    case "UNAUTHENTICATED":
      return { status: "error", messages: ["Sign in to continue."] };
    case "FORBIDDEN":
      return { status: "error", messages: ["Only this team's captain can do that."] };
    case "INVALID_INPUT":
      return { status: "error", messages: ["Pick a real date."] };
    case "LEAGUE_PUBLISHED":
      return {
        status: "error",
        messages: [describeBlackoutProblem({ code: "LEAGUE_PUBLISHED" })],
      };
    case "INVALID":
      return {
        status: "error",
        messages: [...new Set(error.problems.map(describeBlackoutProblem))],
      };
  }
}

export function toBlackoutFormState(
  result: Result<unknown, BlackoutServiceError>,
  saved: string,
): FormState {
  return result.ok ? { status: "ok", messages: [saved] } : blackoutErrorState(result.error);
}
