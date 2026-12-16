# Sprint 2 planning

**Dates:** Tue Dec 15 to Wed Dec 16, 2026
**Team:** Marcus Ramos, Theodore Pei
**Project deadline:** Wed Dec 16, 2:59am

## Sprint goal

The remaining user stories run end to end with server-side role checks:

- captains report and confirm scores
- coordinators cancel games and approve reschedules
- players RSVP

Two E2E flows prove it in a browser, and the docs describe what was built.

## Sprint 2 issues

| #   | Issue                                                                   | Owner    | Depends on    | Status                                                                        |
| --- | ----------------------------------------------------------------------- | -------- | ------------- | ----------------------------------------------------------------------------- |
| #10 | US-2: captain blackout dates (carried over from sprint 1)               | Marcus   | #8, #9        | Merged (PR #25)                                                               |
| #14 | US-5: score reporting with opposing captain confirmation                | Marcus   | #8            | Merged (PR #26)                                                               |
| #24 | fix: league setup edits allowed after publish, plus #23 review cleanups | Marcus   | #9, #11       | Merged (PR #27)                                                               |
| #13 | US-4: cancel game / close venue, reschedule proposals                   | Marcus   | #11           | Merged (PR #29)                                                               |
| #15 | US-6: team schedule and player RSVP                                     | Marcus   | #10           | Merged (PR #28)                                                               |
| #16 | Playwright E2E flows and coverage gate                                  | Marcus   | #13, #14, #15 | Merged (PR #30); issue stays open for the standings checks, which wait on #12 |
| #31 | docs: sprint 1 retro, sprint 2 plan, README, CLAUDE.md                  | Marcus   | #16           | This PR                                                                       |
| #12 | US-7: standings with tiebreakers and playoff seeding (carried over)     | Theodore | n/a           | Open                                                                          |

The work ran in batches, so that parallel branches never edited the same files at the same time:

- **Batch A:** #10, #14 and #24.
- **Batch B:** #13 and #15, which started only after Batch A was merged.
- **Batch C:** #16, then the docs.

## Changes from the sprint 1 retro

- Shared helpers (the league lock) were merged into one module in #24 before Batch B started.
- The E2E flows seed only the data that has no UI yet (captain memberships), and go through the real pages for everything else.
- Every PR runs a security review before it opens, and a fresh reviewer agent before it merges. A PR merges only when CI is fully green and that reviewer approves.

## Risks

| Risk                                                      | Mitigation                                                                                                  |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| #12 slips again, so there's no public standings page      | The public schedule shows final scores (#16). Standings stay with Theodore.                                 |
| E2E needs Clerk sign-in in CI                             | Use `@clerk/testing` with `+clerk_test` users in the Clerk dev instance and a throwaway Postgres container. |
| Integration tests can't reach Neon from the agent sandbox | They run in CI against Postgres. Run the suite against Neon from a human terminal before the deadline.      |
| No UI to grant captain or player roles                    | Seed memberships in tests. A membership-management screen is a follow-up.                                   |

## Known follow-ups (not in this sprint)

- Membership management: invite captains and players, and refuse one user on two teams in a league.
- Rescheduling:
  - a game whose proposal was rejected stays cancelled
  - no "cancel without reschedule"
  - no new slots after publish
- `server-only` is imported in `src/server/scores.ts` but isn't a declared dependency.
- Two messages still say only "Blackout dates are locked", but setup is locked too.
- Open bugs from before the sprints: #4 and #5 (salvage-path ID trimming).
