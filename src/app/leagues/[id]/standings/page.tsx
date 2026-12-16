import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getPublishedStandings, type PublicDivisionStandings } from "@/server/publicRead";

// Public page (see src/publicRoutes.ts). It reads only published, non-personal data through
// publicRead: team names and confirmed results. params and the database are request-time,
// so they sit inside Suspense (cacheComponents).
export default function StandingsPage({ params }: PageProps<"/leagues/[id]/standings">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading standings...</p>}>
        <Standings params={params} />
      </Suspense>
    </main>
  );
}

async function Standings({ params }: Pick<PageProps<"/leagues/[id]/standings">, "params">) {
  const { id } = await params;
  const standings = await getPublishedStandings(id);
  if (!standings) notFound();

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{standings.league.name}</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {standings.league.sport} standings ·{" "}
          <Link href={`/leagues/${id}/schedule`} className="underline underline-offset-2">
            Schedule
          </Link>
        </p>
      </header>
      {standings.divisions.length === 0 ? (
        <p className="rounded-lg border border-black/10 px-4 py-6 text-center text-sm text-zinc-600 dark:border-white/15 dark:text-zinc-400">
          No divisions yet. Check back soon.
        </p>
      ) : (
        standings.divisions.map((division) => (
          <Division
            key={division.division}
            division={division}
            playoffTeams={standings.playoffTeams}
          />
        ))
      )}
      <p className="text-xs text-zinc-500">
        Ranked by wins, then head-to-head among tied teams, point differential, points scored, and
        team name. Only confirmed scores count.
      </p>
    </>
  );
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function Division({
  division,
  playoffTeams,
}: {
  division: PublicDivisionStandings;
  playoffTeams: number;
}) {
  const nameOf = new Map(division.rows.map((row) => [row.teamId, row.teamName]));

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
        {division.division}
      </h2>
      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/15">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr className="border-b border-black/10 dark:border-white/15">
              <th scope="col" className="px-4 py-2 font-medium">
                #
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Team
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                W-L-T
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                PF
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                PA
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Diff
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/10 dark:divide-white/15">
            {division.rows.map((row) => (
              <tr key={row.teamId}>
                <td className="px-4 py-3 tabular-nums text-zinc-500">{row.rank}</td>
                <td className="px-4 py-3 font-medium">{row.teamName}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {row.wins}-{row.losses}-{row.ties}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{row.pointsFor}</td>
                <td className="px-4 py-3 text-right tabular-nums">{row.pointsAgainst}</td>
                <td className="px-4 py-3 text-right tabular-nums">{signed(row.pointDiff)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Playoff bracket (top {playoffTeams})
        </h3>
        {division.bracket.ok ? (
          <ul className="divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/15 dark:border-white/15">
            {division.bracket.value.map((match) => (
              <li key={match.highSeed} className="flex items-center gap-2 px-4 py-3">
                <span className="tabular-nums text-zinc-500">({match.highSeed})</span>
                <span className="font-medium">{nameOf.get(match.highTeamId)}</span>
                <span className="text-zinc-500">vs</span>
                <span className="tabular-nums text-zinc-500">({match.lowSeed})</span>
                <span className="font-medium">{nameOf.get(match.lowTeamId)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {division.bracket.error.code === "NOT_ENOUGH_TEAMS"
              ? `Not enough teams in this division for a ${playoffTeams}-team bracket.`
              : `No bracket: the playoff size must be an even number of at least 2 (it is ${playoffTeams}).`}
          </p>
        )}
      </div>
    </section>
  );
}
