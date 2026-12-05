import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon, ClockIcon } from "./icons";
import { SheetHandle } from "./SheetHandle";
import { useIsMobile } from "./useIsMobile";

// Times are "HH:mm" (24-hour, the desk's local clock), or "" when not picked.
type Parts = { hh: string; mm: string; pm: boolean };

const pad = (n: number) => String(n).padStart(2, "0");

function toParts(value: string): Parts {
  if (!value) return { hh: "", mm: "", pm: new Date().getHours() >= 12 };
  const [h, m] = value.split(":").map(Number);
  return { hh: pad(h % 12 || 12), mm: pad(m), pm: h >= 12 };
}

// Typed hour 1-12 and minute 0-59; a blank minute means :00. Anything else: "" (not a time yet).
function fromParts({ hh, mm, pm }: Parts): string {
  const h = Number(hh);
  const m = mm === "" ? 0 : Number(mm);
  if (hh === "" || !Number.isInteger(h) || h < 1 || h > 12 || !Number.isInteger(m) || m < 0 || m > 59) return "";
  return `${pad((h % 12) + (pm ? 12 : 0))}:${pad(m)}`;
}

function nowTime(): string {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// value plus `minutes` (may be negative), wrapping around midnight. Empty value: from now.
function shift(value: string, minutes: number): string {
  const [h, m] = (value || nowTime()).split(":").map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

// "15:05" -> "03:05 PM".
export function timeReadout(value: string): string {
  const p = toParts(value);
  return value ? `${p.hh}:${p.mm} ${p.pm ? "PM" : "AM"}` : "";
}

/* ---- How this works ----
   TimeField: the one time box of the app (owner's designs, 2026-12-06).
   - Laptop: one wide box: hour and minute boxes to type in ("03 : 05"; clicking a box selects it so
     typing replaces it, see typeDigit; ↑/↓ change them; Backspace empties one), an AM | PM switch, then "−15m", "Now" and a clock button
     that opens the Select time panel. Under the box: a help line on the left and the time on the
     right ("03:05 AM").
   - Phone: a box showing the time (or the placeholder); a tap opens the Select time sheet.
   - Select time (TimeSheet below): Set to Now, −30 / −15 / +15 min, then three columns to tap: hour
     01–12, minute in 5s (plus the current minute when it isn't a 5), AM / PM; Done saves it.
   - A hidden required box makes "no time" show "Pick a time" under the field (fieldErrors.ts).
   - Reports "HH:mm" (24-hour) to onChange, or "" while incomplete.
   ---- end ---- */
export function TimeField({ value, onChange, required, label, placeholder = "Pick a time", help }: {
  value: string; onChange: (value: string) => void; required?: boolean; label: string;
  placeholder?: string; help?: string;
}) {
  const mobile = useIsMobile();
  const [parts, setParts] = useState<Parts>(() => toParts(value));
  const [open, setOpen] = useState(false);
  const minuteBox = useRef<HTMLInputElement>(null);
  // Digits typed into a box since it got the focus (see typeDigit).
  const typed = useRef<{ field: "hh" | "mm"; digits: string }>({ field: "hh", digits: "" });

  // A new value from outside (Now, −15m, the panel, a reset): show it in the boxes.
  useEffect(() => {
    if (fromParts(parts) !== value) setParts(toParts(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const update = (next: Parts) => {
    setParts(next);
    onChange(fromParts(next));
  };
  const set = (v: string) => {
    setParts(toParts(v));
    onChange(v);
  };

  const digits = (text: string) => text.replace(/\D/g, "").slice(0, 2);

  // Typing a digit, like a phone's or the browser's own time box (owner, 2026-12-06: a leftover
  // digit used to stay and the cursor jumped on): the first digit after the focus REPLACES the box.
  // Hour: 2-9 is complete at once ("05", then on to the minute); 0 or 1 waits for a second digit
  // (10, 11, 12 / 01-09); a second digit that makes no hour starts over with it.
  // Minute: 6-9 is complete at once ("07"); 0-5 waits for a second digit ("5" then "3" = 53).
  const typeDigit = (field: "hh" | "mm", d: number) => {
    const t = typed.current;
    if (t.field !== field) typed.current = { field, digits: "" };
    const first = typed.current.digits;
    if (field === "hh") {
      if (first === "") {
        if (d >= 2) {
          update({ ...parts, hh: pad(d) });
          minuteBox.current?.focus();
        } else {
          typed.current.digits = String(d);
          update({ ...parts, hh: d === 0 ? "0" : pad(d) });
        }
        return;
      }
      const two = Number(first + d);
      typed.current.digits = "";
      if (two >= 1 && two <= 12) {
        update({ ...parts, hh: pad(two) });
        minuteBox.current?.focus();
      } else {
        typeDigit("hh", d);
      }
      return;
    }
    if (first === "" && d <= 5) {
      typed.current.digits = String(d);
      update({ ...parts, mm: pad(d) });
    } else {
      typed.current.digits = "";
      update({ ...parts, mm: first === "" ? pad(d) : first + d });
    }
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>, field: "hh" | "mm") => {
    if (/^\d$/.test(e.key)) {
      e.preventDefault();
      typeDigit(field, Number(e.key));
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      typed.current = { field, digits: "" };
      update({ ...parts, [field]: "" });
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const step = e.key === "ArrowUp" ? 1 : -1;
      set(shift(value || nowTime(), field === "hh" ? step * 60 : step));
    }
  };
  const focus = (field: "hh" | "mm") => (e: { target: HTMLInputElement }) => {
    typed.current = { field, digits: "" };
    e.target.select();
  };

  const proxy = (
    <input className="tf-proxy" value={value} onChange={() => undefined} required={required} tabIndex={-1}
           aria-hidden="true" data-error="Pick a time" />
  );
  const readout = value ? timeReadout(value) : placeholder;
  const sheet = open && (
    <TimeSheet value={value} onClose={() => setOpen(false)} onDone={(v) => { set(v); setOpen(false); }} />
  );

  if (mobile) {
    return (
      <span className="tf-wrap">
        <button type="button" className={`tf-phone ${value ? "" : "empty"}`} onClick={() => setOpen(true)} aria-label={label}>
          <ClockIcon size={16} />
          <span>{value ? timeReadout(value) : placeholder}</span>
          <ChevronDownIcon size={16} />
          {proxy}
        </button>
        {help && <span className="tf-foot"><span>{help}</span></span>}
        {sheet}
      </span>
    );
  }

  return (
    <span className="tf-wrap">
      <span className="tf-box">
        <input className="tf-num" value={parts.hh} placeholder="hh" inputMode="numeric" aria-label={`${label}: hour`}
               onChange={(e) => update({ ...parts, hh: digits(e.target.value) })}
               onFocus={focus("hh")} onKeyDown={(e) => keys(e, "hh")}
               onBlur={() => parts.hh.length === 1 && parts.hh !== "0" && update({ ...parts, hh: pad(Number(parts.hh)) })} />
        <span className="tf-colon">:</span>
        <input ref={minuteBox} className="tf-num" value={parts.mm} placeholder="mm" inputMode="numeric" aria-label={`${label}: minute`}
               onChange={(e) => update({ ...parts, mm: digits(e.target.value) })}
               onFocus={focus("mm")} onKeyDown={(e) => keys(e, "mm")}
               onBlur={() => parts.mm.length === 1 && update({ ...parts, mm: pad(Number(parts.mm)) })} />
        <span className="tf-ampm" role="radiogroup" aria-label="AM or PM">
          <button type="button" role="radio" aria-checked={!parts.pm} className={!parts.pm ? "on" : ""}
                  onClick={() => update({ ...parts, pm: false })}>AM</button>
          <button type="button" role="radio" aria-checked={parts.pm} className={parts.pm ? "on" : ""}
                  onClick={() => update({ ...parts, pm: true })}>PM</button>
        </span>
        <span className="tf-tools">
          <button type="button" className="tf-tool" onClick={() => set(shift(value, -15))}>-15m</button>
          <button type="button" className="tf-tool tf-now" onClick={() => set(nowTime())}>Now</button>
          <button type="button" className="tf-tool tf-icon" onClick={() => setOpen(true)} aria-label="Select time">
            <ClockIcon size={16} />
          </button>
        </span>
        {proxy}
      </span>
      <span className="tf-foot">
        <span>{help}</span>
        <span className={`tf-read ${value ? "" : "empty"}`}>{readout}</span>
      </span>
      {sheet}
    </span>
  );
}

/* ---- How this works ----
   TimeSheet: the "Select time" panel (owner's phone design, 2026-12-06). A sheet from the bottom on
   a phone (drag the dash down to close), a small card in the middle on a laptop. Changes are a
   draft until Done; tapping outside closes it without saving. Opens on top of any dialog (it is
   drawn at the end of the page, outside the dialog).
   ---- end ---- */
function TimeSheet({ value, onDone, onClose }: { value: string; onDone: (v: string) => void; onClose: () => void }) {
  const mobile = useIsMobile();
  const [draft, setDraft] = useState(() => value || nowTime());
  const p = toParts(draft);
  const lists = useRef<HTMLDivElement>(null);

  const minutes = Array.from({ length: 12 }, (_, i) => i * 5);
  if (!minutes.includes(Number(p.mm))) minutes.push(Number(p.mm));
  minutes.sort((a, b) => a - b);
  const pick = (next: Partial<Parts>) => setDraft(fromParts({ ...p, ...next }));

  // Bring the picked hour and minute into view when the panel opens and after a jump.
  useEffect(() => {
    lists.current?.querySelectorAll<HTMLElement>(".ts-col .on").forEach((el) => {
      const col = el.parentElement!;
      col.scrollTop = el.offsetTop - col.clientHeight / 2 + el.clientHeight / 2;
    });
  }, [draft]);

  return createPortal(
    <div className="modal-backdrop dlg-backdrop ts-backdrop" onClick={onClose}>
      <div className="dlg ts" role="dialog" aria-label="Select time" onClick={(e) => e.stopPropagation()}>
        {mobile && <SheetHandle onClose={onClose} />}
        <div className="ts-head">
          <span>
            <strong>Select Time</strong>
            <span className="ts-read">{timeReadout(draft)}</span>
          </span>
          <button type="button" className="ts-now" onClick={() => setDraft(nowTime())}>Set to Now</button>
        </div>
        <div className="ts-jumps">
          <button type="button" onClick={() => setDraft(shift(draft, -30))}>-30 min</button>
          <button type="button" onClick={() => setDraft(shift(draft, -15))}>-15 min</button>
          <button type="button" onClick={() => setDraft(shift(draft, 15))}>+15 min</button>
        </div>
        <div className="ts-cols" ref={lists}>
          <span className="ts-label">Hour</span>
          <span className="ts-label">Minute</span>
          <span className="ts-label">AM / PM</span>
          <div className="ts-col">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
              <button type="button" key={h} className={Number(p.hh) === h ? "on" : ""} onClick={() => pick({ hh: pad(h) })}>{pad(h)}</button>
            ))}
          </div>
          <div className="ts-col">
            {minutes.map((m) => (
              <button type="button" key={m} className={Number(p.mm) === m ? "on" : ""} onClick={() => pick({ mm: pad(m) })}>{pad(m)}</button>
            ))}
          </div>
          <div className="ts-col ts-ampm">
            <button type="button" className={!p.pm ? "on" : ""} onClick={() => pick({ pm: false })}>AM</button>
            <button type="button" className={p.pm ? "on" : ""} onClick={() => pick({ pm: true })}>PM</button>
          </div>
        </div>
        <button type="button" className="ts-done" onClick={() => onDone(draft)}>Done</button>
      </div>
    </div>,
    document.body,
  );
}
