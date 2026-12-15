import type { DateString, TimeString } from "./types";

/** True for a time zone name the runtime's Intl data knows, e.g. "America/New_York". */
export function isTimeZone(value: string): boolean {
  if (value.trim() === "") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Offset of `timeZone` from UTC at the instant `utcMillis`, in milliseconds. */
function offsetAt(utcMillis: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(utcMillis);
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - (utcMillis - (utcMillis % 1000));
}

/**
 * The UTC instant (epoch milliseconds) of a local calendar date and time in `timeZone`.
 * Assumes valid inputs (isRealDate, isTime, isTimeZone). A local time skipped by a daylight
 * saving jump resolves to the instant one offset-change later, which is deterministic.
 */
export function localToUtc(date: DateString, start: TimeString, timeZone: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = start.split(":").map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hours, minutes);
  // First guess with the offset at the wall-clock time, then correct once in case the
  // offset differs at the real instant (near a daylight saving switch).
  const guess = wallClock - offsetAt(wallClock, timeZone);
  return wallClock - offsetAt(guess, timeZone);
}
