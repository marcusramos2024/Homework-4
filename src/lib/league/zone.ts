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

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The UTC instant (epoch milliseconds) of a local calendar date and time in `timeZone`.
 * Assumes valid inputs (isRealDate, isTime, isTimeZone). Around a daylight saving switch:
 * - a time skipped by a spring-forward jump moves forward by the jump (02:30 -> 03:30);
 * - a time that happens twice in a fall-back hour resolves to the earlier instant.
 */
export function localToUtc(date: DateString, start: TimeString, timeZone: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = start.split(":").map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hours, minutes);
  // Zones change offset at most once around a given day, so the offsets a day before and a
  // day after are the only candidates. Keep those that really show this wall-clock time.
  const before = offsetAt(wallClock - DAY_MS, timeZone);
  const after = offsetAt(wallClock + DAY_MS, timeZone);
  const matches = [wallClock - before, wallClock - after].filter(
    (instant) => instant + offsetAt(instant, timeZone) === wallClock,
  );
  if (matches.length > 0) return Math.min(...matches);
  // In a spring-forward gap no instant shows this time. Reading it with the offset from
  // before the jump lands the same distance past the jump.
  return wallClock - before;
}
