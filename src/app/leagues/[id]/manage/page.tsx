import type { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { Suspense } from "react";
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
    if (result.error.code === "NOT_FOUND") notFound();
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

      <LeagueDetailsSection league={league} />
      <DivisionsSection league={league} />
      <VenuesSection league={league} />

      <section aria-labelledby="schedule-heading" className="flex flex-col gap-3">
        <h2 id="schedule-heading" className="text-lg font-semibold">
          Schedule
        </h2>
        {/*
          TODO(#11): render the schedule actions here once issue #11 lands:
            import { ScheduleActions } from "@/components/ScheduleActions";
            <ScheduleActions leagueId={league.id} />
        */}
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Schedule generation is coming soon.
        </p>
      </section>
    </div>
  );
}
