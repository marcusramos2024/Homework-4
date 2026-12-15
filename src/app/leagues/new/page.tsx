import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { Field, inputClass } from "@/components/Field";
import { createLeagueAction } from "../actions";

export const metadata: Metadata = { title: "New league · Fixture" };

const DEFAULT_TIME_ZONE = "America/New_York";

// No request data is read here, so the page prerenders. The proxy keeps signed-out
// visitors out, and createLeagueAction checks the session again on submit.
export default function NewLeaguePage() {
  const zones = Intl.supportedValuesOf("timeZone");
  if (!zones.includes(DEFAULT_TIME_ZONE)) zones.unshift(DEFAULT_TIME_ZONE);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Create a league</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        Start with the basics and your divisions. You can add teams, venues and time slots next.
        You&apos;ll be the league&apos;s coordinator.
      </p>

      <ActionForm
        action={createLeagueAction}
        submitLabel="Create league"
        className="mt-8 grid gap-4 sm:grid-cols-2"
      >
        <Field label="League name" name="name" required maxLength={100} className="sm:col-span-2" />
        <Field label="Sport" name="sport" required maxLength={100} placeholder="Basketball" />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Time zone</span>
          <select name="timeZone" defaultValue={DEFAULT_TIME_ZONE} className={inputClass}>
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </label>
        <Field label="Season starts" name="seasonStart" type="date" required />
        <Field label="Season ends" name="seasonEnd" type="date" required />
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="font-medium">Divisions (one per line)</span>
          <textarea
            name="divisions"
            required
            rows={3}
            defaultValue="Open"
            className="rounded-md border border-black/15 bg-white p-2 text-sm dark:border-white/20 dark:bg-zinc-900"
          />
        </label>
      </ActionForm>
    </main>
  );
}
