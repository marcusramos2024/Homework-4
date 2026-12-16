# Sprint 1 retro

**Sprint:** Sun Dec 13 to Mon Dec 14, 2026. **Written:** Dec 15, from the git and PR history.

## Goal and outcome

Goal: by the end of Dec 14, a signed-in coordinator can set up a league, captains can submit blackout dates, and the coordinator can generate and publish a fair schedule; standings logic done and tested; all behind CI with server-side role checks.

| Issue  | What                                                      | Result (merge times in EST)                             |
| ------ | --------------------------------------------------------- | ------------------------------------------------------- |
| #6, #7 | Claude Code tooling, CI pipeline                          | Merged Dec 13 evening (PR #17, #18)                     |
| #8     | Prisma schema, Neon, Clerk with per-league roles          | Merged Dec 13 (PR #19), plus a deploy fix (#20, PR #21) |
| #9     | US-1 league setup                                         | Merged Dec 14, 20:46 (PR #22, 1 review round)           |
| #11    | US-3 generate and publish                                 | Merged Dec 14, 22:01 (PR #23, 2 review rounds)          |
| #10    | US-2 blackout dates                                       | Merged Dec 14, 22:28 (PR #25)                           |
| #14    | US-5 score reporting (planned for sprint 2, pulled in)    | Merged Dec 14, 22:27 (PR #26)                           |
| #24    | fix: setup edits allowed after publish, plus #23 cleanups | Merged Dec 14, 22:37 (PR #27)                           |
| #12    | US-7 standings and seeding                                | Not done: still open, no commits on `main`              |

Met except for standings: US-1, US-2 and US-3 merged on Dec 14, and US-5 and the #24 fix were pulled in from sprint 2. Almost everything merged in the last two hours of the sprint, and standings did not land.

## What went well

- **Tooling first paid off.** Hooks, CI, gitleaks and the review agents were in place before any feature code, so every later PR ran the same checks: typecheck, lint, tests, e2e build, npm audit and gitleaks.
- **The pure domain layer stayed pure.** The scheduler (`assignSlots`, `validateSchedule`) is in `src/lib` with property tests over random leagues. `src/lib` line coverage is above 99%.
- **Security review before every PR found real bugs** that tests didn't:
  - an unbounded scheduler search that a coordinator could use to block the server (#23)
  - a race where a slot edit could move a game without a proposal (#22)
  - error codes that revealed whether an ID existed (#22)
  - a published schedule that went stale when teams were added later (#23)
- **One review round requested changes and it mattered.** The PR #23 reviewer caught that publishing didn't re-check teams added after generation. That was fixed before merge.
- **Parallel work in git worktrees** let US-1 and US-3 be built at the same time without stepping on each other.

## What didn't go well

- **Standings (#12) didn't happen.** Theodore had no commits on `main` this sprint. The review bottleneck we planned for ("Theodore reviews everything") didn't happen either: AI reviewers did the C.L.E.A.R. reviews, and the human-review lines in the PR disclosures are still blank.
- **The integration tests never ran against Neon locally.** The Claude Code sandbox denies `.env*`, so the npm scripts couldn't see `DATABASE_URL_TEST`. They ran against Prisma's local Postgres (`prisma dev`) and CI's container instead. `prisma dev` also fails when test files run in parallel, which cost time.
- **Some services were written before their integration tests.** The pure rules were strict red/green, but in several PRs the service commit came one commit before its integration tests (flagged in the reviews of #25 and #26). In #23, two red tests were changed before their green commit. One was loosened, and the first PR description wrongly called it tightened.
- **Parallel branches duplicated code.** `lockLeague` existed in three places and the lazy-import workaround in two, and a later cleanup PR (#27) had to merge them. The `db.ts` build fix was found separately by both branches.
- **Merge dependencies left UI unmounted.** `ScheduleActions` and later `TeamScores` were built as components to be mounted after the other branch merged. Each needed a follow-up commit.
- **A real bug got through to `main`.** League setup edits were still allowed after publishing (#24), because #22's review came before #23 added publishing. It was fixed 36 minutes later in PR #27, still in sprint 1.
- **Nothing was tried in a browser** until the E2E flows in Sprint 2. Clerk keys aren't available to the agents.

## What we'll change

1. **Run integration tests against the Neon `test` branch from a human terminal before merging** (`! npm run test`), not only on `prisma dev` and CI.
2. **Commit integration tests before the service.** Role checks are acceptance criteria too.
3. **Before splitting work across parallel branches, land the shared pieces first** (the lock helper, the db client), and agree on who owns shared files such as the manage page and the team page.
4. **Write the E2E flow when the first page lands, not at the end.**
5. **Fill in the human-review line before merge**, and have Theodore review at least the security-relevant PRs.
6. **Decide earlier who owns #12** and give it a date, or cut the public standings page from scope.
