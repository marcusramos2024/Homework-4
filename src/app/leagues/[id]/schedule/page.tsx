import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getPublishedSchedule, type PublicGame } from "@/server/publicRead";

// Public page (see src/publicRoutes.ts). It reads only published, non-personal data through
// publicRead. params and the database are request-time, so they sit inside Suspense and
// the page heading prerenders as the static shell (cacheComponents).
export default function SchedulePage({ params }: PageProps<"/leagues/[id]/schedule">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading schedule...</p>}>
        <Schedule params={params} />
      </Suspense>
    </main>
  );
}

async function Schedule({ params }: Pick<PageProps<"/leagues/[id]/schedule">, "params">) {
  const { id } = await params;
  const schedule = await getPublishedSchedule(id);
  if (!schedule) notFound();

  return (
    <>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{schedule.league.name}</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {schedule.league.sport} schedule ·{" "}
          <Link href={`/leagues/${id}/standings`} className="underline underline-offset-2">
            Standings
          </Link>
        </p>
      </header>
      {schedule.games.length === 0 ? (
        <p className="rounded-lg border border-black/10 px-4 py-6 text-center text-sm text-zinc-600 dark:border-white/15 dark:text-zinc-400">
          The schedule has not been published yet. Check back soon.
        </p>
      ) : (
        <GamesByDate games={schedule.games} />
      )}
    </>
  );
}

function formatDate(date: string): string {
  // A plain calendar date: format it in UTC so the day never shifts.
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function GamesByDate({ games }: { games: PublicGame[] }) {
  const byDate = new Map<string, PublicGame[]>();
  for (const game of games) {
    const key = game.date ?? "unscheduled";
    byDate.set(key, [...(byDate.get(key) ?? []), game]);
  }

  return (
    <div className="flex flex-col gap-6">
      {[...byDate].map(([date, dayGames]) => (
        <section key={date} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            {date === "unscheduled" ? "No date" : formatDate(date)}
          </h2>
          <ul className="divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/15 dark:border-white/15">
            {dayGames.map((game) => (
              <li
                key={game.id}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="font-medium">
                  {game.homeTeam} <span className="text-zinc-500">vs</span> {game.awayTeam}
                  {game.status === "CANCELLED" && (
                    <span className="ml-2 text-xs font-normal text-red-600">Cancelled</span>
                  )}
                  {game.score && (
                    <span
                      className="ml-2 font-semibold tabular-nums"
                      aria-label={`Final score ${game.score.home} to ${game.score.away}`}
                    >
                      Final {game.score.home}–{game.score.away}
                    </span>
                  )}
                </span>
                <span className="text-sm text-zinc-600 dark:text-zinc-400">
                  {[game.start, game.venue, game.division, `Round ${game.round}`]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
