import type { Team } from "../league/types";
import { err, ok, type Result } from "../result";

/** A game whose score is final (confirmed or resolved). Only these count toward standings. */
export type ConfirmedGame = {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
};

export type StandingRow = {
  teamId: string;
  teamName: string;
  /** 1..n, no shared ranks. */
  rank: number;
  played: number;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
};

export type StandingsError =
  | { code: "UNKNOWN_TEAM"; gameId: string; teamId: string }
  | { code: "INVALID_SCORE"; gameId: string }
  | { code: "SELF_GAME"; gameId: string; teamId: string }
  | { code: "DUPLICATE_TEAM_ID"; teamId: string };

type Tally = Omit<StandingRow, "rank">;

function emptyTally(team: Team): Tally {
  return {
    teamId: team.id,
    teamName: team.name,
    played: 0,
    wins: 0,
    losses: 0,
    ties: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    pointDiff: 0,
  };
}

function record(tally: Tally, scored: number, conceded: number): void {
  tally.played += 1;
  tally.pointsFor += scored;
  tally.pointsAgainst += conceded;
  tally.pointDiff = tally.pointsFor - tally.pointsAgainst;
  if (scored > conceded) tally.wins += 1;
  else if (scored < conceded) tally.losses += 1;
  else tally.ties += 1;
}

function isValidScore(score: number): boolean {
  return Number.isInteger(score) && score >= 0;
}

function checkGame(game: ConfirmedGame, tallies: Map<string, Tally>): StandingsError | null {
  for (const teamId of [game.homeTeamId, game.awayTeamId]) {
    if (!tallies.has(teamId)) return { code: "UNKNOWN_TEAM", gameId: game.id, teamId };
  }
  if (game.homeTeamId === game.awayTeamId) {
    return { code: "SELF_GAME", gameId: game.id, teamId: game.homeTeamId };
  }
  if (!isValidScore(game.homeScore) || !isValidScore(game.awayScore)) {
    return { code: "INVALID_SCORE", gameId: game.id };
  }
  return null;
}

/** Games `teamId` won against `opponentId`. */
function headToHeadWins(games: ConfirmedGame[], teamId: string, opponentId: string): number {
  return games.filter(
    (game) =>
      (game.homeTeamId === teamId &&
        game.awayTeamId === opponentId &&
        game.homeScore > game.awayScore) ||
      (game.awayTeamId === teamId &&
        game.homeTeamId === opponentId &&
        game.awayScore > game.homeScore),
  ).length;
}

/** Builds the standings table for one division from its teams and confirmed games. */
export function computeStandings(
  teams: Team[],
  games: ConfirmedGame[],
): Result<StandingRow[], StandingsError> {
  const tallies = new Map<string, Tally>();
  for (const team of teams) {
    if (tallies.has(team.id)) return err({ code: "DUPLICATE_TEAM_ID", teamId: team.id });
    tallies.set(team.id, emptyTally(team));
  }

  for (const game of games) {
    const invalid = checkGame(game, tallies);
    if (invalid) return err(invalid);
  }

  for (const game of games) {
    const home = tallies.get(game.homeTeamId)!;
    const away = tallies.get(game.awayTeamId)!;
    record(home, game.homeScore, game.awayScore);
    record(away, game.awayScore, game.homeScore);
  }

  const ordered = [...tallies.values()].sort(
    (a, b) =>
      b.wins - a.wins ||
      headToHeadWins(games, b.teamId, a.teamId) - headToHeadWins(games, a.teamId, b.teamId),
  );
  return ok(ordered.map((tally, index) => ({ ...tally, rank: index + 1 })));
}
