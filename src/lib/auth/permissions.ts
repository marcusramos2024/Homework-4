// Pure authorization rules. The server loads the caller's Membership rows from our
// database and asks these functions; nothing here trusts client input or Clerk metadata.

export type Role = "COORDINATOR" | "CAPTAIN" | "PLAYER";

export type Grant = {
  leagueId: string;
  role: Role;
  teamId: string | null;
};

/**
 * The caller's membership with exactly `role` in `leagueId`, or null.
 * Roles are not hierarchical: a coordinator is not implicitly a captain or player.
 */
export function membershipFor<G extends Grant>(
  memberships: readonly G[],
  leagueId: string,
  role: Role,
): G | null {
  return memberships.find((m) => m.leagueId === leagueId && m.role === role) ?? null;
}

/** The caller's captain membership for `teamId`, or null. Players and coordinators don't count. */
export function captaincyOf<G extends Grant>(memberships: readonly G[], teamId: string): G | null {
  return (
    memberships.find((m) => m.role === "CAPTAIN" && m.teamId !== null && m.teamId === teamId) ??
    null
  );
}
