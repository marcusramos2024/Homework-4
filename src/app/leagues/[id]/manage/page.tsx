import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";
import { Suspense } from "react";
import { Disputes } from "@/components/Disputes";
import { Reschedules } from "@/components/Reschedules";
import { ScheduleActions } from "@/components/ScheduleActions";
import { TeamMembers } from "@/components/TeamMembers";
import { leagues } from "@/server/leagues";
import { DivisionsSection, LeagueDetailsSection, VenuesSection } from "./sections";

export const metadata: Metadata = { title: "Manage league · Fixture" };

export default function ManageLeaguePage({ params }: PageProps<"/leagues/[id]/manage">) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">
      {/* params and the session are request data: both are read inside the boundary. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading league…</p>}>
        <ManageLeague params={params} />
      </Suspense>
    </main>
  );
}

async function ManageLeague({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Coordinator-only read: the role check is in the service, against this league's
  // Membership rows. Everyone else gets the 403 view.
  const result = await leagues.getLeagueForManage(id);
  if (!result.ok) {
    if (result.error.code === "UNAUTHENTICATED") redirect("/sign-in");
    forbidden();
  }
  const league = result.value;

  return (
    <div className="flex flex-col gap-10">
      <header>
        <p className="text-sm text-zinc-500">
          {league.sport} · {league.seasonStart} to {league.seasonEnd} · {league.timeZone}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{league.name}</h1>
      </header>

      {league.published && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          The schedule is published, so the league&apos;s details, divisions, teams, venues and time
          slots are locked. Changing them now would break the published games. Rosters can still
          change.
        </p>
      )}

      <LeagueDetailsSection league={league} />
      <DivisionsSection league={league} />
      <TeamMembers leagueId={league.id} teams={league.divisions.flatMap((d) => d.teams)} />
      <VenuesSection league={league} />

      <section aria-labelledby="schedule-heading" className="flex flex-col gap-3">
        <h2 id="schedule-heading" className="text-lg font-semibold">
          Schedule
        </h2>
        <ScheduleActions leagueId={league.id} published={league.published} />
      </section>

      {league.published && <Reschedules leagueId={league.id} />}
      {league.published && <Disputes leagueId={league.id} />}
    </div>
  );
}
