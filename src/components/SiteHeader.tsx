import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense } from "react";

// The header itself is static and prerenders into the shell. Only the auth controls
// read the request (Clerk session), so they stream in behind a Suspense boundary,
// as cacheComponents requires.
export function SiteHeader() {
  return (
    <header className="flex items-center justify-between border-b border-black/10 px-6 py-3 dark:border-white/15">
      <Link href="/" className="font-semibold tracking-tight">
        Fixture
      </Link>
      <Suspense fallback={<div className="h-8 w-8" aria-hidden />}>
        <AuthControls />
      </Suspense>
    </header>
  );
}

function AuthControls() {
  return (
    <>
      <Show when="signed-out">
        {/* Forced: Clerk would otherwise send people back to the page they came from, and only
            the dashboard creates the User row a coordinator needs to add them to a team. */}
        <SignInButton forceRedirectUrl="/dashboard" signUpForceRedirectUrl="/dashboard">
          <button
            type="button"
            className="rounded-full border border-black/10 px-4 py-1.5 text-sm font-medium dark:border-white/15"
          >
            Sign in
          </button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-sm font-medium">
            Dashboard
          </Link>
          <UserButton />
        </div>
      </Show>
    </>
  );
}
