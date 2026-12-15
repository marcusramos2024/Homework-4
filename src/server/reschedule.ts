import "server-only";
import type { Result } from "@/lib/result";
import {
  createRescheduleService,
  type CreatedProposal,
  type OpenProposal,
  type RescheduleBoard,
  type RescheduleService,
  type RescheduleServiceError,
} from "./rescheduleService";

// auth.ts and db.ts are imported on first use, not at module load, so `next build` can
// collect pages that import these actions without DATABASE_URL (as in CI).
async function service(): Promise<RescheduleService> {
  const [{ db }, { requireRole, requireUser }] = await Promise.all([
    import("./db"),
    import("./auth"),
  ]);
  return createRescheduleService({ db, auth: { requireRole, requireUser } });
}

type Proposals = Result<{ proposals: CreatedProposal[] }, RescheduleServiceError>;

/** Coordinator of the game's league: cancel it and propose a new slot. Nothing moves yet. */
export async function cancelGame(input: unknown): Promise<Proposals> {
  return (await service()).cancelGame(input);
}

/** Coordinator of the venue's league: propose new slots for every game there that day. */
export async function closeVenueForDay(input: unknown): Promise<Proposals> {
  return (await service()).closeVenueForDay(input);
}

/** Coordinator of the proposal's league: move the game to the proposed slot. */
export async function approveProposal(
  input: unknown,
): Promise<Result<{ gameId: string; toSlotId: string }, RescheduleServiceError>> {
  return (await service()).approveProposal(input);
}

/** Coordinator of the proposal's league: turn the proposal down. */
export async function rejectProposal(
  input: unknown,
): Promise<Result<{ gameId: string }, RescheduleServiceError>> {
  return (await service()).rejectProposal(input);
}

/** Open proposals; the league's coordinators only. */
export async function listOpenProposals(
  leagueId: unknown,
): Promise<Result<OpenProposal[], RescheduleServiceError>> {
  return (await service()).listOpenProposals(leagueId);
}

/** Published games, venues and open proposals for the manage page; coordinators only. */
export async function getRescheduleBoard(
  leagueId: unknown,
): Promise<Result<RescheduleBoard, RescheduleServiceError>> {
  return (await service()).getRescheduleBoard(leagueId);
}

export type {
  BoardGame,
  CreatedProposal,
  OpenProposal,
  RescheduleBoard,
  RescheduleServiceError,
  SlotLabel,
} from "./rescheduleService";
