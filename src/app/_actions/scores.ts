"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/components/formState";
import { MAX_SCORE } from "@/lib/scores/rules";
import {
  confirmScore,
  disputeScore,
  reportScore,
  resolveDispute,
  type ScoreError,
} from "@/server/scores";

// Server actions for score reporting (US-5). Each one parses the bound ID and the form with
// Zod first, then calls the score service, which loads the game, checks the caller's role and
// team in that game's league, and writes. The IDs bound by the page are only targets: these
// actions are reachable by direct POST and trust nothing the page rendered.

const id = z.string().trim().min(1).max(64);
const score = z
  .string()
  .trim()
  .regex(/^\d{1,4}$/, "Scores are whole numbers.")
  .transform(Number);
const scoreForm = z.object({ homeScore: score, awayScore: score });
const disputeForm = z.object({ note: z.string().max(500).optional() });

const invalidForm: FormState = {
  status: "error",
  messages: ["Enter both scores as whole numbers."],
};

const NOT_REPORTABLE_TEXT = {
  NOT_PUBLISHED: "This game isn't on the published schedule.",
  CANCELLED: "This game was cancelled.",
  NO_SLOT: "This game has no time yet.",
  NOT_STARTED: "You can report the score once the game has started.",
} as const;

function errorState(error: ScoreError): FormState {
  const message = (text: string): FormState => ({ status: "error", messages: [text] });
  switch (error.code) {
    case "UNAUTHENTICATED":
      return message("Sign in to continue.");
    case "FORBIDDEN":
      return message("You can't do that for this game.");
    case "INVALID_INPUT":
      return message("That request was not valid. Reload the page and try again.");
    case "INVALID_SCORE":
      return message(`Scores must be whole numbers from 0 to ${MAX_SCORE}.`);
    case "NOT_REPORTABLE":
      return message(NOT_REPORTABLE_TEXT[error.reason]);
    case "REPORT_EXISTS":
      return message("A score was already reported for this game.");
    case "NOT_PENDING":
      return message("This score was already confirmed or disputed.");
    case "NOT_DISPUTED":
      return message("Only disputed scores can be resolved.");
    case "FINAL":
      return message("This score was already resolved. The decision is final.");
  }
}

function done(result: { ok: true } | { ok: false; error: ScoreError }, text: string): FormState {
  if (!result.ok) return errorState(result.error);
  refresh();
  return { status: "ok", messages: [text] };
}

function readScores(formData: FormData) {
  const parsed = scoreForm.safeParse({
    homeScore: formData.get("homeScore"),
    awayScore: formData.get("awayScore"),
  });
  return parsed.success ? parsed.data : null;
}

/** Captain of either team: report the final score. The team comes from the session. */
export async function reportScoreAction(
  gameId: unknown,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const target = id.safeParse(gameId);
  const scores = readScores(formData);
  if (!target.success || !scores) return invalidForm;
  const result = await reportScore({ gameId: target.data, ...scores });
  return done(result, "Score reported. Waiting for the other captain to confirm.");
}

/** Opposing captain: confirm the reported score. The form has no fields, so it reads none. */
export async function confirmScoreAction(reportId: unknown): Promise<FormState> {
  const target = id.safeParse(reportId);
  if (!target.success) return errorState({ code: "INVALID_INPUT" });
  return done(await confirmScore({ reportId: target.data }), "Score confirmed.");
}

/** Opposing captain: dispute the reported score, with an optional note for the coordinator. */
export async function disputeScoreAction(
  reportId: unknown,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const target = id.safeParse(reportId);
  const form = disputeForm.safeParse({ note: formData.get("note") ?? undefined });
  if (!target.success || !form.success) return errorState({ code: "INVALID_INPUT" });
  const result = await disputeScore({ reportId: target.data, note: form.data.note });
  return done(result, "Score disputed. The coordinator will decide.");
}

/** Coordinator of the game's league: set the final score of a disputed report. */
export async function resolveDisputeAction(
  reportId: unknown,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const target = id.safeParse(reportId);
  const scores = readScores(formData);
  if (!target.success || !scores) return invalidForm;
  return done(await resolveDispute({ reportId: target.data, ...scores }), "Final score saved.");
}
