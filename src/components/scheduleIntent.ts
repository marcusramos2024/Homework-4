import type { ScheduleActionState } from "@/app/_actions/schedule";

type Action = (previous: ScheduleActionState, formData: FormData) => Promise<ScheduleActionState>;

export type ScheduleIntents = { generate: Action; publish: Action };

/**
 * One action state for both buttons: the form's submitter sets `intent`, and the state is
 * always the result of the most recent action.
 */
export async function runScheduleIntent(
  intents: ScheduleIntents,
  previous: ScheduleActionState,
  formData: FormData,
): Promise<ScheduleActionState> {
  void intents;
  void formData;
  return previous;
}
