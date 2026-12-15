import { requireCaptainOf, requireRole, requireUser } from "./auth";
import { db } from "./db";
import { createLeagueService, type LeagueService } from "./leagueService";

/** League setup (US-1), wired to Clerk and the app database. See leagueService.ts. */
export const leagues: LeagueService = createLeagueService({
  auth: { requireUser, requireRole, requireCaptainOf },
  db,
});

export type { LeagueServiceError, LeagueSummary, ManagedLeague } from "./leagueService";
