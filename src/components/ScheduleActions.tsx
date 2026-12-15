"use client";

import { useActionState } from "react";
import {
  generateScheduleAction,
  publishScheduleAction,
  type ScheduleActionState,
} from "@/app/_actions/schedule";

const idle: ScheduleActionState = { status: "idle" };

/**
 * Generate and Publish buttons for a league's coordinator. Hiding these is only a
 * convenience: the server actions check the COORDINATOR role themselves.
 */
export function ScheduleActions({ leagueId, published }: { leagueId: string; published: boolean }) {
  const [generated, generate, generating] = useActionState(generateScheduleAction, idle);
  const [publishedState, publish, publishing] = useActionState(publishScheduleAction, idle);
  const busy = generating || publishing;
  const latest = publishedState.status !== "idle" ? publishedState : generated;

  if (published) {
    return (
      <p className="rounded-lg border border-black/10 px-4 py-3 text-sm dark:border-white/15">
        The schedule is published. Blackout dates are locked.
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Schedule actions">
      <div className="flex flex-col gap-2 sm:flex-row">
        <form action={generate}>
          <input type="hidden" name="leagueId" value={leagueId} />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full border border-black/10 px-5 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto dark:border-white/15"
          >
            {generating ? "Generating..." : "Generate schedule"}
          </button>
        </form>
        <form action={publish}>
          <input type="hidden" name="leagueId" value={leagueId} />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background disabled:opacity-50 sm:w-auto"
          >
            {publishing ? "Publishing..." : "Publish schedule"}
          </button>
        </form>
      </div>

      {latest.status !== "idle" && (
        <div
          role={latest.status === "error" ? "alert" : "status"}
          className={
            latest.status === "error"
              ? "rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
              : "rounded-lg border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100"
          }
        >
          <p>{latest.message}</p>
          {latest.status === "error" && latest.unsatisfied.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {latest.unsatisfied.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
