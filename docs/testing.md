# Testing strategy

## Test pyramid

| Layer       | Tool                | Location                            | What it covers                                                          |
| ----------- | ------------------- | ----------------------------------- | ----------------------------------------------------------------------- |
| Unit        | Vitest              | `src/**/*.test.ts` next to the code | Scheduler, rescheduler, standings, seeding, Zod schemas, auth helpers   |
| Property    | Vitest + fast-check | `src/lib/**/*.property.test.ts`     | Scheduler and standings invariants over random leagues                  |
| Mutation    | Stryker + Vitest    | `stryker.config.mjs` (`src/lib/`)   | Verifies unit/property tests catch injected faults in pure domain rules |
| Integration | Vitest              | `tests/integration/`                | Services against a test Postgres database, including role checks        |
| E2E         | Playwright          | `tests/e2e/`                        | Main flows in a real browser                                            |

## TDD rules

- New domain logic is written test first: commit the failing test (`test: ... (red)`), then the minimum implementation (`feat: ... (green)`), then any cleanup (`refactor: ...`).
- One acceptance criterion from docs/PRD.md becomes at least one test. Name tests after the criterion, for example `it("never schedules a team on consecutive days")`.
- Do not change a test to make it pass unless the requirement changed; say so in the commit message if it did.

## Property tests worth having

- Every pair of teams in a division meets exactly once.
- No team appears twice on one day, or on consecutive days.
- No game lands on a blackout date.
- Late-slot count spread across teams is at most 1.
- Rescheduling moves only the cancelled games.
- Standings order is a total order and does not depend on input order.

## E2E flows (minimum)

1. Coordinator creates a league, generates a schedule, and publishes it.
2. Captain reports a score, the other captain confirms it, and public standings update.

## Coverage and mutation testing

Target 70% lines overall and 90% for `src/lib/`. Run `npm run test:coverage`. CI fails below the threshold.

For pure domain modules in `src/lib/`, `npm run test:mutation` runs Stryker with `@stryker-mutator/vitest-runner` against `vitest.mutation.config.mts` (unit and property tests under `src/**/*.test.ts` only, never integration tests). Thresholds are `high: 80`, `low: 60`, `break: 70`; `test:mutation` is a local/manual check and does not run in CI. `assignSlots.ts` is excluded from the default run because its 5,000-game stack-depth stress test exceeds Vitest's 60s timeout under instrumentation, so the reported score does not cover the scheduler core. Reports are written to `reports/mutation/` (git-ignored), and `.env*` files are excluded from Stryker's sandbox copy.

Baseline findings from the first run (87.99% → 89.20% across 17 modules, 1,241 mutants):

- `src/lib/scheduler/ruleText.ts` had 0% coverage (9 uncovered mutants) and moved to 100% after adding `ruleText.test.ts`.
- `src/lib/league/commands.ts` moved from 74.19% to 93.55% after adding tests for multiple distinct divisions, `timeZone` trimming, readable validation messages, and `blackoutInputSchema`.

## Commands

```
npm run test            # unit + integration, single run
npm run test:watch      # watch mode while doing TDD
npm run test:coverage   # with coverage report
npm run test:mutation   # Stryker mutation testing on src/lib
npm run test:e2e        # Playwright
npm run typecheck       # tsc --noEmit
npm run lint            # ESLint
npm run format          # Prettier write
```
