"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/components/formState";
import { CONSTRAINT_TEXT } from "@/lib/scheduler/ruleText";
import {
  approveProposal,
  cancelGame,
  closeVenueForDay,
  rejectProposal,
  type RescheduleServiceError,
} from "@/server/reschedule";

// Server actions for cancelling games and closing venues (US-4). Each one parses the bound ID
// and the form with Zod first, then calls the reschedule service, which loads the row, checks
// the COORDINATOR role in that row's league, and writes. Bound IDs are only targets: these
// actions are reachable by direct POST and trust nothing the page rendered.

const id = z.string().trim().min(1).max(64);
const reasonForm = z.object({ reason: z.string().max(500).optional() });
const closeForm = z.object({
  venueId: id,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().max(500).optional(),
});

function errorState(error: RescheduleServiceError): FormState {
  const message = (...messages: string[]): FormState => ({ status: "error", messages });
  switch (error.code) {
    case "UNAUTHENTICATED":
      return message("Sign in to continue.");
    case "FORBIDDEN":
      return message("Only this league's coordinator can do that.");
    case "INVALID_INPUT":
      return message("That request was not valid. Check the fields and try again.");
    case "NOT_PUBLISHED":
      return message("Publish the schedule before cancelling games.");
    case "NOT_SCHEDULED":
      return message(
        error.status === "CANCELLED"
          ? "This game is already cancelled."
          : "This game is already completed.",
      );
    case "HAS_SCORE_REPORT":
      return message("This game already has a reported score, so it was played.");
    case "NOTHING_TO_MOVE":
      return message("No scheduled games at that venue on that day.");
    case "NOT_PROPOSED":
      return message(`This proposal was already ${error.status.toLowerCase()}.`);
    case "SLOT_TAKEN":
      return message("Another game is in that slot now. Reject this proposal and cancel again.");
    case "SLOT_PASSED":
      return message("That slot has already started. Reject this proposal.");
    case "STALE_INPUT":
      return message("The schedule changed while new times were being found. Try again.");
    case "GAME_CHANGED":
      return message("This game changed since the proposal was made.");
    case "STALE_PROPOSAL":
      return message(
        "This move no longer fits the schedule rules:",
        ...error.problems.map((rule) => CONSTRAINT_TEXT[rule]),
      );
    case "TOO_LARGE":
      return message(
        `That would move ${error.actual} games at once; the most is ${error.max}. Cancel games one at a time.`,
      );
    case "NO_VALID_RESCHEDULE":
      return message(
        error.searchLimitReached
          ? "No new time was found in time. These rules were the hardest to meet:"
          : "No free time slot fits these rules, so nothing was cancelled:",
        ...error.unsatisfied.map((rule) => CONSTRAINT_TEXT[rule]),
      );
  }
}

function proposed(count: number): string {
  return count === 1
    ? "Cancelled. A new time is proposed below; approve it to move the game."
    : `Cancelled ${count} games. New times are proposed below; approve each to move it.`;
}

/** Coordinator: cancel one game, with an optional reason, and get a proposed new time. */
export async function cancelGameAction(
  gameId: unknown,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const target = id.safeParse(gameId);
  const form = reasonForm.safeParse({ reason: formData.get("reason") ?? undefined });
  if (!target.success || !form.success) return errorState({ code: "INVALID_INPUT" });
  const result = await cancelGame({ gameId: target.data, reason: form.data.reason });
  if (!result.ok) return errorState(result.error);
  refresh();
  return { status: "ok", messages: [proposed(result.value.proposals.length)] };
}

/** Coordinator: close a venue for a day and get proposed new times for its games. */
export async function closeVenueAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const form = closeForm.safeParse({
    venueId: formData.get("venueId"),
    date: formData.get("date"),
    reason: formData.get("reason") ?? undefined,
  });
  if (!form.success) return errorState({ code: "INVALID_INPUT" });
  const result = await closeVenueForDay(form.data);
  if (!result.ok) return errorState(result.error);
  refresh();
  return { status: "ok", messages: [proposed(result.value.proposals.length)] };
}

/** Coordinator: approve a proposal; the game moves to the proposed time. */
export async function approveProposalAction(proposalId: unknown): Promise<FormState> {
  const target = id.safeParse(proposalId);
  if (!target.success) return errorState({ code: "INVALID_INPUT" });
  const result = await approveProposal({ proposalId: target.data });
  if (!result.ok) return errorState(result.error);
  refresh();
  return { status: "ok", messages: ["Approved. The game is on the schedule at its new time."] };
}

/** Coordinator: reject a proposal; the game stays cancelled. */
export async function rejectProposalAction(proposalId: unknown): Promise<FormState> {
  const target = id.safeParse(proposalId);
  if (!target.success) return errorState({ code: "INVALID_INPUT" });
  const result = await rejectProposal({ proposalId: target.data });
  if (!result.ok) return errorState(result.error);
  refresh();
  return { status: "ok", messages: ["Rejected. The game stays cancelled."] };
}
