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
