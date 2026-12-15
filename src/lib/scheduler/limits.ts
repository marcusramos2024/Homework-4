import { err, ok, type Result } from "../result";

/** Upper bounds on what one generate call will take on, so it can't tie up the server. */
export const SCHEDULE_LIMITS = { teamsPerDivision: 64, slots: 5000, games: 10000 } as const;

export type SizeError = {
  code: "TOO_LARGE";
  limit: "TEAMS_PER_DIVISION" | "SLOTS" | "GAMES";
  max: number;
  actual: number;
};

/** Checks league size before any search runs. */
export function checkScheduleSize({
  teamsPerDivision,
  slots,
}: {
  teamsPerDivision: number[];
  slots: number;
}): Result<void, SizeError> {
  const largest = Math.max(0, ...teamsPerDivision);
  if (largest > SCHEDULE_LIMITS.teamsPerDivision) {
    return err({
      code: "TOO_LARGE",
      limit: "TEAMS_PER_DIVISION",
      max: SCHEDULE_LIMITS.teamsPerDivision,
      actual: largest,
    });
  }
  if (slots > SCHEDULE_LIMITS.slots) {
    return err({ code: "TOO_LARGE", limit: "SLOTS", max: SCHEDULE_LIMITS.slots, actual: slots });
  }
  const games = teamsPerDivision.reduce((sum, n) => sum + (n * (n - 1)) / 2, 0);
  if (games > SCHEDULE_LIMITS.games) {
    return err({ code: "TOO_LARGE", limit: "GAMES", max: SCHEDULE_LIMITS.games, actual: games });
  }
  return ok(undefined);
}
