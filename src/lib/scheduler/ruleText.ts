import type { ScheduleConstraint } from "./assignSlots";
import type { ScheduleProblem } from "./validateSchedule";

/** Plain-language text for each US-3 rule, for messages shown to coordinators. */
export const CONSTRAINT_TEXT: Record<ScheduleConstraint, string> = {
  ENOUGH_SLOTS: "There are fewer time slots than games.",
  ONE_GAME_PER_VENUE_SLOT: "Each venue slot can hold only one game.",
  ONE_GAME_PER_DAY: "A team can't play twice on the same day.",
  NO_CONSECUTIVE_DAYS: "A team can't play on back-to-back days.",
  NO_BLACKOUT_DATES: "Games can't fall on a team's blackout dates.",
  LATE_SLOT_BALANCE: "Late slots (9pm or later) must be shared evenly between teams.",
};

export const PROBLEM_TEXT: Record<ScheduleProblem, string> = {
  ...CONSTRAINT_TEXT,
  EVERY_PAIR_ONCE: "Every pair of teams in a division must play exactly once.",
};
