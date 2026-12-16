# Sprint 2 retro

**Sprint:** Tue Dec 15 to Wed Dec 16, 2026. **Written:** Dec 15 (ahead of the Dec 16 2:59am EST deadline), from the git and PR history.

## Goal and outcome

Goal: finish the remaining user stories (coordinator cancellations and reschedule proposals, player RSVP, and carried-over standings with playoff seeding) with server-side role checks, add browser E2E flows behind CI, and bring documentation up to date.

| Issue | What                                                       | Result (EST)                                                                            |
| ----- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| #15   | US-6 team schedule and player RSVP                         | Merged Dec 15, 18:55 (PR #28)                                                           |
| #13   | US-4 cancel game / close venue and reschedule proposals    | Merged Dec 15, 18:57 (PR #29)                                                           |
| #16   | Playwright E2E flows and 90% `src/lib` coverage gate       | Merged Dec 15, 19:14 (PR #30); standings E2E assertion added in PR #33                  |
| #31   | Sprint 1 retro, Sprint 2 plan, README and CLAUDE.md update | Merged Dec 15, 19:21 (PR #32)                                                           |
| #12   | US-7 standings with tiebreakers and playoff seeding        | Opened Dec 15, 19:39 (PR #33); CI green with unit, property, integration, and E2E tests |

All planned Sprint 2 user stories are merged on `main`, and the carried-over standings story (#12) is implemented in PR #33 with green CI (merge pending).

## What went well

- **Landing shared helpers before parallel work paid off.** Following the Sprint 1 retro action item, `leagueLock` was already shared on `main` before Batch B started, so US-6 (#15) and US-4 (#13) developed in parallel without duplicating lock logic or colliding on the same files.
- **Browser E2E finally ran in CI against real Clerk + Postgres.** PR #30 wired `@clerk/testing` with `+clerk_test` users and a throwaway Postgres container, verifying both the coordinator publish flow and the two-captain score confirmation flow end to end.
- **TDD and property tests caught edge cases early.** Strict red/green commits covered US-4, US-6, and US-7, and `fast-check` property tests verified invariants across round-robin generation, slot assignment, rescheduling, and standings order independence.
- **Automated C.L.E.A.R. reviews produced concrete fixes.** On PR #33, the AI reviewer caught that odd `playoffTeams` values rendered the wrong "not enough teams" message and noted missing end-to-end score confirmation coverage; both were addressed in follow-up commits on PR #33 along with the E2E standings check.

## What didn't go well

- **Work remained heavily skewed late into the final evening.** Most Sprint 2 merges happened in a short window on Dec 15, leaving PR #33, final documentation, and showcase deliverables close to the deadline.
- **Human partner reviews and async standups lagged behind code.** Automated C.L.E.A.R. reviews ran on every PR, but formal GitHub reviews between partners and Sprint 1/2 standup logs were still incomplete until the end of the sprint.
- **Local browser verification was still blocked without Clerk keys.** Because Clerk dev keys are not checked into the repo or available in agent sandboxes, Playwright E2E verification depended on GitHub Actions CI rather than local runs.

## Follow-ups and takeaways for future projects

1. **Schedule a hard mid-sprint integration checkpoint** so both partners land PRs and complete human C.L.E.A.R. reviews before the final day.
2. **Keep standup logs updated daily** alongside Slack threads rather than reconstructing entries at sprint close.
3. **Add E2E assertions in the same PR as each new public or role-gated page** so no page ships unrendered until a follow-up PR.
4. **Keep pure domain logic decoupled from Next.js and Prisma**—ADR-2 made unit and property testing fast and reliable even without database or auth credentials locally.
