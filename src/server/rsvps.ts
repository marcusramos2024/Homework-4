import "server-only";
import type { Result } from "@/lib/result";
import type { RsvpResponse } from "@/lib/rsvp/rules";
import {
  createRsvpService,
  type MyTeam,
  type RsvpError,
  type RsvpService,
  type TeamRsvps,
  type TeamSchedule,
} from "./rsvpService";

// auth.ts and db.ts are imported on first use, not at module load, so `next build` can
// collect pages that import these actions without DATABASE_URL (as in CI).
async function service(): Promise<RsvpService> {
  const [{ db }, { requireRole, requireUser }] = await Promise.all([
    import("./db"),
    import("./auth"),
  ]);
  return createRsvpService({ db, auth: { requireRole, requireUser } });
}

/** Captain or player of the game's home or away team: RSVP YES or NO until the game starts. */
export async function setRsvp(
  input: unknown,
): Promise<Result<{ gameId: string; response: RsvpResponse }, RsvpError>> {
  return (await service()).setRsvp(input);
}

/** A team's upcoming published games with the caller's RSVP; its captain and players only. */
export async function getTeamSchedule(teamId: unknown): Promise<Result<TeamSchedule, RsvpError>> {
  return (await service()).getTeamSchedule(teamId);
}

/** A team's RSVPs for its upcoming games; its captain and players only, counts for the captain. */
export async function getTeamRsvps(teamId: unknown): Promise<Result<TeamRsvps, RsvpError>> {
  return (await service()).getTeamRsvps(teamId);
}

/** Teams the caller captains or plays on. */
export async function listMyTeams(): Promise<Result<MyTeam[], RsvpError>> {
  return (await service()).listMyTeams();
}

export type {
  GameRsvps,
  MyTeam,
  RsvpError,
  ScheduleGame,
  TeamRsvp,
  TeamRsvps,
  TeamSchedule,
} from "./rsvpService";
