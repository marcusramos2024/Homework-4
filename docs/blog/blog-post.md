# Building an intramural league app when Claude Code wrote 90% of it

For our CS 6983 final project, Theodore and I built Fixture, an app for running university intramural leagues. Coordinators set up a league, it generates a fair round-robin schedule around court times and captain blackout dates, captains report and confirm scores, and anyone can see the schedule and standings. It's live at [homework-4-zeta.vercel.app](https://homework-4-zeta.vercel.app) and the code is on [GitHub](https://github.com/marcusramos2024/Homework-4).

The interesting part is that Claude Code wrote about 90% of it. So this post is less about the app and more about what that was like.

## Setup before features

The first night I didn't build a single page. Instead I set up a CLAUDE.md split into a few files with @imports, hooks that block Claude from touching .env files and run Prettier and ESLint on every edit (plus tests before it stops), two skills (/fix-issue and /create-pr), and two reviewer agents, one for PR reviews and one for security. That was the best decision of the project. Every PR after that got the same checks without me thinking about it.

## TDD and reviews

The rule was a failing test committed first, then the code. We ended up with 74 red commits on main. It worked really well for the pure scheduling logic, where fast-check property tests caught cases I wouldn't have thought of. It slipped a little on the glue code, and the reviewer agent called that out a couple of times.

I expected the reviewer agent to rubber-stamp everything, but it didn't. It caught publishing not re-checking teams added after the schedule was generated, an unbounded scheduler search that could hang the server, and error messages that leaked whether an ID existed. A fresh agent reviewing the code is a lot better than the same session checking its own work.

## The real bugs were in the plumbing

The app code was mostly fine. The deploy setup was not. Preview deploys returned 500 because the Clerk secret was only set for production. The first production migration failed because `vercel pull` returns sensitive env vars as empty strings. And the last bug was a markdown file failing the Prettier check, which blocked the production deploy for a while. Claude was good at reading the logs and finding these, but each fix needed me in a dashboard.

## Worktrees and what I'd change

Most features were built two at a time in separate git worktrees. That was much faster, but both branches sometimes wrote the same helper, and one bug made it to main because a PR was reviewed before the feature it depended on existed. Next time I'd land the shared pieces first.

We also found late that there was no way in the UI to make someone a captain. The tests were seeding that directly in the database. It's fixed now, but it's a good reminder to click through the real app early instead of the night it's due.

Overall, my job shifted to setting up guardrails, making the calls the AI shouldn't make, and reviewing. Less typing, but still plenty of thinking.

_Drafted with Claude from our repo and PR history, edited by me._
