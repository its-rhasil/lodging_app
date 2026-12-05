import { useEffect, useState } from "react";
import { PhoneHeader } from "../PhoneHeader";
import { useIsMobile } from "../useIsMobile";
import { api } from "../api";
import { DateSheet } from "../DateField";
import { lodgeDayStartIso, shiftDate, timeShort, todayInLodge } from "../format";
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "../icons";
import type { AuditEvent } from "../types";
import { ErrorBox, Loading } from "../ui";

const PAGE = 200; // events per request; a busier day shows "Load more"

// "system" = the posting engine / CLI; "anonymous" = e.g. a failed login.
function who(e: AuditEvent): string {
  return e.actor_name ?? (e.actor_type === "system" ? "System" : e.actor_type === "anonymous" ? "Unknown (not logged in)" : e.actor_type);
}

// "Sat, 5 Dec 2026" for a YYYY-MM-DD day (read as a calendar date, no timezone shift).
function dayName(day: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric",
  }).formatToParts(new Date(`${day}T00:00:00Z`));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}

/* ---- How this works ----
   Audit trail by day (owner, 2026-12-05; replaces the Newer / Older pages).
   - One calendar day at a time, in the lodge's timezone: ‹ [day, tap to pick a date] › and Today,
     like the Cashbook. Never past today. The heading says how many actions that day has.
   - The day is sent to the API as a time range: from that day's midnight to the next day's
     midnight (lodgeDayStartIso), newest first.
   - The Action box (exact name, e.g. stay.checked_in) filters within the day shown.
   - Up to 200 actions load at once; a busier day shows "Load more" for the rest.
   - The table: time, who, the action as a code-style tag, what happened, and the reason.
   ---- end ---- */
export function AuditPage() {
  const today = todayInLodge();
  const [day, setDay] = useState(today);
  const [action, setAction] = useState("");
  const [rows, setRows] = useState<AuditEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [picking, setPicking] = useState(false); // the calendar (DateSheet) behind the day button
  const mobile = useIsMobile();

  const load = async (offset: number) => {
    setBusy(true);
    setError(null);
    try {
      const page = await api.get<AuditEvent[]>("/audit", {
        date_from: lodgeDayStartIso(day), date_to: lodgeDayStartIso(shiftDate(day, 1)),
        action: action || undefined, limit: PAGE, offset,
      });
      setRows((old) => (offset === 0 ? page : [...(old ?? []), ...page]));
      setMore(page.length === PAGE);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setRows(null);
    load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, action]);

  const count = rows ? `${rows.length}${more ? "+" : ""}` : "…";
  const dayPicker = (
    <div className="au-days">
      <button className="au-square" onClick={() => setDay(shiftDate(day, -1))} aria-label="Previous day">
        <ChevronLeftIcon size={16} />
      </button>
      <button className="au-date" onClick={() => setPicking(true)} aria-label="Pick a date">
        {dayName(day)}
      </button>
      {picking && (
        <DateSheet title="Pick a day" value={day} max={today} today={today} onClose={() => setPicking(false)}
                   onDone={(d) => { setDay(d); setPicking(false); }} />
      )}
      <button className="au-square" onClick={() => setDay(shiftDate(day, 1))} aria-label="Next day"
              disabled={day >= today}>
        <ChevronRightIcon size={16} />
      </button>
      <button className="au-today" onClick={() => setDay(today)}>Today</button>
    </div>
  );

  /* ---- How this works ----
     Phone layout (mobile design, 2026-12-05): the phone header ("Audit"), the Action search box, the
     day picker (one day at a time, as on the laptop; it replaces the design's Newer / Older), the
     number of actions that day, then one card per action: the action tag and the time, what
     happened, the reason (if any) and who did it.
     ---- end ---- */
  if (mobile) {
    return (
      <div className="audit-page au-mobile">
        <PhoneHeader title="Audit" />
        <label className="au-search au-search-m">
          <SearchIcon size={16} />
          <input value={action} onChange={(e) => setAction(e.target.value.trim())}
                 placeholder="Action, e.g. stay.checked_in" aria-label="Action (exact)" />
        </label>
        {dayPicker}
        <div className="aum-head"><span>Actions</span><span>{count} action{rows?.length === 1 ? "" : "s"}</span></div>
        <ErrorBox error={error} />
        {!rows ? (error ? null : <Loading />) : rows.length === 0 ? (
          <p className="muted">{action ? `No "${action}" actions on this day.` : "No actions on this day."}</p>
        ) : (
          <div className="aum-list">
            {rows.map((e) => (
              <div key={e.id} className="aum-card">
                <div className="aum-top"><code className="au-action">{e.action}</code><span className="muted">{timeShort(e.created_at)}</span></div>
                <span className="aum-what">{e.summary}</span>
                {e.reason && <span className="aum-reason"><strong>Reason:</strong> {e.reason}</span>}
                <span className="muted aum-by">by {who(e)}</span>
              </div>
            ))}
          </div>
        )}
        {more && <button className="au-page" disabled={busy} onClick={() => load(rows?.length ?? 0)}>Load more</button>}
      </div>
    );
  }

  return (
    <div className="audit-page">
      <div>
        <h1>Audit trail</h1>
        <p className="muted">{dayName(day)} · {count} action{rows?.length === 1 ? "" : "s"}</p>
      </div>
      <div className="au-bar">
        <label className="au-filter">
          Action (exact, e.g. stay.checked_in)
          <span className="au-search">
            <SearchIcon size={16} />
            <input value={action} onChange={(e) => setAction(e.target.value.trim())} />
          </span>
        </label>
        {dayPicker}
      </div>
      <ErrorBox error={error} />
      {!rows ? (error ? null : <Loading />) : rows.length === 0 ? (
        <p className="muted">{action ? `No "${action}" actions on this day.` : "No actions on this day."}</p>
      ) : (
        <div className="table-wrap au-table">
          <table>
            <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>What</th><th>Reason</th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td className="au-when">{timeShort(e.created_at)}</td>
                  <td>{who(e)}</td>
                  <td><code className="au-action">{e.action}</code></td>
                  <td>{e.summary}</td>
                  <td className="au-reason">{e.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more && (
        <div className="row end">
          <button className="au-page" disabled={busy} onClick={() => load(rows?.length ?? 0)}>Load more</button>
        </div>
      )}
    </div>
  );
}
