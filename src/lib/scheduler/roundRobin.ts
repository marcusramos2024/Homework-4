import { err, ok, type Result } from "../result";
import { shuffled } from "./random";

export type Round = { games: [string, string][]; bye: string | null };
export type RoundRobinSchedule = Round[];
export type RoundRobinError =
  { code: "TOO_FEW_TEAMS"; count: number } | { code: "DUPLICATE_TEAM_ID"; id: string };

/**
 * Single round robin using the circle method: the first team stays put while the
 * others rotate one place each round, so every pair meets exactly once. The seed
 * shuffles the team order first, so different seeds give different valid schedules.
 */
export function generateRoundRobin(
  teamIds: string[],
  seed: number,
): Result<RoundRobinSchedule, RoundRobinError> {
  if (teamIds.length < 2) return err({ code: "TOO_FEW_TEAMS", count: teamIds.length });

  const seen = new Set<string>();
  for (const id of teamIds) {
    if (seen.has(id)) return err({ code: "DUPLICATE_TEAM_ID", id });
    seen.add(id);
  }

  // An odd count gets a null placeholder; whoever is paired with it has the bye.
  const order = shuffled(teamIds, seed);
  const entrants: (string | null)[] = order.length % 2 === 0 ? order : [...order, null];
  const [fixed, ...rest] = entrants;
  const rounds: RoundRobinSchedule = [];

  for (let r = 0; r < rest.length; r++) {
    const circle = [fixed, ...rest.slice(r), ...rest.slice(0, r)];
    const games: [string, string][] = [];
    let bye: string | null = null;
    for (let i = 0; i < circle.length / 2; i++) {
      const a = circle[i];
      const b = circle[circle.length - 1 - i];
      if (a === null) bye = b;
      else if (b === null) bye = a;
      else games.push([a, b]);
    }
    rounds.push({ games, bye });
  }

  return ok(rounds);
}
