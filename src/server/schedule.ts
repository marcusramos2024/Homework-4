import type { Result } from "@/lib/result";
import { requireRole, requireUser } from "./auth";
import { db } from "./db";
import {
  createScheduleService,
  type GenerateResult,
  type PublishResult,
  type ScheduleError,
  type ScheduleService,
} from "./scheduleService";

const service: ScheduleService = createScheduleService({ db, auth: { requireRole, requireUser } });

/** Coordinator only: replace the league's unpublished games with a freshly generated season. */
export async function generateSchedule(
  input: unknown,
): Promise<Result<GenerateResult, ScheduleError>> {
  return service.generateSchedule(input);
}

/** Coordinator only: publish the games and set League.publishedAt (locks blackouts and setup). */
export async function publishSchedule(
  input: unknown,
): Promise<Result<PublishResult, ScheduleError>> {
  return service.publishSchedule(input);
}

export type { GenerateResult, PublishResult, ScheduleError } from "./scheduleService";
