# Fixture

Intramural league scheduling for university rec programs. Coordinators build leagues and publish schedules, captains manage teams and report scores, players RSVP, and the public sees schedules and standings. Built by Marcus Ramos and Theodore Pei for CS 6983 Project 3.

Status: US-1 to US-7 are built, tested and on `main`:

- league setup
- captain and player rosters, added by email on the manage page (#37)
- blackouts
- generate and publish
- cancel and reschedule
- score reporting
- RSVP
- standings and playoff bracket

Two Playwright E2E flows run in CI. Not built yet: a UI for adding a second coordinator to a league.

Check what exists before assuming a file or helper is there.

Live: https://homework-4-zeta.vercel.app

Requirements and acceptance criteria: @docs/PRD.md
Architecture decisions: @docs/architecture.md
Testing strategy: @docs/testing.md
Context management: @docs/context-management.md
Next.js version notes: @AGENTS.md

## Tech stack

- Next.js 16, App Router, React 19, TypeScript (strict)
- PostgreSQL (Neon) via Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg` driver adapter)
- Clerk (`@clerk/nextjs`) for identity only; roles stored per league in our `Membership` table (ADR-7, no Clerk Organizations)
- Zod for validation, Tailwind CSS v4 for styling
- Vitest (unit, integration, property tests with fast-check), Playwright (E2E)
- Vercel for preview and production deploys, GitHub Actions for CI

## Commands

```
npm run dev             # local dev server on :3000
npm run test            # Vitest, single run
npm run test:watch      # Vitest watch mode (use during TDD)
npm run test:coverage   # coverage, fails under 70% lines
npm run test:e2e        # Playwright
npm run typecheck       # next typegen && tsc --noEmit
npm run lint            # ESLint
npm run format          # Prettier
npm run db:migrate      # prisma migrate dev against the Neon dev branch (.env.local)
npm run db:migrate:test # apply migrations to DATABASE_URL_TEST
npx prisma studio       # browse the dev database
```

Single test: `npx vitest run path/to/file.test.ts -t "test name"`. Single E2E: `npx playwright test tests/e2e/file.spec.ts`.

Vitest only collects `src/**/*.test.ts` and `tests/integration/**/*.test.ts` in a node environment (`.ts`, not `.tsx`). Coverage excludes `src/app/**`. The `@/` alias maps to `src/`.

Run `npm run typecheck && npm run lint && npm run test` before every commit.

CI (`.github/workflows/`): `ci.yml` runs lint + `format:check`, typecheck, test with coverage, Playwright e2e on a prod build, and `npm audit --audit-level=high` + gitleaks on every PR and push to main. `claude-review.yml` posts an AI review comment; `deploy.yml` deploys Vercel previews/prod only after CI passes. Run `npm run format:check` too, CI fails on Prettier drift.

## Next.js 16 notes

- Next.js 16 and React 19 APIs differ from older versions. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code, and follow deprecation notices.
- `next.config.ts` enables `cacheComponents` and `partialPrefetching`. Tailwind v4 runs through a Turbopack CSS loader rule.
- Route types are generated: globals like `LayoutProps<"/">` only exist after `next typegen`, which is why `typecheck` runs it first.

## Data layer

- Schema: `prisma/schema.prisma`. Config: `prisma7.config.ts` (Prisma 7's file name; `prisma.config.ts` is the legacy one). Prisma 7 does not load env files, so the config loads `.env.local` itself.
- Client is generated to `src/generated/prisma/` (git-ignored) by `postinstall` and `npm run build`. Import from `@/generated/prisma/client`, not `@prisma/client`.
- One `PrismaClient`: `db` from `src/server/db.ts`. Only `src/server` imports it.
- Env vars: `DATABASE_URL` (Neon pooled, `-pooler` host) at runtime; `DATABASE_URL_UNPOOLED` (direct) for the CLI and migrations; `DATABASE_URL_TEST` (Neon branch `test`, direct URL) for integration tests. `PRISMA_TARGET=test` points the CLI at the test database.
- Why `adapter-pg` and not `adapter-neon`: the Neon adapter speaks Neon's WebSocket/HTTP protocol and cannot reach CI's plain Postgres container; `pg` over TCP works for both.
- Instants are UTC `DateTime`. Local calendar values stay local: `date` columns are Postgres `DATE`, `start` is `"HH:MM"`, and `TimeSlot.startsAt` holds the UTC instant.
- Composite relations (`[teamId, leagueId]` -> `Team[id, leagueId]` and similar) make the database refuse a membership, team or game that points into another league.
- New migration: edit the schema, run `npm run db:migrate -- --name <what>`, commit `prisma/migrations/`. If `migrate dev` refuses because it is non-interactive (it does whenever it has warnings), generate the SQL instead: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/<UTC timestamp>_<name>/migration.sql`, then `npx prisma migrate deploy`.
- Databases per environment: local dev uses the Neon dev branch (`.env.local`), integration tests use branch `test` (or CI's container), Vercel Preview uses branch `preview`, Vercel Production uses `main`. Preview and Production each have their own `DATABASE_URL` / `DATABASE_URL_UNPOOLED` in Vercel; never scope one value to both.
- `deploy.yml` runs `prisma migrate deploy` after `vercel build` and before `vercel deploy`: the preview job against the `preview` branch (only if the Preview env has `FIXTURE_DB_TARGET=preview`, as a guard against migrating prod from a PR), the production job against `main`. The migration URL comes from GitHub repo secrets (`PREVIEW_DATABASE_URL_UNPOOLED`, `PROD_DATABASE_URL_UNPOOLED`) passed as `DATABASE_URL_UNPOOLED`, not from the pulled env file: `vercel pull` writes sensitive vars as empty strings (P1013). Keep these secrets in sync with Vercel's `DATABASE_URL_UNPOOLED` when a Neon URL changes. All open PRs share the `preview` branch, so a PR's migration is visible to other previews until it merges. `deploy.yml` runs from `main` (`workflow_run`), so changes to it only apply after merge.
- Vercel env needs `CLERK_SECRET_KEY` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` in every environment the app runs in (Preview included), or `clerkMiddleware` returns 500 on every request.
- Migrations reach production before the new code, so keep them additive (expand/contract): add columns and tables freely, but drop or rename only in a later release, after no deployed code uses the old shape.
- Not enforced by the schema, so services check them:
  - a score report's team is the game's home or away team (`scoreService`)
  - an RSVP's user is on one of the game's teams (`rsvpService`)
  - a game's two teams differ and are in the game's division (`scheduleService`)
  - a captain or player membership has a team, and a person holds at most one of them per league (`memberService`)
- Never grant anything from the stored `User.email` alone: it's copied once, isn't unique and can be out of date. `memberService` uses it to find candidates, then asks Clerk (`currentEmail`) which one holds that verified email now. Prisma's `mode: "insensitive"` is `ILIKE`, so `_` and `%` in the value are wildcards; compare exactly afterwards.
- A `User` row is created by the first `requireUser()` call, not by signing in. Sign-in falls back to `/dashboard`, which makes that call, unless Clerk was given another redirect.
- Writes that must not race publish or each other take `lockLeague(tx, leagueId)` from `src/server/leagueLock.ts` (`SELECT ... FOR UPDATE` on the league row) and re-check `publishedAt` inside the transaction. These are:
  - league setup edits (`editLocked`)
  - blackout adds and removes
  - generate and publish
  - reschedule proposals (cancel, close venue, approve, reject)

  Adding a team member takes the lock too, but skips the `publishedAt` check: rosters stay open after publish.

  Score writes lock the game row (`FOR UPDATE`). RSVP writes take a shared lock on it (`FOR SHARE`), so cancels and score confirmations wait for them.

- Long searches (generate, reschedule) run before the lock. They then re-lock, compare an input fingerprint and return `STALE_INPUT` if anything changed.
- Audit log lines are `{ event, leagueId or teamId, ..., userId, at }`, with IDs only, never emails or names. They come from `scoreService` (reported, confirmed, disputed, resolved), `scheduleService`, `blackoutService`, `rescheduleService` and `memberService` (added, removed). The last four also log refused attempts as `*.denied`, leaving out `userId` when the caller is signed out. League setup and RSVPs are not logged.
- Integration tests use `tests/integration/helpers/testDb.ts`. Each file creates its own rows with a random suffix and deletes them in `afterAll`, so files can run in parallel. Without `DATABASE_URL_TEST` they skip locally and fail in CI.
- Inside the Claude Code sandbox, the npm scripts can't read `.env.local`, which is denied, so `DATABASE_URL_TEST` is unset.
  - Agents run the integration tests against Prisma's local Postgres: `npx prisma dev --name <x>`, then `DATABASE_URL_TEST=<its url> npm run db:migrate:test` and `DATABASE_URL_TEST=... npx vitest run --no-file-parallelism`. The local server fails on parallel files and true concurrency tests with "unnamed prepared statement does not exist".
  - A human runs the suite against Neon with `! npm run test`.
  - CI runs it against a Postgres container.

## Auth

- Clerk handles identity only. `src/proxy.ts` runs `clerkMiddleware()` and calls `auth.protect()` on everything except `/`, `/leagues/:id/schedule`, `/leagues/:id/standings`, `/sign-in` and `/sign-up`. The proxy is a first gate, not authorization.
- Clerk Core 3 (`@clerk/nextjs` 7): use `<Show when="signed-in">` / `<Show when="signed-out">`; `SignedIn`/`SignedOut`/`Protect` were removed. `Show`, `<SignIn>` and `<SignUp>` read the request, so with `cacheComponents` they must sit inside `<Suspense>` (see `SiteHeader.tsx`, the sign-in page).
- `src/server/auth.ts` exports `requireUser()`, `requireRole(leagueId, role)` and `requireCaptainOf(teamId)`. Each returns a `Result` with error `UNAUTHENTICATED` or `FORBIDDEN`; return early on `!ok`.
  ```ts
  const caller = await requireRole(leagueId, "COORDINATOR");
  if (!caller.ok) return caller;
  ```
- `requireUser()` creates our `User` row the first time a Clerk user shows up and reads it by `clerkId` after that.
- Roles are exact, not hierarchical: a coordinator is not implicitly a captain. Roles and team IDs come only from `Membership` (via `AuthStore`).
- Pass `requireRole` the league ID of the loaded resource (`game.leagueId`), never a `leagueId` the client sent next to a `gameId`. After `requireRole(…, "CAPTAIN")`, use `membership.teamId`, not a client team ID.
- The proxy does not run `auth.protect()` on public pages, so server actions posted from them must still call a `require*` helper.
- Layout: decision rules in `src/lib/auth/permissions.ts` (pure); `createAuth({ identity, store })` in `src/server/authCore.ts` (unit-tested with fakes); Prisma store in `src/server/authStore.ts` (integration-tested); Clerk wiring in `src/server/auth.ts`.

## Claude Code setup

`gh` is at `/opt/homebrew/bin/gh`; use the full path if `gh` isn't on PATH.

- **Hooks** (`.claude/settings.json`, scripts in `.claude/hooks/`):
  - `protect-files.mjs` (PreToolUse, Edit/Write/MultiEdit): blocks edits to `.env*`, `prisma/migrations/**`, `package-lock.json`, `.git/`, and the tooling itself (`.claude/hooks/**`, `.claude/settings*.json`, `.githooks/**`), which a human changes outside Claude Code. Matching is case-insensitive and follows symlinks. It only covers the Edit/Write/MultiEdit tools, not Bash; reads and edits of `.env` are also blocked by the `permissions.deny` list in `.claude/settings.json`.
  - `format.mjs` (PostToolUse): runs Prettier on the edited file and `eslint --fix` on `.ts`/`.tsx`. Never blocks.
  - `stop-checks.mjs` (Stop): if `src/` or `tests/` changed, runs `typecheck`, `lint` and `test`; if one fails, it forces Claude to make one more attempt. The retry guard (`stop_hook_active`) then lets Claude stop even if checks still fail, so read the final output.
- **Agents** (`.claude/agents/`):
  - `security-reviewer`: read-only review of the branch diff vs `main` against the Security section here and the PRD security criteria.
  - `pr-reviewer`: C.L.E.A.R. review of a PR by number, posted with `gh pr comment`. Run it in a separate session from the one that wrote the code. Never edits code.
- **Skills** (`.claude/skills/`, user-invoked only):
  - `/fix-issue <n>`: TDD fix for an issue (red, green, checks).
  - `/create-pr <n>`: runs checks, pushes, opens a PR with `Closes #n` and the AI disclosure.
- **MCP servers** (`.mcp.json`, no secrets checked in):
  - `github`: GitHub's remote MCP server. Export `GITHUB_PERSONAL_ACCESS_TOKEN` in your shell before starting Claude.
  - `playwright`: `@playwright/mcp` for driving a browser.
- **Secret scanning:** `.githooks/pre-commit` runs `gitleaks git --pre-commit --staged --redact`. `npm install` sets `core.hooksPath` via the `prepare` script. Needs `brew install gitleaks`.

## Project layout

```
src/proxy.ts     clerkMiddleware: public vs signed-in routes
src/app/         routes, pages, server actions. Thin: auth check, validate, call a service.
src/server/      services and Prisma access. Only layer that touches the DB.
src/server/db.ts     the single PrismaClient (created on first use, so `next build` works without DATABASE_URL)
src/server/*Service.ts  testable services built with createXService({ auth, db, log, now }); the
                     matching file without "Service" (leagues.ts, scores.ts, ...) wires Clerk and db
src/server/leagueLock.ts  shared league row lock
src/server/publicReadService.ts  the only reads for public pages: published, non-personal fields
src/server/auth.ts   requireUser(), requireRole(leagueId, role), requireCaptainOf(teamId)
src/generated/prisma/  generated Prisma client (git-ignored)
src/lib/auth/        pure role and captaincy rules
src/lib/league/      league input schema and validation
src/lib/scheduler/   roundRobin, assignSlots, validateSchedule, reschedule (pure, seeded, step-capped)
src/lib/scores/      score report rules
src/lib/members/     roster rules: who can be added to a team, matching by email
src/lib/rsvp/        RSVP rules and turnout
src/lib/standings/   pure standings, tiebreakers, seeding
src/app/leagues/     /leagues/new, /leagues/[id]/manage (coordinator), /leagues/[id]/schedule and
                     /leagues/[id]/standings (public)
src/app/teams/       /teams/[teamId] (team captain and players; captain-only sections gated)
src/app/_actions/    server actions for schedule, reschedule, scores, rsvp, members
src/components/  UI components
tests/integration/   service tests against a test database
tests/e2e/       Playwright specs: coordinator flow, score flow, smoke. global.setup.ts creates
                 +clerk_test users in the Clerk dev instance (sk_test_ keys only); data the UI can't
                 make (a game in the past) is seeded via `prisma db execute`, never the generated client
                 (Playwright loads .ts as CJS and the client uses import.meta). Seeding runs only in
                 CI or with E2E_ALLOW_DEV_DB=1.
docs/            PRD, ADRs, testing, plans
```

## Coding conventions

- TypeScript strict. No `any`; use `unknown` and narrow. Export explicit return types from `src/lib` and `src/server`.
- Files: `camelCase.ts` for modules, `PascalCase.tsx` for components. Tests sit next to the code as `name.test.ts`; property tests as `name.property.test.ts`.
- Server Components by default. Add `"use client"` only for interactivity.
- Mutations go through server actions that call a service. No Prisma calls in `src/app`.
- Every server action and route handler parses input with a Zod schema before doing anything else.
- Dates: store UTC in the DB. The scheduler works with plain `{ date: "YYYY-MM-DD", start: "HH:MM" }` values in the league's local time zone. Never call `new Date()` or `Date.now()` inside `src/lib`; take "now" as a parameter.
- Errors from services are typed results (`{ ok: true, value } | { ok: false, error }`) for expected failures; throw only for bugs.
- Commit messages are short and lowercase, and never include Co-Authored-By or any Claude attribution lines.
- Commits follow Conventional Commits: `feat:`, `fix:`, `test:`, `refactor:`, `docs:`, `chore:`. TDD commits are tagged `(red)`, `(green)`, or `(refactor)`.
- One branch per GitHub issue: `feat/<issue-number>-short-name`.

## Do

- Read the acceptance criteria in docs/PRD.md before touching a feature, and write tests for them first.
- Keep `src/lib` pure: no imports from Next.js, React, Prisma, Clerk, `src/server`, or `src/app`.
- Check authorization on the server in every mutation and every non-public read, using the `require*` helpers.
- Make reschedules go through a `RescheduleProposal` that a coordinator approves.
- Keep the scheduler deterministic: pass an explicit seed.
- Use Plan mode for any change touching more than two files, and save the plan to `docs/plans/` if it spans sessions.
- When you learn something that would have saved time, suggest adding it here.

## Don't

- Don't read, print, or edit `.env` files, and never hard-code secrets or connection strings.
- Don't hand-edit files in `prisma/migrations/`. Change `schema.prisma` and generate a migration.
- Don't weaken or delete a failing test to make it pass. If the requirement changed, say so.
- Don't let public pages or endpoints return emails, rosters, or RSVPs.
- Don't trust role or team IDs sent from the client; derive them from the session.
- Don't add dependencies without asking first.
- Don't add LLM/AI SDK calls to the app. US-8 was cut (no SDK tokens for the class).

## Security (OWASP Top 10 awareness)

- **Broken access control (A01):** the biggest risk here. Captains must not edit other teams, players must not report scores. Every service checks membership; integration tests cover each role.
- **Injection (A03):** Prisma parameterizes queries. No `$queryRawUnsafe`. Zod validates every input.
- **Cryptographic failures / secrets (A02):** secrets only in Vercel env vars and local `.env`, never in the repo.
- **Insecure design (A04):** reschedules are proposals, never direct writes.
- **Security misconfiguration (A05):** no debug output in production, security headers set in `next.config.ts`.
- **Vulnerable components (A06):** `npm audit` runs in CI.
- **Auth failures (A07):** sessions come from Clerk only; no custom auth. Roles come from our `Membership` table, never from Clerk metadata or the client.
- **Data integrity (A08):** score changes require confirmation from the opposing captain or a coordinator.
- **Logging (A09):** log approvals, score disputes, and role changes with user ID and time.
- **SSRF (A10):** the app makes no user-controlled outbound requests.

## Definition of done

- Acceptance criteria from docs/PRD.md have tests, and they pass.
- `typecheck`, `lint`, and `test` pass locally and in CI.
- Role checks have an integration test for the allowed role and at least one denied role.
- No new secrets, no public exposure of personal data.
- PR includes AI disclosure (tool used, rough % AI-generated, what a human reviewed).
