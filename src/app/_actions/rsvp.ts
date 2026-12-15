"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/components/formState";
import { RSVP_RESPONSES } from "@/lib/rsvp/rules";
import { setRsvp, type RsvpError } from "@/server/rsvps";

// Server action for RSVPs (US-6). It parses the bound game ID and response with Zod first,
// then calls the RSVP service, which loads the game, derives the caller's team from their
// own membership in that game's league, and checks the game is still open. The IDs bound by
// the page are only targets: this action is reachable by direct POST and trusts nothing the
// page rendered.

const input = z.object({
  gameId: z.string().trim().min(1).max(64),
  response: z.enum(RSVP_RESPONSES),
});

const CLOSED_TEXT = {
  NOT_PUBLISHED: "This game isn't on the published schedule.",
  CANCELLED: "This game was cancelled.",
  COMPLETED: "This game is over.",
  NO_SLOT: "This game has no time yet.",
  STARTED: "RSVPs close when the game starts.",
} as const;

function errorState(error: RsvpError): FormState {
  const message = (text: string): FormState => ({ status: "error", messages: [text] });
  switch (error.code) {
    case "UNAUTHENTICATED":
      return message("Sign in to continue.");
    case "FORBIDDEN":
      return message("Only players and captains of the two teams can RSVP to this game.");
    case "INVALID_INPUT":
      return message("That request was not valid. Reload the page and try again.");
    case "RSVP_CLOSED":
      return message(CLOSED_TEXT[error.reason]);
  }
}

/** Player or captain of either team: answer YES or NO. The team comes from the session. */
export async function setRsvpAction(
  gameId: unknown,
  response: unknown,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  void formData;
  const parsed = input.safeParse({ gameId, response });
  if (!parsed.success) return errorState({ code: "INVALID_INPUT" });
  const result = await setRsvp(parsed.data);
  if (!result.ok) return errorState(result.error);
  refresh();
  return {
    status: "ok",
    messages: [parsed.data.response === "YES" ? "You're in." : "Thanks, you're marked out."],
  };
}
