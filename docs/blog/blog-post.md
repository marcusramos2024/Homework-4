# Building an intramural league app when Claude Code wrote 90% of it

For our CS 6983 final project, Theodore and I built Fixture, a scheduling app for university intramural leagues. Coordinators set up divisions, teams, venues and time slots; the app generates a fair round-robin season around captain blackout dates; captains report and confirm scores; and anyone can view the published schedule and standings. It is live at [homework-4-zeta.vercel.app](https://homework-4-zeta.vercel.app), with the code on [GitHub](https://github.com/marcusramos2024/Homework-4).

Claude Code wrote roughly 90% of the code, so this post focuses on what that workflow looked like in practice.

## Setup before features

**Investing in guardrails first paid off.** Before building any pages, I set up a CLAUDE.md split into modules with @imports, three hooks (block edits to `.env` and migrations, run Prettier and ESLint after every edit, run tests before Claude stops), two skills (`/fix-issue` and `/create-pr`), and two sub-agents for C.L.E.A.R. PR reviews and security reviews. Every later PR inherited the same checks automatically.

**CLAUDE.md became a log of mistakes.** Whenever Claude got something wrong that a rule could prevent, the rule went into CLAUDE.md, so its git history shows how the project's conventions evolved.

## TDD and the writer/reviewer pattern

**Red/green TDD worked best on pure logic.** Every domain rule started with a failing test commit, and main ended up with 74 red commits. Keeping the scheduler free of Next.js and Prisma made fast-check property tests easy to write, and they caught edge cases we would not have written by hand. The pattern slipped on glue code, where a service occasionally landed one commit before its integration tests.

**A fresh-context reviewer found real bugs.** I expected the reviewer agent to approve whatever the writer produced. Instead it caught publishing not re-validating teams added after generation, an unbounded scheduler search that could hang the server, and error codes that revealed whether an ID existed.

## Where things broke

**Most issues were in deployment, not app code.** Preview deploys returned 500 because the Clerk secret was scoped only to production. The first production migration failed because `vercel pull` writes sensitive variables as empty strings, so we moved migration URLs into GitHub secrets. Late in the project, a markdown file failing the Prettier check blocked a production deploy. Claude diagnosed each issue quickly from the logs, but every fix required someone with dashboard access.

**Parallel worktrees traded speed for duplication.** Most features were built two at a time in separate worktrees. This was much faster, but parallel branches sometimes duplicated helpers, and one bug reached main because a PR was reviewed before the feature it depended on existed. Landing shared helpers first fixed this in the second sprint.

## Takeaways

1. **Set up guardrails before features.** Hooks, a deny list, CI and reviewer agents cost one evening and paid off on every PR.
2. **Keep domain logic pure** so TDD and property testing stay fast.
3. **Use a separate reviewer** rather than letting the writing session review itself.
4. **Click through the deployed app early.** We found late that there was no UI for granting captain roles because tests seeded them in the database. A short walkthrough after each feature would have caught it sooner.

Overall, the job shifted from writing code to setting guardrails, making the decisions the AI should not make, and reviewing the results.

_Drafted with Claude from our repo and PR history, then edited by us._
