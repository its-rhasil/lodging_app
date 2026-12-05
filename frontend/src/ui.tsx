import { useEffect, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from "react";
import { errorText } from "./api";
import { DateField } from "./DateField";
import { CloseIcon, MinusIcon, PlusIcon } from "./icons";
import { useOnline } from "./online";
import { TimeField } from "./TimeField";
import { SheetHandle } from "./SheetHandle";
import { useTheme } from "./theme";
import { useIsMobile } from "./useIsMobile";

// An action button: disabled while offline or while its action runs.
export function ActionButton({ disabled, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const online = useOnline();
  return <button {...props} disabled={disabled || !online} title={online ? props.title : "You're offline"} />;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="error">{errorText(error)}</div>;
}

/* ---- How this works ----
   Modal: every pop-up dialog in the app (owner's designs, 2026-12-06).
   - Title in bold (and an optional grey line under it, e.g. "For Sun, 6 Dec 2026"); the content
     below; tapping outside closes it.
   - Phone: a sheet from the bottom, only as tall as its content, with the drag handle on top
     (drag down to close). No ✕ on a phone (owner: the dash is enough).
   - Laptop: a card in the middle of the screen with a round ✕ button. `wide`: a wider card for
     two-column forms (cashbook), with smaller buttons on the right.
   - Colours for dialogs only, per theme (deep teal on light, mint on dark), like the redesigned pages.
   ---- end ---- */
export function Modal({ title, subtitle, wide, onClose, children }: {
  title: string; subtitle?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode;
}) {
  const mobile = useIsMobile();
  return (
    <div className="modal-backdrop dlg-backdrop" onClick={onClose}>
      <div className={`dlg ${wide ? "wide" : ""}`} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        {mobile && <SheetHandle onClose={onClose} />}
        <div className="dlg-head">
          <div className="dlg-titles">
            <h3>{title}</h3>
            {subtitle && <span className="dlg-sub">{subtitle}</span>}
          </div>
          {!mobile && (
            <button type="button" className="dlg-close" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---- How this works ----
   FormModal: a form inside a Modal. The fields scroll in the middle (dlg-body); below a line, Cancel
   and the main button (dlg-foot). The main button is teal, or red for a risky action (danger). It
   runs `onSubmit`, shows its error above the buttons, and closes on success. A missed field shows
   its own red message (fieldErrors.ts), not the browser's bubble.
   ---- end ---- */
export function FormModal({ title, subtitle, wide, submitLabel, onSubmit, onClose, children, danger }: {
  title: string;
  subtitle?: ReactNode;
  wide?: boolean;
  submitLabel: string;
  onSubmit: () => Promise<unknown>;
  onClose: () => void;
  children: ReactNode;
  danger?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={title} subtitle={subtitle} wide={wide} onClose={onClose}>
      <form onSubmit={submit} className="dlg-form">
        <div className="dlg-body">
          {children}
          <ErrorBox error={error} />
        </div>
        <div className="dlg-foot">
          <button type="button" onClick={onClose}>Cancel</button>
          <ActionButton type="submit" className={`dlg-go ${danger ? "danger" : ""}`} disabled={busy}>
            {busy ? "Saving…" : submitLabel}
          </ActionButton>
        </div>
      </form>
    </Modal>
  );
}

// Reason dialog for forced and override actions (plan.md Day 4).
export function ReasonModal({ title, label, submitLabel, onSubmit, onClose, required = true }: {
  title: string;
  label: string;
  submitLabel: string;
  onSubmit: (reason: string) => Promise<unknown>;
  onClose: () => void;
  required?: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <FormModal title={title} submitLabel={submitLabel} danger onClose={onClose} onSubmit={() => onSubmit(reason.trim())}>
      <label>
        {label}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} required={required} rows={3} autoFocus
                  data-error="Enter a reason" />
      </label>
    </FormModal>
  );
}

// The desk's clock now, as the date and time boxes want it: ["2026-12-06", "16:15"].
export function nowParts(): [string, string] {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return [`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}:${pad(d.getMinutes())}`];
}

/* ---- How this works ----
   DateTimePicker: a date box (DateField: the calendar) and the time box (TimeField), for one moment
   such as "Left at" or a new expected checkout. dateTitle names the calendar ("Check-out Date");
   min / max limit the days that can be picked. Reports "YYYY-MM-DDTHH:mm" (the desk's local time) once
   both are picked, else "". format.localInputToIso turns that into the moment the API stores.
   startNow: start on today's date and the current time (e.g. "guest left earlier").
   ---- end ---- */
export function DateTimePicker({ onChange, required, startNow, dateTitle, min, max }: {
  onChange: (value: string) => void; required?: boolean; startNow?: boolean;
  dateTitle: string; min?: string; max?: string;
}) {
  const [date, setDate] = useState(() => (startNow ? nowParts()[0] : ""));
  const [time, setTime] = useState(() => (startNow ? nowParts()[1] : ""));
  useEffect(() => {
    onChange(date && time ? `${date}T${time}` : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, time]);
  return (
    <span className="dt-when">
      <DateField value={date} onChange={setDate} title={dateTitle} label="Date" min={min} max={max}
                 required={required || time !== ""} />
      <TimeField value={time} onChange={setTime} label="Time" required={required || date !== ""} />
    </span>
  );
}

/* ---- How this works ----
   Stepper: − number + in one box (owner's design, 2026-12-06: stay plan Period / Grace). The middle
   number can also be typed. − and + move by `step` and stop at min / max.
   ---- end ---- */
export function Stepper({ value, onChange, min, max, step = 1, label, disabled }: {
  value: string; onChange: (value: string) => void; min: number; max: number; step?: number;
  label: string; disabled?: boolean;
}) {
  const n = Number(value) || 0;
  const set = (next: number) => onChange(String(Math.min(max, Math.max(min, next))));
  return (
    <span className="stepper">
      <button type="button" aria-label={`Less ${label}`} disabled={disabled || n <= min} onClick={() => set(n - step)}>
        <MinusIcon size={18} />
      </button>
      <input type="number" inputMode="numeric" min={min} max={max} value={value} aria-label={label}
             onChange={(e) => onChange(e.target.value)} required disabled={disabled} data-error="Enter a number" />
      <button type="button" aria-label={`More ${label}`} disabled={disabled || n >= max} onClick={() => set(n + step)}>
        <PlusIcon size={18} />
      </button>
    </span>
  );
}

// In-app confirmation (instead of the browser's own pop-up).
export function ConfirmModal({ title, message, confirmLabel, onConfirm, onClose, danger }: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<unknown> | void;
  onClose: () => void;
  danger?: boolean;
}) {
  return (
    <FormModal title={title} submitLabel={confirmLabel} danger={danger} onClose={onClose}
               onSubmit={async () => { await onConfirm(); }}>
      <div>{message}</div>
    </FormModal>
  );
}

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button type="button" className="secondary theme-toggle" onClick={toggle}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
      {theme === "dark" ? "☀ Light" : "☾ Dark"}
    </button>
  );
}

export function Loading() {
  return <div className="muted pad">Loading…</div>;
}
