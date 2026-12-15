"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ScheduleConstraint } from "@/lib/scheduler/assignSlots";
import type { SizeError } from "@/lib/scheduler/limits";
import type { ScheduleProblem } from "@/lib/scheduler/validateSchedule";
import { generateSchedule, publishSchedule, type ScheduleError } from "@/server/schedule";

export type ScheduleActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string; unsatisfied: string[] };

// No seed field: coordinators must not pick the seed to favor a team.
const formSchema = z.object({ leagueId: z.string().trim().min(1).max(64) });

const LIMIT_TEXT: Record<SizeError["limit"], string> = {
  TEAMS_PER_DIVISION: "teams in one division",
  SLOTS: "time slots",
  GAMES: "games in the season",
};

const CONSTRAINT_TEXT: Record<ScheduleConstraint, string> = {
  ENOUGH_SLOTS: "There are fewer time slots than games.",
  ONE_GAME_PER_VENUE_SLOT: "Each venue slot can hold only one game.",
  ONE_GAME_PER_DAY: "A team can't play twice on the same day.",
  NO_CONSECUTIVE_DAYS: "A team can't play on back-to-back days.",
  NO_BLACKOUT_DATES: "Games can't fall on a team's blackout dates.",
  LATE_SLOT_BALANCE: "Late slots (9pm or later) must be shared evenly between teams.",
};

const PROBLEM_TEXT: Record<ScheduleProblem, string> = {
  ...CONSTRAINT_TEXT,
  EVERY_PAIR_ONCE: "Every pair of teams in a division must play exactly once.",
};

function failure(error: ScheduleError): ScheduleActionState {
  switch (error.code) {
    case "UNAUTHENTICATED":
      return { status: "error", message: "Sign in to manage this league.", unsatisfied: [] };
    case "FORBIDDEN":
      return {
        status: "error",
        message: "Only this league's coordinator can do that.",
        unsatisfied: [],
      };
    case "INVALID_INPUT":
      return { status: "error", message: "That request was not valid.", unsatisfied: [] };
    case "ALREADY_PUBLISHED":
      return {
        status: "error",
        message: "The schedule is already published.",
        unsatisfied: [],
      };
    case "NOT_ENOUGH_TEAMS":
      return {
        status: "error",
        message: "Add at least two teams to a division first.",
        unsatisfied: [],
      };
    case "NOTHING_TO_PUBLISH":
      return {
        status: "error",
        message: "Generate a schedule before publishing.",
        unsatisfied: [],
      };
    case "TOO_LARGE":
      return {
        status: "error",
        message: `This league is too large to schedule: ${error.actual} ${LIMIT_TEXT[error.limit]}, and the most allowed is ${error.max}.`,
        unsatisfied: [],
      };
    case "STALE_INPUT":
      return {
        status: "error",
        message: "Teams, time slots or blackouts changed while generating. Try again.",
        unsatisfied: [],
      };
    case "STALE_SCHEDULE":
      return {
        status: "error",
        message:
          "Teams, time slots or blackouts changed since this schedule was generated, and it no longer fits. Generate again, then publish.",
        unsatisfied: error.problems.map((rule) => PROBLEM_TEXT[rule]),
      };
    case "NO_VALID_SCHEDULE":
      return {
        status: "error",
        message: error.searchLimitReached
          ? "No schedule was found in time. These rules were the hardest to meet; adding time slots usually helps:"
          : "No schedule fits these rules with the current slots and blackouts:",
        unsatisfied: error.unsatisfied.map((rule) => CONSTRAINT_TEXT[rule]),
      };
  }
}

function refreshPages(leagueId: string): void {
  revalidatePath(`/leagues/${leagueId}/schedule`);
  revalidatePath(`/leagues/${leagueId}/manage`);
}

/** Form action: parse, then let the service check the COORDINATOR role and generate. */
export async function generateScheduleAction(
  _previous: ScheduleActionState,
  formData: FormData,
): Promise<ScheduleActionState> {
  const parsed = formSchema.safeParse({ leagueId: formData.get("leagueId") });
  if (!parsed.success) return failure({ code: "INVALID_INPUT", message: "" });

  const result = await generateSchedule({ leagueId: parsed.data.leagueId });
  if (!result.ok) return failure(result.error);
  refreshPages(parsed.data.leagueId);
  const skipped = result.value.skippedDivisions;
  const note =
    skipped.length > 0
      ? ` No games for ${skipped.join(", ")}: a division needs at least 2 teams.`
      : "";
  return {
    status: "ok",
    message: `Generated ${result.value.games} games. Review them, then publish.${note}`,
  };
}

/** Form action: parse, then let the service check the COORDINATOR role and publish. */
export async function publishScheduleAction(
  _previous: ScheduleActionState,
  formData: FormData,
): Promise<ScheduleActionState> {
  const parsed = formSchema.safeParse({ leagueId: formData.get("leagueId") });
  if (!parsed.success) return failure({ code: "INVALID_INPUT", message: "" });

  const result = await publishSchedule({ leagueId: parsed.data.leagueId });
  if (!result.ok) return failure(result.error);
  refreshPages(parsed.data.leagueId);
  return {
    status: "ok",
    message: `Published ${result.value.games} games. Blackout dates are now locked.`,
  };
}
