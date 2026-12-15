import type { Result } from "@/lib/result";
import {
  createScheduleService,
  type GenerateResult,
  type PublishResult,
  type ScheduleError,
  type ScheduleService,
} from "./scheduleService";

// auth.ts and db.ts are imported on first use, not at module load, so `next build` can
// collect pages that import these actions without DATABASE_URL (as in CI).
async function service(): Promise<ScheduleService> {
  const [{ db }, { requireRole, requireUser }] = await Promise.all([
    import("./db"),
    import("./auth"),
  ]);
  return createScheduleService({ db, auth: { requireRole, requireUser } });
}

/** Coordinator only: replace the league's unpublished games with a freshly generated season. */
export async function generateSchedule(
  input: unknown,
): Promise<Result<GenerateResult, ScheduleError>> {
  return (await service()).generateSchedule(input);
}

/** Coordinator only: publish the games and set League.publishedAt (locks blackouts). */
export async function publishSchedule(
  input: unknown,
): Promise<Result<PublishResult, ScheduleError>> {
  return (await service()).publishSchedule(input);
}

export type { GenerateResult, PublishResult, ScheduleError } from "./scheduleService";
