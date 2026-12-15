import { requireCaptainOf, requireUser } from "./auth";
import { createBlackoutService, type BlackoutService } from "./blackoutService";
import { db } from "./db";

/** Team blackout dates (US-2), wired to Clerk and the app database. See blackoutService.ts. */
export const blackouts: BlackoutService = createBlackoutService({
  auth: { requireUser, requireCaptainOf },
  db,
});

export type { BlackoutServiceError, CaptainTeam, TeamBlackouts } from "./blackoutService";
