# Individual reflection: Marcus Ramos

Going into Project 3, I assumed the hard part would be getting Claude Code to write good code. That turned out to be the easier part. Most of my effort went into deciding what Claude should and shouldn't touch, setting up checks so I didn't have to read every line, and fixing the problems that only showed up once we deployed.

## Guardrails before features

**Setup paid for itself.** I spent the first night on CLAUDE.md, hooks, skills and reviewer agents before writing any features. The hooks were the most useful piece: a PreToolUse hook blocked edits to `.env` files and migrations, a PostToolUse hook ran Prettier and ESLint after every edit, and a Stop hook ran the tests before Claude finished. Every change met the same bar without me having to ask.

**CLAUDE.md turned into a log of mistakes.** Whenever Claude did something wrong that a rule could prevent, I added the rule. Looking back, the git history of that file is a pretty good record of what went wrong and when.

## Reviews and TDD

**A separate reviewer caught real bugs.** I expected the reviewer agent to approve whatever the writer produced, since it is the same model. Because it started with fresh context and only saw the PR and CLAUDE.md, it found that publishing didn't re-check teams added after generation, that the scheduler search had no upper bound, and that some error codes leaked whether an ID existed.

**TDD worked well on pure logic and less well on glue code.** Keeping the scheduler free of Next.js and Prisma made fast-check property tests easy to write, and they caught edge cases I would not have written by hand. On service code, the implementation sometimes landed before its integration tests, so the rule only held when I was explicit about it.

## What I'd do differently

**Most of my time went to infrastructure.** Preview deploys returned 500 because a Clerk key was scoped only to production, and the first production migration failed because `vercel pull` writes sensitive variables as empty strings. Claude was good at reading logs and finding the cause, but each fix needed me in a dashboard.

**I should have checked the real app earlier.** We didn't post standups during the sprints, which made gaps like the untouched standings work less visible. I also relied on long autonomous runs, which were fast but meant I didn't click through production until the end. That's how we found there was no UI to make someone a captain; the tests had been seeding it in the database.

Overall, my role shifted from writing code to setting guardrails, making the decisions the AI shouldn't make (cutting the AI feature, choosing Clerk, separating databases per environment) and reviewing the results. It was less typing, but not less thinking.

_I used Claude to help draft this reflection from our project history, then edited it._
