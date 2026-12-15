import Link from "next/link";

const features = [
  {
    title: "Built from what you have",
    body: "Enter your divisions, teams, courts and the time slots the facility gives you. Fixture checks slots against the season and never double-books a venue.",
  },
  {
    title: "Fair schedules, automatically",
    body: "A round-robin season that respects blackout dates, avoids back-to-back nights and spreads late games evenly.",
  },
  {
    title: "Standings that keep themselves",
    body: "Captains report and confirm scores; standings, tiebreakers and playoff seeding update on their own.",
  },
];

// Public and static: no session read, so it prerenders into the shell.
export default function Home() {
  return (
    <main className="flex flex-1 flex-col">
      <section className="mx-auto flex w-full max-w-4xl flex-col items-start gap-6 px-4 py-20 sm:py-28">
        <p className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
          Intramural league scheduling
        </p>
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Stop rebuilding the season schedule in a spreadsheet.
        </h1>
        <p className="max-w-xl text-lg text-zinc-600 dark:text-zinc-400">
          Fixture turns your teams, venues and time slots into a fair season, reschedules only what
          a cancellation touches, and keeps standings up to date.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/dashboard"
            className="rounded-md bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            Go to your dashboard
          </Link>
          <Link
            href="/leagues/new"
            className="rounded-md border border-black/15 px-5 py-2.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            Create a league
          </Link>
        </div>
        <p className="text-sm text-zinc-500">
          New here? You&apos;ll be asked to{" "}
          <Link href="/sign-in" className="underline underline-offset-4">
            sign in
          </Link>{" "}
          first.
        </p>
      </section>

      <section className="border-t border-black/10 bg-zinc-50 dark:border-white/15 dark:bg-zinc-950">
        <ul className="mx-auto grid w-full max-w-4xl gap-8 px-4 py-14 sm:grid-cols-3">
          {features.map((feature) => (
            <li key={feature.title}>
              <h2 className="font-semibold">{feature.title}</h2>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{feature.body}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
