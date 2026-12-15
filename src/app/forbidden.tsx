import Link from "next/link";

/** Rendered when a page calls forbidden(): signed in, but not allowed (403). */
export default function Forbidden() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-4 py-16">
      <p className="text-sm font-medium text-zinc-500">403</p>
      <h1 className="text-2xl font-semibold tracking-tight">
        You don&apos;t have access to this page
      </h1>
      <p className="text-zinc-600 dark:text-zinc-400">
        Only the league&apos;s coordinators, or the team&apos;s captain, can open it.
      </p>
      <Link href="/dashboard" className="text-sm font-medium underline underline-offset-4">
        Back to your leagues
      </Link>
    </main>
  );
}
