import { useState } from "react";
import { createPortal } from "react-dom";
import { longDate } from "./format";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "./icons";
import { SheetHandle } from "./SheetHandle";
import { useIsMobile } from "./useIsMobile";

// Dates are "YYYY-MM-DD" (a calendar day, no time), or "" when not picked.
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`; // m: 0 = January

// Today on the desk's clock.
function localToday(): string {
  const d = new Date();
  return ymd(d.getFullYear(), d.getMonth(), d.getDate());
}

// "2026-12-06" plus n days (UTC arithmetic, so no timezone shift).
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const fmt = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(`${date}T00:00:00Z`));

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/* ---- How this works ----
   DateSheet: the calendar panel (owner's design, 2026-12-06, "Check-out Date"). A sheet from the
   bottom on a phone (drag the dash down to close, no ✕), a small card in the middle on a laptop
   (with a round ✕).
   - Title (e.g. "Check-out Date") and the picked day in teal ("Sunday, Dec 6, 2026").
   - Today / Yesterday / Tomorrow, then the month with ‹ › to change it, and six weeks of days
     (Sunday first; days of the next/previous month are grey and still pickable). Days outside
     min / max are faded and can't be picked (e.g. a check-in can't be dated in the future).
   - The pick is a draft until "Confirm Date"; tapping outside closes without saving.
   - Drawn at the end of the page, so it opens on top of any dialog.
   ---- end ---- */
export function DateSheet({ title, value, min, max, today = localToday(), onDone, onClose }: {
  title: string; value: string; min?: string; max?: string; today?: string;
  onDone: (date: string) => void; onClose: () => void;
}) {
  const mobile = useIsMobile();
  const [draft, setDraft] = useState(value || today);
  const [view, setView] = useState(() => {
    const [y, m] = (value || today).split("-").map(Number);
    return { y, m: m - 1 };
  });
  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max);
  const choose = (d: string) => {
    if (!allowed(d)) return;
    setDraft(d);
    const [y, m] = d.split("-").map(Number);
    setView({ y, m: m - 1 });
  };
  const moveMonth = (n: number) => setView(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (m + n + 12) % 12 }));

  // Six weeks starting on the Sunday on or before the 1st of the month.
  const first = ymd(view.y, view.m, 1);
  const start = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const inMonth = (d: string) => Number(d.slice(5, 7)) - 1 === view.m;

  const quick: [string, string][] = [["Today", today], ["Yesterday", addDays(today, -1)], ["Tomorrow", addDays(today, 1)]];

  return createPortal(
    <div className="modal-backdrop dlg-backdrop ts-backdrop" onClick={onClose}>
      <div className="dlg ds" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        {mobile && <SheetHandle onClose={onClose} />}
        <div className="ds-head">
          <span>
            <strong>{title}</strong>
            <span className="ds-read">{fmt(draft, { weekday: "long", month: "short", day: "numeric", year: "numeric" })}</span>
          </span>
          {!mobile && (
            <button type="button" className="dlg-close" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
          )}
        </div>
        <div className="ds-quick">
          {quick.map(([name, d]) => (
            <button type="button" key={name} className={draft === d ? "on" : ""} disabled={!allowed(d)} onClick={() => choose(d)}>
              {name}
            </button>
          ))}
        </div>
        <div className="ds-month">
          <button type="button" onClick={() => moveMonth(-1)} aria-label="Previous month"><ChevronLeftIcon size={18} /></button>
          <strong>{fmt(first, { month: "long", year: "numeric" })}</strong>
          <button type="button" onClick={() => moveMonth(1)} aria-label="Next month"><ChevronRightIcon size={18} /></button>
        </div>
        <div className="ds-grid">
          {WEEKDAYS.map((w) => <span key={w} className="ds-wd">{w}</span>)}
          {days.map((d) => (
            <button type="button" key={d} disabled={!allowed(d)} onClick={() => choose(d)}
                    className={`${inMonth(d) ? "" : "out"} ${d === draft ? "on" : ""} ${d === today ? "today" : ""}`}
                    aria-label={longDate(d)} aria-pressed={d === draft}>
              {Number(d.slice(8))}
            </button>
          ))}
        </div>
        <button type="button" className="ts-done" onClick={() => onDone(draft)}>Confirm Date</button>
      </div>
    </div>,
    document.body,
  );
}

/* ---- How this works ----
   DateField: a date box in forms (check-in, check out, extend). Shows a calendar icon and the day
   ("Sun, 6 Dec, 2026") or the grey placeholder; a tap opens the DateSheet calendar. A hidden
   required box makes "no date" show "Pick a date" under the field (fieldErrors.ts).
   ---- end ---- */
export function DateField({ value, onChange, title, label, placeholder = "Pick a date", required, min, max }: {
  value: string; onChange: (date: string) => void; title: string; label: string;
  placeholder?: string; required?: boolean; min?: string; max?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="df-wrap">
      <button type="button" className={`dt-pick ${value ? "" : "empty"}`} onClick={() => setOpen(true)} aria-label={label}>
        <CalendarIcon size={16} />
        <span className="dt-pick-text">{value ? longDate(value) : placeholder}</span>
        <input className="tf-proxy" value={value} onChange={() => undefined} required={required} tabIndex={-1}
               aria-hidden="true" data-error="Pick a date" />
      </button>
      {open && (
        <DateSheet title={title} value={value} min={min} max={max} onClose={() => setOpen(false)}
                   onDone={(d) => { onChange(d); setOpen(false); }} />
      )}
    </span>
  );
}
