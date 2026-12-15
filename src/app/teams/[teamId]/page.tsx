import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/ActionForm";
import { Field } from "@/components/Field";
import { TeamRsvps } from "@/components/TeamRsvps";
import { TeamScores } from "@/components/TeamScores";
import { blackouts, type TeamBlackouts } from "@/server/blackouts";
import { getTeamSchedule } from "@/server/rsvps";
import { addBlackoutAction, removeBlackoutAction } from "../actions";

export const metadata: Metadata = { title: "Team · Fixture" };

export default function TeamPage({ params }: PageProps<"/teams/[teamId]">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      {/* params and the session are request data: both are read inside the boundary. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading team…</p>}>
        <Team params={params} />
      </Suspense>
    </main>
  );
}

async function Team({ params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params;
  // Members-only read: the RSVP service checks that the caller captains this team or plays on
  // it, from our Membership rows. Everyone else (coordinators included) gets the 403 view.
  const result = await getTeamSchedule(teamId);
  if (!result.ok) {
    if (result.error.code === "UNAUTHENTICATED") redirect("/sign-in");
    forbidden();
  }
  const schedule = result.value;
  const { league } = schedule;

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-1">
        <p className="text-sm text-zinc-500">
          {league.name} · {league.sport} · {league.seasonStart} to {league.seasonEnd}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{schedule.team.name}</h1>
        <p className="text-sm text-zinc-500">
          {schedule.viewer === "CAPTAIN" ? "You captain this team." : "You play on this team."}
        </p>
        {league.published && (
          <Link
            href={`/leagues/${league.id}/schedule`}
            className="text-sm font-medium underline underline-offset-4"
          >
            View the league schedule
          </Link>
        )}
      </header>

      <TeamRsvps schedule={schedule} />

      {/* Captain-only. The blackout service checks the captaincy again on every read and write. */}
      {schedule.viewer === "CAPTAIN" && (
        <Suspense fallback={<p className="text-sm text-zinc-500">Loading blackout dates…</p>}>
          <CaptainBlackouts teamId={teamId} />
        </Suspense>
      )}

      {/* Loads and authorizes its own data; only captains get score forms. */}
      <TeamScores teamId={teamId} />
    </div>
  );
}

async function CaptainBlackouts({ teamId }: { teamId: string }) {
  const result = await blackouts.getTeamBlackouts(teamId);
  return result.ok ? <BlackoutsSection team={result.value} /> : null;
}

function formatDate(date: string): string {
  // A plain calendar date: format it in UTC so the day never shifts.
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function BlackoutsSection({ team }: { team: TeamBlackouts }) {
  const { league, remaining } = team;
  return (
    <section aria-labelledby="blackouts-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="blackouts-heading" className="text-lg font-semibold">
          Blackout dates
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Days your team can&apos;t play, like exams or travel. The schedule won&apos;t put a game
          on them. Up to {league.maxBlackouts} per team, between {league.seasonStart} and{" "}
          {league.seasonEnd}.
        </p>
      </div>

      {league.published && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          The schedule is published, so blackout dates are locked. Ask your coordinator if a game
          needs to move.
        </p>
      )}

      {team.blackouts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-black/15 p-4 text-sm text-zinc-600 dark:border-white/20 dark:text-zinc-400">
          No blackout dates yet.
        </p>
      ) : (
        <ul className="divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/15 dark:border-white/15">
          {team.blackouts.map((blackout) => (
            <li
              key={blackout.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <span className="font-medium">
                <time dateTime={blackout.date}>{formatDate(blackout.date)}</time>
              </span>
              {!league.published && (
                <ActionForm
                  action={removeBlackoutAction.bind(null, blackout.id)}
                  submitLabel="Remove"
                  className="flex flex-wrap items-center justify-end gap-2"
                >
                  {null}
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}

      {!league.published &&
        (remaining > 0 ? (
          <ActionForm
            action={addBlackoutAction.bind(null, team.team.id)}
            submitLabel="Add date"
            resetOnSuccess
          >
            <Field
              label="New blackout date"
              name="date"
              type="date"
              min={league.seasonStart}
              max={league.seasonEnd}
              required
              className="min-w-48 flex-1"
            />
          </ActionForm>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Your team has used all {league.maxBlackouts} blackout dates. Remove one to pick a
            different day.
          </p>
        ))}
      {!league.published && remaining > 0 && (
        <p className="text-sm text-zinc-600 dark:text-zinc-400" aria-live="polite">
          {remaining} of {league.maxBlackouts} left.
        </p>
      )}
    </section>
  );
}
