import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Result } from "@/lib/result";
import { seedBracket, type BracketError, type BracketMatch } from "@/lib/standings/bracket";
import { computeStandings, type StandingRow } from "@/lib/standings/standings";

/** One published game, with nothing personal: team, division and venue names only. */
export type PublicGame = {
  id: string;
  division: string;
  round: number;
  /** Local date (YYYY-MM-DD) and start time (HH:MM), or null if the game has no slot. */
  date: string | null;
  start: string | null;
  venue: string | null;
  homeTeam: string;
  awayTeam: string;
  status: "SCHEDULED" | "CANCELLED" | "COMPLETED";
  /** Final score, set only once a confirmed or coordinator-resolved score completes the game. */
  score: { home: number; away: number } | null;
};

export type PublicSchedule = {
  league: { name: string; sport: string };
  published: boolean;
  games: PublicGame[];
};

export type PublicDivisionStandings = {
  division: string;
  rows: StandingRow[];
  /** First-round playoff matches, or why there are none (odd playoff size, too few teams). */
  bracket: Result<BracketMatch[], BracketError>;
};

export type PublicStandings = {
  league: { name: string; sport: string };
  playoffTeams: number;
  divisions: PublicDivisionStandings[];
};

export type PublicRead = {
  /** The league's published games, or null if there is no such league or it is unpublished. */
  getPublishedSchedule(leagueId: unknown): Promise<PublicSchedule | null>;
  /**
   * Standings and playoff seeding per division from confirmed scores of published games,
   * or null if there is no such league or it is unpublished.
   */
  getPublishedStandings(leagueId: unknown): Promise<PublicStandings | null>;
};

const leagueIdSchema = z.string().trim().min(1).max(64);

/**
 * Reads for public pages (ADR-4). Selects only published games and only non-personal
 * fields: never emails, rosters, RSVPs or user IDs.
 */
export function createPublicRead(db: PrismaClient): PublicRead {
  return {
    async getPublishedSchedule(input) {
      const leagueId = leagueIdSchema.safeParse(input);
      if (!leagueId.success) return null;

      const league = await db.league.findUnique({
        where: { id: leagueId.data },
        select: {
          name: true,
          sport: true,
          publishedAt: true,
          games: {
            where: { published: true },
            select: {
              id: true,
              round: true,
              status: true,
              homeScore: true,
              awayScore: true,
              division: { select: { name: true } },
              homeTeam: { select: { name: true } },
              awayTeam: { select: { name: true } },
              timeSlot: { select: { date: true, start: true, venue: { select: { name: true } } } },
            },
          },
        },
      });
      // An unpublished league is not public at all: not even its name or sport.
      if (!league || league.publishedAt === null) return null;

      const games: PublicGame[] = league.games.map((game) => ({
        id: game.id,
        division: game.division.name,
        round: game.round,
        date: game.timeSlot ? game.timeSlot.date.toISOString().slice(0, 10) : null,
        start: game.timeSlot?.start ?? null,
        venue: game.timeSlot?.venue.name ?? null,
        homeTeam: game.homeTeam.name,
        awayTeam: game.awayTeam.name,
        status: game.status,
        score:
          game.status === "COMPLETED" && game.homeScore !== null && game.awayScore !== null
            ? { home: game.homeScore, away: game.awayScore }
            : null,
      }));
      games.sort(
        (a, b) =>
          (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
          (a.start ?? "").localeCompare(b.start ?? "") ||
          (a.venue ?? "").localeCompare(b.venue ?? ""),
      );
      return { league: { name: league.name, sport: league.sport }, published: true, games };
    },

    async getPublishedStandings(input) {
      const leagueId = leagueIdSchema.safeParse(input);
      if (!leagueId.success) return null;

      const league = await db.league.findUnique({
        where: { id: leagueId.data },
        select: {
          name: true,
          sport: true,
          publishedAt: true,
          playoffTeams: true,
          divisions: {
            orderBy: { name: "asc" },
            select: {
              name: true,
              teams: { select: { id: true, name: true } },
              // homeScore and awayScore are only set from a confirmed or resolved report.
              games: {
                where: { published: true, homeScore: { not: null }, awayScore: { not: null } },
                select: {
                  id: true,
                  homeTeamId: true,
                  awayTeamId: true,
                  homeScore: true,
                  awayScore: true,
                },
              },
            },
          },
        },
      });
      if (!league || league.publishedAt === null) return null;

      const divisions = league.divisions.map((division): PublicDivisionStandings => {
        const games = division.games.flatMap((game) =>
          game.homeScore === null || game.awayScore === null
            ? []
            : [{ ...game, homeScore: game.homeScore, awayScore: game.awayScore }],
        );
        const standings = computeStandings(division.teams, games);
        // The schema keeps games inside their division and scores validated, so this is a bug.
        if (!standings.ok) throw new Error(`standings failed: ${standings.error.code}`);
        return {
          division: division.name,
          rows: standings.value,
          bracket: seedBracket(standings.value, league.playoffTeams),
        };
      });
      return {
        league: { name: league.name, sport: league.sport },
        playoffTeams: league.playoffTeams,
        divisions,
      };
    },
  };
}
