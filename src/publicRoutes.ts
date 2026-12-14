import { createRouteMatcher } from "@clerk/nextjs/server";

// Pages anyone can open without signing in. Everything else needs a Clerk session.
// This is only the first gate: every server action and non-public read still checks
// roles on the server through src/server/auth.ts.
export const PUBLIC_ROUTES = [
  "/",
  "/leagues/:leagueId/schedule",
  "/leagues/:leagueId/standings",
  "/sign-in(.*)",
  "/sign-up(.*)",
];

export const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES);
