import type { BlackoutProblem } from "./blackoutRules";
import type { LeagueError } from "./types";

/** "seasonEnd" -> "Season end", "divisions.1" -> "Divisions 1". */
function fieldLabel(path: string): string {
  const words = path
    .replace(/\./g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A sentence a coordinator can act on, for one league validation problem. */
export function describeProblem(problem: LeagueError): string {
  switch (problem.code) {
    case "INVALID_INPUT":
      return problem.path ? `${fieldLabel(problem.path)}: ${problem.message}` : problem.message;
    case "SEASON_END_BEFORE_START":
      return "The season must end on or after the day it starts.";
    case "SLOT_OUTSIDE_SEASON":
      return "That slot is outside the season dates.";
    case "SLOT_CROSSES_MIDNIGHT":
      return "A slot has to end by midnight.";
    case "SLOT_OVERLAP":
      return "That slot overlaps another slot at this venue.";
    case "DUPLICATE_ID":
      return `Duplicate ${problem.kind}.`;
    case "DUPLICATE_NAME":
      return `There is already a ${problem.kind} called "${problem.name}".`;
  }
}

/** A sentence a captain can act on, for one blackout problem. */
export function describeBlackoutProblem(problem: BlackoutProblem): string {
  switch (problem.code) {
    case "LEAGUE_PUBLISHED":
      return "The schedule is published, so blackout dates are locked.";
    case "BLACKOUT_OUTSIDE_SEASON":
      return `Pick a date in the season, ${problem.season.start} to ${problem.season.end}.`;
    case "BLACKOUT_LIMIT":
      return `Your team already has the most blackout dates allowed (${problem.max}).`;
    case "BLACKOUT_DUPLICATE":
      return `${problem.date} is already one of your blackout dates.`;
  }
}
