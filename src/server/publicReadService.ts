import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";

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

export type PublicRead = {
  /** The league's published games, or null if there is no such league or it is unpublished. */
  getPublishedSchedule(leagueId: unknown): Promise<PublicSchedule | null>;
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
  };
}
