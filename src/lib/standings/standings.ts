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

/** Wins of each team in `group`, counting only games between two teams of the group. */
function miniLeagueWins(group: Tally[], games: ConfirmedGame[]): Map<string, number> {
  const wins = new Map<string, number>(group.map((tally) => [tally.teamId, 0]));
  for (const game of games) {
    const home = wins.get(game.homeTeamId);
    const away = wins.get(game.awayTeamId);
    if (home === undefined || away === undefined) continue;
    if (game.homeScore > game.awayScore) wins.set(game.homeTeamId, home + 1);
    else if (game.awayScore > game.homeScore) wins.set(game.awayTeamId, away + 1);
  }
  return wins;
}

/** Orders teams level on wins: mini-league wins, point diff, points for, then name A-Z. */
function orderTiedGroup(group: Tally[], games: ConfirmedGame[]): Tally[] {
  const mini = miniLeagueWins(group, games);
  return [...group].sort(
    (a, b) =>
      (mini.get(b.teamId) ?? 0) - (mini.get(a.teamId) ?? 0) ||
      b.pointDiff - a.pointDiff ||
      b.pointsFor - a.pointsFor ||
      a.teamName.localeCompare(b.teamName, "en") ||
      (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0),
  );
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

  const byWins = new Map<number, Tally[]>();
  for (const tally of tallies.values()) {
    byWins.set(tally.wins, [...(byWins.get(tally.wins) ?? []), tally]);
  }
  const ordered = [...byWins.entries()]
    .sort(([winsA], [winsB]) => winsB - winsA)
    .flatMap(([, group]) => orderTiedGroup(group, games));
  return ok(ordered.map((tally, index) => ({ ...tally, rank: index + 1 })));
}
