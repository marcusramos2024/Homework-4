import type { DateString, TimeString } from "../league/types";
import { ok, type Result } from "../result";
import type { ScheduleConstraint } from "./assignSlots";

export type SlotRef = { venueId: string; slotId: string; date: DateString; start: TimeString };

export type ScheduledGame = {
  id: string;
  divisionId: string;
  homeTeamId: string;
  awayTeamId: string;
  /** Where the game is now; null if it has no slot. */
  slot: SlotRef | null;
};

export type RescheduleInput = {
  /** The league's divisions and teams, for the late-slot balance. */
  divisions: { id: string; teamIds: string[] }[];
  /** Every game on the schedule, the affected ones still at their old slots. */
  games: ScheduledGame[];
  /** The games to move: a cancelled game, or every game at a closed venue on that day. */
  affectedGameIds: string[];
  /** Slots the affected games may move to. Closed slots must already be left out. */
  freeSlots: SlotRef[];
  /** Blackout dates, keyed by team ID. */
  blackouts: Record<string, DateString[]>;
  seed: number;
};

export type Move = { gameId: string; from: SlotRef | null; to: SlotRef };

export type RescheduleError = {
  code: "NO_VALID_RESCHEDULE";
  unsatisfied: ScheduleConstraint[];
};

/** Suggests a new slot for each affected game. Every other game keeps its slot. */
export function suggestReschedule(input: RescheduleInput): Result<Move[], RescheduleError> {
  const games = new Map(input.games.map((game) => [game.id, game]));
  return ok(
    input.affectedGameIds.map((gameId, i) => ({
      gameId,
      from: games.get(gameId)?.slot ?? null,
      to: input.freeSlots[i],
    })),
  );
}
