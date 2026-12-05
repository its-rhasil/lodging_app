// Display helpers. Times are shown in the tenant's timezone (tenant settings), money in its currency.

let timezone = "Asia/Kolkata";
let currency = "INR";

export function setLocaleSettings(tz: string, cur: string) {
  timezone = tz;
  currency = cur;
}

export function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(value));
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone, day: "2-digit", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(value));
}

// Separate date and time in the lodge's timezone, as written in a paper register: "28/11/26", "6:19 pm".
export function dateShort(value: string | null | undefined): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "2-digit", month: "2-digit", year: "2-digit" })
    .format(new Date(value));
}

export function timeShort(value: string | null | undefined): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true })
    .format(new Date(value));
}

// "2026-11-16" plus n days, as "YYYY-MM-DD" (UTC arithmetic, so no timezone shift).
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// "2026-11-16" -> "Mon, 16 Nov 2026".
export function longDate(date: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })
    .format(new Date(`${date}T00:00:00Z`));
}

// Today's date in the lodge's timezone, as "YYYY-MM-DD" (en-CA formats dates that way).
export function todayInLodge(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date());
}

// For <input type="datetime-local">: the value is local wall-clock time without an offset.
// The API needs an aware datetime, so convert with the browser's offset (the desk's own clock).
export function localInputToIso(value: string): string {
  return new Date(value).toISOString();
}

/* ---- How this works ----
   lodgeDayStartIso: the exact moment a calendar day ("2026-12-05") begins in the lodge's timezone,
   as an ISO time the API understands (Audit trail by day, owner 2026-12-05). It starts from midnight
   UTC, measures how far the lodge's clock is from UTC at that moment, and shifts by that; a second
   pass covers a day on which the clock changes (summer time).
   ---- end ---- */
export function lodgeDayStartIso(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(new Date(instant));
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - instant;
  };
  let start = wall - offsetAt(wall);
  start = wall - offsetAt(start);
  return new Date(start).toISOString();
}

// "Sat, 5 Dec 2026" in the lodge's timezone (Rooms page heading, redesign 2026-12-05).
export function dayLabel(value: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, weekday: "short", day: "numeric", month: "short", year: "numeric",
  }).formatToParts(value);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}

export function balanceClass(value: string): string {
  const n = Number(value);
  if (n > 0) return "owes";
  if (n < 0) return "credit";
  return "settled";
}

export const TXN_LABELS: Record<string, string> = {
  room_charge: "Room",
  charge: "Charge",
  payment: "Payment",
  refund: "Refund",
  waiver: "Waiver",
  reversal: "Reversal",
};

// The lodge currency's symbol on its own, e.g. "₹" (for a box with the symbol in front).
export function currencySymbol(): string {
  const parts = new Intl.NumberFormat("en-IN", { style: "currency", currency }).formatToParts(0);
  return parts.find((p) => p.type === "currency")?.value ?? currency;
}
