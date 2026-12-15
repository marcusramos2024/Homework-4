import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { leagues } from "@/server/leagues";
import { listMyTeams } from "@/server/rsvps";

export const metadata: Metadata = { title: "Dashboard · Fixture" };

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Your leagues</h1>
        <Link
          href="/leagues/new"
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
        >
          New league
        </Link>
      </div>
      {/* The list reads the session, so it streams in behind a boundary (cacheComponents). */}
      <Suspense fallback={<p className="mt-8 text-sm text-zinc-500">Loading your leagues…</p>}>
        <MyLeagues />
      </Suspense>
    </main>
  );
}

const roleLabel = { COORDINATOR: "Coordinator", CAPTAIN: "Captain", PLAYER: "Player" } as const;

async function MyLeagues() {
  // Teams the caller captains or plays on, so players get a link to their team page too.
  const [result, myTeams] = await Promise.all([leagues.listMyLeagues(), listMyTeams()]);
  if (!result.ok || !myTeams.ok) redirect("/sign-in");

  if (result.value.length === 0) {
    return (
      <p className="mt-8 rounded-lg border border-dashed border-black/15 p-6 text-sm text-zinc-600 dark:border-white/20 dark:text-zinc-400">
        You&apos;re not in any leagues yet. Create one to get started, or ask your coordinator to
        add you to a team.
      </p>
    );
  }

  return (
    <ul className="mt-8 divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/15 dark:border-white/15">
      {result.value.map((league) => (
        <li key={league.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="font-medium">{league.name}</p>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {league.sport} · {league.seasonStart} to {league.seasonEnd}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {league.roles.map((role) => (
              <span
                key={role}
                className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium dark:bg-zinc-800"
              >
                {roleLabel[role]}
              </span>
            ))}
            {myTeams.value
              .filter((team) => team.leagueId === league.id)
              .map((team) => (
                <Link
                  key={team.teamId}
                  href={`/teams/${team.teamId}`}
                  className="text-sm font-medium underline underline-offset-4"
                >
                  {team.teamName}
                </Link>
              ))}
            {league.roles.includes("COORDINATOR") && (
              <Link
                href={`/leagues/${league.id}/manage`}
                className="text-sm font-medium underline underline-offset-4"
              >
                Manage
              </Link>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
