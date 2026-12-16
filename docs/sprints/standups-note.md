# A note on our standups

We forgot to post async standups during both sprints. We were heads-down shipping and didn't post them in Slack as we went, so there is no real-time standup record for Dec 13-16.

Below is what our standups would have looked like, written after the fact on Dec 15 from the git history, PRs and issues. They are a reconstruction, not something we posted on those days. Every item maps to a real commit, PR or issue in this repo.

Theodore has no Sprint 1 entries because he had no commits during Sprint 1; we didn't invent any.

## Sprint 1 (Dec 13-14)

### Marcus, Dec 13

- **Yesterday:** P3 proposal approved; repo had the HW4/HW5 scaffold, the round-robin scheduler and the `/fix-issue` skill.
- **Today:** cut US-8 (no SDK tokens for the class); set up Vercel, Neon and Clerk; sprint 1 planning and issues #6-#16; tooling PR #17 and CI PR #18.
- **Blockers:** none.

### Marcus, Dec 13 (night)

- **Today:** Prisma schema and Clerk auth with per-league roles (#19). Fixed preview 500s (Clerk secret missing in Preview) and gave previews their own Neon branch.
- **Blockers:** first production migration failed because `vercel pull` blanks sensitive vars; fixed in #21.

### Marcus, Dec 14

- **Yesterday:** tooling, CI/CD and auth merged; production deploy pipeline live.
- **Today:** US-1 league setup (#22) and US-3 generate/publish (#23) in parallel worktrees, then US-2 blackouts (#25) and US-5 scores (#26).
- **Blockers:** none.

## Sprint 2 (Dec 15-16)

### Marcus, Dec 15

- **Yesterday:** merged US-1, US-3, US-2, US-5 and the publish-lock fix (#22-#27).
- **Today:** US-6 RSVP, US-4 reschedule, Playwright E2E.
- **Blockers:** integration tests can't read the Neon test URL from the agent sandbox, so they run in CI.

### Marcus, Dec 15 (evening)

- **Yesterday:** merged US-4 (#29), US-6 (#28), E2E and coverage gate (#30), sprint docs (#32).
- **Today:** review Theodore's PRs, blog draft.
- **Blockers:** none.

### Marcus, Dec 15 (night)

- **Today:** merge #33-#36 (standings, salvage fix, Stryker, sprint 2 retro), production walkthrough, blog, video, reflections.
- **Blockers:** none.

### Theodore, Dec 15 (start)

- **Today:** US-7 standings and playoff seeding (#12) with strict TDD.
- **Blockers:** none.

### Theodore, Dec 15 (mid)

- **Done:** standings table, input errors, 2- and 3-team tiebreaks, bracket seeding (red/green each).
- **Today:** property tests, public standings page, E2E check.
- **Blockers:** none.

### Theodore, Dec 15 (PRs open)

- **Done:** opened #33 (US-7), #36 (fix for #4 and #5), #35 (Stryker mutation testing), #34 (sprint 2 retro).
- **Blockers:** none.

## What we'd change

Post standups in Slack at the start of each work session, even when the work is going fast. A one-line standup takes a minute and would have made the Sprint 1 gap on #12 visible a day earlier.
