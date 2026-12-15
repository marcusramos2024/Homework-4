import type { Season } from "./slotRules";
import type { DateString } from "./types";

// US-2 blackout rules, pure. The service loads the league and the team's current
// blackouts under the league lock and asks these functions before it writes.

export type BlackoutProblem =
  | { code: "LEAGUE_PUBLISHED" }
  | { code: "BLACKOUT_OUTSIDE_SEASON"; date: DateString; season: Season }
  | { code: "BLACKOUT_LIMIT"; max: number }
  | { code: "BLACKOUT_DUPLICATE"; date: DateString };

export type BlackoutState = {
  season: Season;
  maxBlackouts: number;
  published: boolean;
  /** The team's blackout dates already saved. */
  existing: readonly DateString[];
};

/** Problems with adding `date` to a team's blackouts; empty when it can be saved. */
export function addBlackoutProblems(state: BlackoutState, date: DateString): BlackoutProblem[] {
  // Published blackouts are final; nothing else about the date matters then.
  if (state.published) return [{ code: "LEAGUE_PUBLISHED" }];
  const problems: BlackoutProblem[] = [];
  // YYYY-MM-DD strings sort the same way the dates do.
  if (date < state.season.start || date > state.season.end) {
    problems.push({ code: "BLACKOUT_OUTSIDE_SEASON", date, season: state.season });
  }
  if (state.existing.includes(date)) {
    // Saving it again changes nothing, so the limit doesn't apply.
    problems.push({ code: "BLACKOUT_DUPLICATE", date });
  } else if (state.existing.length >= state.maxBlackouts) {
    problems.push({ code: "BLACKOUT_LIMIT", max: state.maxBlackouts });
  }
  return problems;
}

/** Problems with removing one of a team's blackouts; empty when it can be removed. */
export function removeBlackoutProblems(state: Pick<BlackoutState, "published">): BlackoutProblem[] {
  return state.published ? [{ code: "LEAGUE_PUBLISHED" }] : [];
}
