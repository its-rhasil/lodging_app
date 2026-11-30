import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { dateShort, dateTime, longDate, money, shiftDate, timeShort, todayInLodge } from "../format";
import { useSession } from "../session";
import type { RegisterRow } from "../types";
import { ActionButton, ErrorBox, Loading } from "../ui";

/* ---- How this works ----
   Guest register (owner, 2026-11-28): like a paper register, each guest appears on the day they
   CHECKED IN. Everyone with stay.view sees it; Export CSV needs register.export (manager, admin).
   - One day at a time, like the Cashbook: ◀ / ▶ / the date box / Today, never past today (the
     lodge's timezone). Cancelled check-ins are left out.
   - The search bar (name, phone or room) looks across ALL dates while something is typed (the day
     row is hidden then); clear it to go back to the day. It searches as you type (short pause).
   - 50 rows at a time, latest check-in first; "Load more" fetches the next 50.
   - Columns: bill no. (empty until bill numbering exists), room, guest (name, phone, email,
     address: always four lines, "—" when missing, so every row is the same height), guests,
     plan · agreed rate on one line and the days/blocks charged below, check-in, checkout (or the
     expected checkout in grey), charged, paid, balance. The guest's name opens the stay.
   - The page uses the full width of the screen (App.tsx).
   - Print: the browser's print, in the lodge's paper "Lodger's Register" layout (PrintedRegister
     below, landscape; the screen table, top bar and buttons don't print). Export CSV: the whole MONTH of the day
     shown (e.g. all of November), arrivals in that month; the server records every export.
   ---- end ---- */

const PAGE = 50;
const oneLine = { whiteSpace: "nowrap" } as const;

function monthOf(day: string): { date_from: string; date_to: string } {
  const [y, m] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); // day 0 of next month = last day of this one
  return { date_from: `${day.slice(0, 7)}-01`, date_to: `${day.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}

export function RegisterPage() {
  const { can } = useSession();
  const today = todayInLodge();
  const [date, setDate] = useState(today);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");          // the search actually applied (after a short pause)
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  // A search covers all dates; otherwise the arrivals of the day shown.
  const filters = q ? { mode: "check_in", q } : { mode: "check_in", date_from: date, date_to: date };

  const load = async (offset: number) => {
    setBusy(true);
    setError(null);
    try {
      const page = await api.get<RegisterRow[]>("/guest-register", { ...filters, limit: PAGE, offset });
      setRows((old) => (offset === 0 ? page : [...(old ?? []), ...page]));
      setMore(page.length === PAGE);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, q]);

  const exportCsv = async () => {
    setError(null);
    try {
      await api.download("/guest-register/export", { mode: "check_in", ...monthOf(date), q: q || null },
                         "guest-register.csv");
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="stack register-page">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Guest register</h1>
        <div className="row no-print">
          <button className="secondary" onClick={() => window.print()}>Print</button>
          {can("register.export") && (
            <ActionButton className="secondary" onClick={exportCsv}
                          title={`All arrivals in ${longDate(date).slice(-8)}`}>Export CSV (month)</ActionButton>
          )}
        </div>
      </div>

      <input className="no-print" value={typed} onChange={(e) => setTyped(e.target.value)}
             placeholder="Search name, phone or room (all dates)" maxLength={100} aria-label="Search" />

      {q ? (
        <p className="muted">Searching all dates for “{q}”.</p>
      ) : (
        <div className="row">
          <button className="secondary no-print" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">◀</button>
          <input className="no-print" type="date" value={date} max={today}
                 onChange={(e) => e.target.value && e.target.value <= today && setDate(e.target.value)} />
          <button className="secondary no-print" onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day"
                  disabled={date >= today}>▶</button>
          <button className="secondary no-print" onClick={() => setDate(today)}>Today</button>
          <strong>{longDate(date)}</strong>
        </div>
      )}
      <ErrorBox error={error} />

      {rows && rows.length > 0 && <PrintedRegister rows={rows} title={q ? `Search: ${q}` : longDate(date)} />}

      {!rows ? <Loading /> : rows.length === 0 ? (
        <p className="muted">{q ? "No stays match." : "No check-ins on this day."}</p>
      ) : (
        <div className="table-wrap no-print">
          <table>
            <thead>
              <tr>
                <th>Bill no.</th><th>Room</th><th>Guest</th><th className="num">Guests</th><th>Plan &amp; rate</th>
                <th>Check-in</th><th>Checkout</th><th className="num">Charged</th><th className="num">Paid</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.stay_id}>
                  <td>{r.bill_number ?? "—"}</td>
                  <td>{r.room_number}</td>
                  <td>
                    <div><Link to={`/stays/${r.stay_id}`}>{r.guest_name}</Link></div>
                    <div className="muted">{r.guest_phone}</div>
                    <div className="muted">{r.guest_email ?? "—"}</div>
                    <div className="muted">{r.guest_address ?? "—"}</div>
                  </td>
                  <td className="num">{r.occupancy}</td>
                  <td>
                    <div style={oneLine}>{r.plan_name} · {money(r.rate)}</div>
                    <div className="muted">{r.room_periods} charged</div>
                  </td>
                  <td style={oneLine}>{dateTime(r.check_in_at)}</td>
                  <td style={oneLine}>
                    {r.checkout_at ? dateTime(r.checkout_at) : r.expected_checkout_at
                      ? <span className="muted">expected {dateTime(r.expected_checkout_at)}</span> : "—"}
                  </td>
                  <td className="num">{money(r.charged)}</td>
                  <td className="num">{money(r.paid)}</td>
                  <td className={`num ${Number(r.balance) > 0 ? "owes" : ""}`}>{money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more && (
        <div className="row no-print">
          <button className="secondary" disabled={busy} onClick={() => load(rows?.length ?? 0)}>Load more</button>
        </div>
      )}
    </div>
  );
}

// The paper "Lodger's Register" layout (owner, 2026-11-28, from the lodge's own book). Only printed:
// hidden on screen (print-only), while the screen table is hidden on paper (no-print).
// Left EMPTY on purpose, for the desk to fill in by hand: Bill No., Occupation, ID, Nationality,
// Relationship if there are ladies, Purpose of the visit. No signature or advance-paid column.
// Filled: arrival date/time, room, persons, name / address / mobile / email, departure date/time
// (blank while the guest is still staying), rent (= the agreed rate).
function PrintedRegister({ rows, title }: { rows: RegisterRow[]; title: string }) {
  const lines = (label: string, value: string | null) => (
    <div className="lr-line"><span className="lr-label">{label}</span> {value ?? ""}</div>
  );
  return (
    <div className="print-only">
      <div className="lr-heading">
        <strong>LODGER'S REGISTER</strong>
        <span>{title}</span>
      </div>
      <table className="lodger-register">
        <thead>
          <tr>
            <th rowSpan={2}>Bill No.</th>
            <th colSpan={2}>Arrival</th>
            <th rowSpan={2}>Room No.</th>
            <th rowSpan={2}>No. of Persons</th>
            <th rowSpan={2}>Occupation</th>
            <th rowSpan={2} className="lr-name">Name &amp; Address</th>
            <th rowSpan={2}>Nationality</th>
            <th rowSpan={2}>Relationship if there are ladies</th>
            <th rowSpan={2}>Purpose of the visit</th>
            <th colSpan={2}>Departure</th>
            <th rowSpan={2}>Rent</th>
          </tr>
          <tr><th>Date</th><th>Time</th><th>Date</th><th>Time</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.stay_id}>
              <td />
              <td>{dateShort(r.check_in_at)}</td>
              <td>{timeShort(r.check_in_at)}</td>
              <td>{r.room_number}</td>
              <td>{r.occupancy}</td>
              <td />
              <td className="lr-name">
                {lines("Name:", r.guest_name)}
                {lines("Add:", r.guest_address)}
                {lines("Mob:", r.guest_phone)}
                {lines("Email:", r.guest_email)}
                {lines("ID:", null)}
              </td>
              <td />
              <td />
              <td />
              <td>{dateShort(r.checkout_at)}</td>
              <td>{timeShort(r.checkout_at)}</td>
              <td>{money(r.rate)} / {r.plan_name}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
