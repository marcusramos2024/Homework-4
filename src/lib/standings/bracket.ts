import { err, ok, type Result } from "../result";
import type { StandingRow } from "./standings";

export type BracketMatch = {
  highSeed: number;
  lowSeed: number;
  highTeamId: string;
  lowTeamId: string;
};

export type BracketError =
  | { code: "INVALID_BRACKET_SIZE"; size: number }
  | { code: "NOT_ENOUGH_TEAMS"; size: number; teams: number };

/** First-round matches for the top `k` teams by rank: 1 vs k, 2 vs k-1, and so on. */
export function seedBracket(rows: StandingRow[], k: number): Result<BracketMatch[], BracketError> {
  if (!Number.isInteger(k) || k < 2 || k % 2 !== 0) {
    return err({ code: "INVALID_BRACKET_SIZE", size: k });
  }
  if (k > rows.length) return err({ code: "NOT_ENOUGH_TEAMS", size: k, teams: rows.length });

  const seeded = [...rows].sort((a, b) => a.rank - b.rank).slice(0, k);
  const matches: BracketMatch[] = [];
  for (let high = 1; high <= k / 2; high++) {
    const low = k + 1 - high;
    matches.push({
      highSeed: high,
      lowSeed: low,
      highTeamId: seeded[high - 1].teamId,
      lowTeamId: seeded[low - 1].teamId,
    });
  }
  return ok(matches);
}
