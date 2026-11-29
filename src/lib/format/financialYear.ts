/**
 * The Indian financial year (April to March) containing an instant, read on
 * the INDIAN calendar — `indian_financial_year_at` (264) in TypeScript.
 *
 * ⚠️  NOT `getUTCMonth()` ON THE INSTANT ITSELF. 1 April begins at 18:30 UTC
 *     on 31 March (Asia/Kolkata is UTC+05:30 with no daylight saving), so
 *     reading the UTC calendar put the first five and a half hours of every
 *     Indian financial year in the year that had just ended. Invoices moved
 *     to India's calendar in 264 and TDS in 266; the earnings page picked its
 *     default year the UTC way until then too.
 */
/** The platform's financial and operational reporting calendar. */
export const INDIA_TIME_ZONE = "Asia/Kolkata";

const IST_OFFSET_MS = 330 * 60_000;

/**
 * Calendar day of an instant in India, in the database-compatible
 * `YYYY-MM-DD` form. Keep this separate from `Date#toISOString()`: that
 * always answers in UTC and moves the first 5½ hours of an Indian day back
 * to the previous date.
 */
export function indiaCalendarDay(at: Date | number = Date.now()): string {
  const instant = typeof at === "number" ? new Date(at) : at;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: INDIA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * A date-only value from an India-calendar query is not a UTC timestamp.
 * Anchor it at UTC midnight and explicitly format in India so an operator
 * travelling outside India still sees the day the database counted.
 */
export function formatIndiaCalendarDay(day: string): string {
  const instant = new Date(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(instant.getTime())) return day;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: INDIA_TIME_ZONE,
    day: "2-digit",
    month: "short",
  }).format(instant);
}

export function indianFinancialYear(at: Date | number = Date.now()): string {
  const ms = typeof at === "number" ? at : at.getTime();
  const d = new Date(ms + IST_OFFSET_MS);
  const y = d.getUTCFullYear();
  return d.getUTCMonth() >= 3
    ? `${y}-${String(y + 1).slice(2)}`
    : `${y - 1}-${String(y).slice(2)}`;
}
