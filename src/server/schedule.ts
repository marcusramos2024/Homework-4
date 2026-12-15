import { requireRole } from "./auth";
import { db } from "./db";
import { createScheduleService } from "./scheduleService";

/** Generate and publish a league's schedule. Both check the COORDINATOR role themselves. */
export const { generateSchedule, publishSchedule } = createScheduleService({
  db,
  auth: { requireRole },
});

export type { GenerateResult, PublishResult, ScheduleError } from "./scheduleService";
