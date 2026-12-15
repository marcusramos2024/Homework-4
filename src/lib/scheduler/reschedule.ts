import type { DateString, TimeString } from "../league/types";
import { err, ok, type Result } from "../result";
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

const slotKey = (slot: SlotRef): string => `${slot.venueId}/${slot.slotId}`;

/** Suggests a new slot for each affected game. Every other game keeps its slot. */
export function suggestReschedule(input: RescheduleInput): Result<Move[], RescheduleError> {
  const affectedIds = new Set(input.affectedGameIds);
  const affected = input.games.filter((game) => affectedIds.has(game.id));

  // Every slot a game holds now is taken, the affected games' old slots included: those are
  // the slots that were cancelled or closed.
  const taken = new Set(input.games.flatMap((game) => (game.slot ? [slotKey(game.slot)] : [])));
  const free = new Map<string, SlotRef>();
  for (const slot of input.freeSlots) {
    if (!taken.has(slotKey(slot))) free.set(slotKey(slot), slot);
  }
  const candidates = [...free.values()];

  const used = new Set<string>();
  const moves: Move[] = [];
  for (const game of affected) {
    const to = candidates.find((slot) => !used.has(slotKey(slot)));
    if (!to) return err({ code: "NO_VALID_RESCHEDULE", unsatisfied: ["ENOUGH_SLOTS"] });
    used.add(slotKey(to));
    moves.push({ gameId: game.id, from: game.slot, to });
  }
  return ok(moves);
}
