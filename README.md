[![CI](https://github.com/marcusramos2024/Homework-4/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/marcusramos2024/Homework-4/actions/workflows/ci.yml)

# Fixture

Intramural league scheduling for university rec programs:

- Coordinators set up a league (divisions, teams, venues, time slots), generate a fair round-robin season, publish it, handle cancellations through reschedule proposals, and resolve score disputes.
- Captains submit blackout dates and report or confirm scores.
- Players RSVP.
- Anyone can see the published schedule and final scores.

**Live:** https://homework-4-zeta.vercel.app

**Demo video:** [Release page](https://github.com/marcusramos2024/Homework-4/releases/tag/demo-video) · [Direct MP4](https://github.com/marcusramos2024/Homework-4/releases/download/demo-video/fixture-demo.mp4) (5:45, captions burned in)

**Blog post:** [Building an intramural league app when Claude Code wrote 90% of it](https://dev.to/marcusramos2024/building-an-intramural-league-app-when-claude-code-wrote-90-of-it-805)

Built by Marcus Ramos and Theodore Pei for CS 6983 Project 3. Requirements are in [docs/PRD.md](docs/PRD.md), decisions in [docs/architecture.md](docs/architecture.md), and the testing strategy in [docs/testing.md](docs/testing.md).

## Architecture

```mermaid
flowchart LR
  browser[Browser] -->|every request| proxy[src/proxy.ts<br/>Clerk middleware]
  proxy --> app[src/app<br/>pages + server actions<br/>auth check, Zod parse]
  app --> services[src/server<br/>services: leagues, schedule, blackouts,<br/>scores, reschedule, rsvp, publicRead]
  services --> auth[src/server/auth.ts<br/>requireUser / requireRole / requireCaptainOf]
  auth --> clerk[(Clerk<br/>identity only)]
  auth --> memberships[(Membership table<br/>per-league roles)]
  services --> lib[src/lib<br/>pure rules: scheduler, reschedule,<br/>scores, rsvp, league validation]
  services --> prisma[Prisma 7 + adapter-pg]
  prisma --> neon[(Postgres on Neon)]
```

- **`src/lib`** is pure domain logic: no Next, React, Prisma or Clerk imports, and no clock (the caller passes "now" and a seed). It has unit and fast-check property tests.
- **`src/server`** is the only layer that touches the database. Every mutation and non-public read calls a `require*` helper on the league or team of the loaded row. Roles come from our `Membership` table, never from Clerk or the client.
- **`src/app`** stays thin: Zod-parse the input, call a service, render.
- **Public pages** read through `publicReadService`, which selects only published, non-personal fields.

## What it does

| Story                      | Where                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------- |
| US-1 league setup          | `/leagues/new`, `/leagues/[id]/manage` (coordinator only)                          |
| Rosters                    | Manage page: add or remove captains and players by email                           |
| US-2 blackout dates        | `/teams/[teamId]` (captain section), locked once published                         |
| US-3 generate and publish  | Manage page: **Generate** / **Publish**                                            |
| US-4 cancel and reschedule | Manage page: cancel a game or close a venue for a day; approve or reject proposals |
| US-5 score reporting       | `/teams/[teamId]`: report, confirm or dispute; disputes on the manage page         |
| US-6 schedule and RSVP     | `/teams/[teamId]`: upcoming games, RSVP, captain turnout warning                   |
| Public                     | `/leagues/[id]/schedule`: published games and final scores                         |
| US-7 standings             | `/leagues/[id]/standings`: standings and playoff bracket                           |

## Quick start

```bash
git clone https://github.com/marcusramos2024/Homework-4.git && cd Homework-4
npm install                 # also generates the Prisma client and sets the git hooks path
# create .env.local (see "Local setup" below)
npm run db:migrate          # apply migrations to your Neon dev branch
npm run dev                 # http://localhost:3000
```

Tests: `npm run test` (unit + integration), `npm run test:coverage` (70% lines overall, 90% for `src/lib`), `npm run test:e2e` (Playwright). The signed-in E2E flows need Clerk dev keys, a database, and `E2E_ALLOW_DEV_DB=1` outside CI. Use that flag only against your Neon dev branch, never a preview or production database: it seeds and deletes test rows.

## CI

GitHub Actions runs on every pull request and every push to `main`.

| Workflow      | File                                  | What it does                                                                                                                                                                                                                                                                                                                                                               |
| ------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI            | `.github/workflows/ci.yml`            | Separate jobs: `lint` (ESLint + Prettier check), `typecheck`, `test` (Vitest with coverage, report uploaded as an artifact), `e2e` (Playwright against `next build` + `next start` with a throwaway Postgres and `+clerk_test` users in the Clerk dev instance, report uploaded on failure), `security` (`npm audit --audit-level=high` + gitleaks over the full history). |
| Claude review | `.github/workflows/claude-review.yml` | Claude Code reviews the PR diff with C.L.E.A.R. and the security rules in `CLAUDE.md`, and posts one comment.                                                                                                                                                                                                                                                              |
| Deploy        | `.github/workflows/deploy.yml`        | After CI passes: a Vercel preview deploy for PRs (URL posted as a PR comment) and a production deploy for pushes to `main`. Vercel's own git deploys are off in `vercel.json`.                                                                                                                                                                                             |

Secrets live in GitHub Actions secrets and Vercel env vars, never in the workflow files: `CLAUDE_CODE_OAUTH_TOKEN`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, and (for the e2e build and sign-in) `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the Clerk dev instance (E2E refuses any key that isn't `sk_test_`).

Run the same checks locally before pushing:

```bash
npm run lint && npm run format:check && npm run typecheck && npm run test
npm run build && CI=1 npm run test:e2e
```

## Local setup

`.env.local` (git-ignored) needs:

| Variable                            | What                                                                |
| ----------------------------------- | ------------------------------------------------------------------- |
| `DATABASE_URL`                      | Neon dev branch, pooled connection string (host contains `-pooler`) |
| `DATABASE_URL_UNPOOLED`             | Neon dev branch, direct connection string (used by Prisma migrate)  |
| `DATABASE_URL_TEST`                 | Neon branch `test`, direct connection string (integration tests)    |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk dev instance                                                  |
| `CLERK_SECRET_KEY`                  | Clerk dev instance                                                  |

Then `npm install` (generates the Prisma client), `npm run db:migrate:test` once, and `npm run test`.
