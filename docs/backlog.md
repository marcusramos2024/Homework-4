# Backlog

Items to open as GitHub issues.

- If we ever add league deletion: `Game.timeSlot` and `RescheduleProposal.fromSlot` are `ON DELETE RESTRICT`, so deleting a league with a slotted game can fail mid-cascade. Handle it (e.g. `NoAction`) and add an integration test first.
- Membership revocation is a hard delete. `memberService` logs each removal (who, whom, role, team, when), but the database keeps no trail. Add soft delete (`revokedAt`/`revokedById`) or an append-only audit table.
- `User.email` is copied from Clerk once and never refreshed. If someone changes their email, coordinators have to use the old one.

## Security review lows (PR #19)

- `ScoreReport.confirmedBy`/`resolvedBy` and `RescheduleProposal.decidedBy` are `ON DELETE SET NULL`: deleting a user anonymizes their approvals. Switch to `Restrict`.
- Composite `[x, leagueId]` relations use `ON UPDATE CASCADE`: changing a team's or division's `leagueId` would move memberships into another league. Use `onUpdate: Restrict` and treat `leagueId` as immutable.
- Two "published" flags (`League.publishedAt`, `Game.published`): document which gates public reads and test both in `publicReadService`.
- Preview migration guard checks the `FIXTURE_DB_TARGET` marker, not the database host: also assert the preview Neon host/branch, and pass only `DATABASE_URL_UNPOOLED` to the migrate step.
- CI's throwaway Postgres credentials are hard-coded: if gitleaks flags them, add an allowlist entry.
