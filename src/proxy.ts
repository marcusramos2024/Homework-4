import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Pages anyone can open without signing in. Everything else needs a Clerk session.
// This is only the first gate: every server action and non-public read still checks
// roles on the server through src/server/auth.ts.
export const isPublicRoute = createRouteMatcher([
  "/",
  "/leagues/:leagueId/schedule",
  "/leagues/:leagueId/standings",
  "/sign-in(.*)",
  "/sign-up(.*)",
]);

export default clerkMiddleware(
  async (auth, req) => {
    if (!isPublicRoute(req)) await auth.protect();
  },
  { signInUrl: "/sign-in", signUpUrl: "/sign-up" },
);

export const config = {
  matcher: [
    // Skip Next internals and static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
