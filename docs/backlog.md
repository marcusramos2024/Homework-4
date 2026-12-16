# Backlog

Items to open as GitHub issues.

- If we ever add league deletion: `Game.timeSlot` and `RescheduleProposal.fromSlot` are `ON DELETE RESTRICT`, so deleting a league with a slotted game can fail mid-cascade. Handle it (e.g. `NoAction`) and add an integration test first.
- Membership revocation is a hard delete. `memberService` logs each removal (who, whom, role, team, when), but the database keeps no trail. Add soft delete (`revokedAt`/`revokedById`) or an append-only audit table.
- `User.email` is copied from Clerk once and never refreshed. Someone who changes their email, or had none verified on their first visit, can't be added to a team until their row is refreshed.
- Any signed-in user can create a league and so check whether an email has an account (`member.not_added` logs it). Add a per-user rate limit, or pending invitations that answer the same either way.
- Score writes don't re-check captaincy inside the transaction, so a captain removed mid-request can still finish that one request.

## Security review lows (PR #19)

- `ScoreReport.confirmedBy`/`resolvedBy` and `RescheduleProposal.decidedBy` are `ON DELETE SET NULL`: deleting a user anonymizes their approvals. Switch to `Restrict`.
- Composite `[x, leagueId]` relations use `ON UPDATE CASCADE`: changing a team's or division's `leagueId` would move memberships into another league. Use `onUpdate: Restrict` and treat `leagueId` as immutable.
- Two "published" flags (`League.publishedAt`, `Game.published`): document which gates public reads and test both in `publicReadService`.
- Preview migration guard checks the `FIXTURE_DB_TARGET` marker, not the database host: also assert the preview Neon host/branch, and pass only `DATABASE_URL_UNPOOLED` to the migrate step.
- CI's throwaway Postgres credentials are hard-coded: if gitleaks flags them, add an allowlist entry.
