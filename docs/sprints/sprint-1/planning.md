# Sprint 1 planning

**Dates:** Sun Dec 13 to Mon Dec 14, 2026
**Team:** Marcus Ramos, Theodore Pei
**Project deadline:** Wed Dec 16, 2:59am (Sprint 2 runs Dec 15 to 16)

## Sprint goal

By the end of Dec 14, a signed-in coordinator can set up a league, captains can submit blackout dates, and the coordinator can generate and publish a fair season schedule. Standings and seeding logic is done and tested. All of it is behind CI with server-side role checks.

## Sprint 1 issues

| #   | Issue                                                                                            | Owner    | Depends on                            |
| --- | ------------------------------------------------------------------------------------------------ | -------- | ------------------------------------- |
| #6  | chore: claude code tooling (hooks, .mcp.json, sub-agents, gitleaks pre-commit)                   | Marcus   | n/a                                   |
| #7  | chore: CI pipeline (lint, typecheck, tests, e2e, npm audit, AI PR review, vercel preview + prod) | Marcus   | n/a                                   |
| #8  | feat: prisma schema + neon + clerk auth with per-league roles (coordinator, captain, player)     | Marcus   | n/a                                   |
| #9  | US-1: league setup UI (divisions, venues, time slots)                                            | Marcus   | #8                                    |
| #10 | US-2: captain blackout dates                                                                     | Marcus   | #8, #9                                |
| #11 | US-3: generate and publish a fair season schedule                                                | Marcus   | #9, #10                               |
| #12 | US-7: standings with tiebreakers + playoff seeding                                               | Theodore | n/a (pure logic first, page after #8) |

Theodore also reviews all of Marcus's PRs.

Sprint 2 (Dec 15 to 16): #13 US-4 reschedule, #14 US-5 scores, #15 US-6 RSVP, #16 E2E + coverage, plus docs.

## Suggested order

1. #6 tooling and #7 CI first (Dec 13 morning), so every later PR gets checked.
2. #8 schema and auth. This blocks the rest of Marcus's work, so it goes next.
3. #9 US-1, then #10 US-2, then #11 US-3.
4. Theodore starts #12 right away in `src/lib/standings/`, since the domain logic needs no DB. The public standings page waits for #8.

## Risks

| Risk                                                                                                       | Impact                               | Mitigation                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two-day sprint with one person owning six issues                                                           | Sprint 1 spills into Sprint 2        | Do tooling, CI and schema first; cut UI polish before cutting tests. US-3 generator logic beats the publish UI.                                      |
| Scheduler constraints (no back-to-back, blackouts, late-slot balance) may have no solution for some inputs | US-3 is hard to finish or tests hang | Return unsatisfied constraints instead of searching forever; cap backtracking; keep property-test inputs small.                                      |
| Clerk and Neon setup (Clerk keys per environment, test DB, signing in from Playwright)                     | Blocks US-1, US-2, US-3              | Do #8 early on Dec 13; Clerk dev instance already works on previews (ADR-7); use `@clerk/testing` for E2E sign-in and a Neon branch for the test DB. |
| Schema changes between sprints                                                                             | Migration churn and conflicts        | Model all v1 entities in #8 up front; only change via `schema.prisma` + generated migrations.                                                        |
| Review bottleneck (Theodore reviews everything)                                                            | PRs wait and merges pile up          | Small PRs, one per issue; ping in standup; AI PR review catches basics first.                                                                        |
| Vercel preview and env var setup                                                                           | Can't demo or run E2E on previews    | Set up env vars as part of #7, check them with a trivial page before feature work.                                                                   |

## Definition of Done

An issue is done when all of these are true:

- [ ] **Tests first for domain logic:** failing test committed first (`(red)`), then the implementation (`(green)`), then cleanup (`(refactor)`). Each acceptance criterion in the issue has at least one test.
- [ ] **CI green:** lint, typecheck, unit + integration tests, E2E and npm audit all pass on the PR.
- [ ] **PR reviewed with C.L.E.A.R.** by the other teammate before merging.
- [ ] **AI disclosure in the PR:** tool used, rough % AI-generated, and what a human reviewed.
- [ ] **Server-side role checks:** every mutation and non-public read uses the `require*` helpers; integration tests cover the allowed role and at least one denied role.
- [ ] **Zod at the boundary:** every server action and route handler parses input with a Zod schema before doing anything else.
- [ ] **No secrets:** no secrets or connection strings in the repo; gitleaks passes.
- [ ] **npm audit clean** of high and critical vulnerabilities.
- [ ] No public page or endpoint returns emails, rosters or RSVPs.
