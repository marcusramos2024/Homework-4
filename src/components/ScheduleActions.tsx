"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import {
  generateScheduleAction,
  publishScheduleAction,
  type ScheduleActionState,
} from "@/app/_actions/schedule";
import { runScheduleIntent } from "./scheduleIntent";

const idle: ScheduleActionState = { status: "idle" };

// Both buttons share one action state, so the message is always the latest action's result.
const scheduleAction = runScheduleIntent.bind(null, {
  generate: generateScheduleAction,
  publish: publishScheduleAction,
});

/** A submit button that names its intent and shows its own pending label. */
function IntentButton({
  intent,
  label,
  pendingLabel,
  disabled,
  className,
}: {
  intent: "generate" | "publish";
  label: string;
  pendingLabel: string;
  disabled: boolean;
  className: string;
}) {
  const { pending, data } = useFormStatus();
  const mine = pending && data?.get("intent") === intent;
  return (
    <button type="submit" name="intent" value={intent} disabled={disabled} className={className}>
      {mine ? pendingLabel : label}
    </button>
  );
}

/**
 * Generate and Publish buttons for a league's coordinator. Hiding these is only a
 * convenience: the server actions check the COORDINATOR role themselves.
 */
export function ScheduleActions({ leagueId, published }: { leagueId: string; published: boolean }) {
  const [latest, run, busy] = useActionState(scheduleAction, idle);

  if (published) {
    return (
      <p className="rounded-lg border border-black/10 px-4 py-3 text-sm dark:border-white/15">
        The schedule is published. Blackout dates are locked.
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Schedule actions">
      <form action={run} className="flex flex-col gap-2 sm:flex-row">
        <input type="hidden" name="leagueId" value={leagueId} />
        <IntentButton
          intent="generate"
          label="Generate schedule"
          pendingLabel="Generating..."
          disabled={busy}
          className="w-full rounded-full border border-black/10 px-5 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto dark:border-white/15"
        />
        <IntentButton
          intent="publish"
          label="Publish schedule"
          pendingLabel="Publishing..."
          disabled={busy}
          className="w-full rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background disabled:opacity-50 sm:w-auto"
        />
      </form>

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
