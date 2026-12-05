import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { DateSheet } from "../DateField";
import { dateShort, dateTime, longDate, money, shiftDate, timeShort, todayInLodge } from "../format";
import {
  CheckIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, PrinterIcon, RefundIcon, SearchIcon,
} from "../icons";
import { PhoneHeader } from "../PhoneHeader";
import { useSession } from "../session";
import { useIsMobile } from "../useIsMobile";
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
  const [picking, setPicking] = useState(false); // the calendar (DateSheet) behind the day button
  const mobile = useIsMobile();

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

  /* ---- How this works ----
     Screen layout (redesign, 2026-12-05); same data, search, paging, print and export as above.
     - Heading with "<day> · N check-ins" (or the search and its result count), Print and
       Export CSV (month) with icons on the right.
     - One row: the search box (wide, with an icon) and the day picker ‹ [day] › Today. While
       searching, the day picker is hidden (a search covers all dates).
     - Guest column: the name (teal, opens the stay), then only the details the guest has (phone,
       email, address); missing ones are left out instead of showing "—".
     - Balance: DUE while staying, PENDING (red) after checkout, ↺ REFUND (teal) if the guest
       overpaid, ✓ SETTLED when nothing is owed.
     ---- end ---- */
  const count = rows ? `${rows.length}${more ? "+" : ""}` : "…";

  /* ---- How this works ----
     Phone layout (mobile design, 2026-12-05); same search, day, paging, print and export.
     - The phone header ("Guests") with round Print and Export CSV (month; register.export) buttons
       next to the user button; the search box; the day picker (hidden while searching).
     - "GUEST REGISTER" with the number of check-ins (or results), then one card per stay: the room
       number in a box (lavender while staying, red when they left owing, grey otherwise), the name
       (opens the stay), phone · guests, the balance with its tag; below a line a 3 x 2 grid: In,
       Checkout (or "Exp." expected), Plan (rate · periods charged), Charged, Paid, Bill no.
     - The printed Lodger's Register is the same as on the laptop.
     ---- end ---- */
  if (mobile) {
    return (
      <div className="register-page rg-page rg-mobile">
        <PhoneHeader title="Guests">
          <button className="m-round no-print" onClick={() => window.print()} aria-label="Print"><PrinterIcon size={18} /></button>
          {can("register.export") && (
            <ActionButton className="m-round no-print" onClick={exportCsv} aria-label="Export CSV (month)"
                          title={`Export CSV: all arrivals in ${longDate(date).slice(-8)}`}>
              <DownloadIcon size={18} />
            </ActionButton>
          )}
        </PhoneHeader>
        <label className="rg-search no-print">
          <SearchIcon size={16} />
          <input value={typed} onChange={(e) => setTyped(e.target.value)}
                 placeholder="Search name, phone or room (all dates)" maxLength={100} aria-label="Search" />
        </label>
        {!q && (
          <div className="rg-days no-print">
            <button className="rg-square" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">
              <ChevronLeftIcon size={16} />
            </button>
            <button className="rg-date" onClick={() => setPicking(true)} aria-label="Pick a date">
              {dayName(date)}
            </button>
            {picking && (
              <DateSheet title="Pick a day" value={date} max={today} today={today} onClose={() => setPicking(false)}
                         onDone={(d) => { setDate(d); setPicking(false); }} />
            )}
            <button className="rg-square" onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day"
                    disabled={date >= today}>
              <ChevronRightIcon size={16} />
            </button>
            <button className="rg-today" onClick={() => setDate(today)}>Today</button>
          </div>
        )}
        <ErrorBox error={error} />
        {rows && rows.length > 0 && <PrintedRegister rows={rows} title={q ? `Search: ${q}` : longDate(date)} />}
        <div className="rgm-head no-print">
          <span>Guest register</span>
          <span>{q ? `${count} result${rows?.length === 1 ? "" : "s"}` : `${count} check-in${rows?.length === 1 ? "" : "s"}`}</span>
        </div>
        {!rows ? <Loading /> : rows.length === 0 ? (
          <p className="muted">{q ? "No stays match." : "No check-ins on this day."}</p>
        ) : rows.map((r) => {
          const tag = balanceTag(r);
          const box = r.status === "active" ? "staying" : tag.key === "pending" ? "pending" : "left";
          return (
            <div key={r.stay_id} className="rgm-card no-print">
              <div className="rgm-top">
                <span className={`rgm-room ${box}`}>{r.room_number}</span>
                <span className="rgm-who">
                  <Link className="rg-guest" to={`/stays/${r.stay_id}`}>{r.guest_name}</Link>
                  <span className="rg-small">{r.guest_phone} · {r.occupancy} guest{r.occupancy === 1 ? "" : "s"}</span>
                </span>
                <span className={`rg-balance ${tag.key}`}>
                  <strong>{money(Math.abs(Number(r.balance)))}</strong>
                  <span>{tag.label}</span>
                </span>
              </div>
              <div className="rgm-grid">
                <span><small>In</small><strong>{dateTime(r.check_in_at)}</strong></span>
                <span><small>Checkout</small><strong>
                  {r.checkout_at ? dateTime(r.checkout_at) : r.expected_checkout_at ? `Exp. ${dateTime(r.expected_checkout_at)}` : "—"}
                </strong></span>
                <span><small>Plan</small><strong>{r.plan_name} {money(r.rate)} · {r.room_periods} charged</strong></span>
                <span><small>Charged</small><strong>{money(r.charged)}</strong></span>
                <span><small>Paid</small><strong>{money(r.paid)}</strong></span>
                <span><small>Bill no.</small><strong>{r.bill_number ?? "—"}</strong></span>
              </div>
            </div>
          );
        })}
        {more && (
          <div className="row no-print">
            <button className="rg-btn" disabled={busy} onClick={() => load(rows?.length ?? 0)}>Load more</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="register-page rg-page">
      <div className="rg-head">
        <div>
          <h1>Guest register</h1>
          <p className="muted">
            {q ? `Search “${q}” · ${count} result${rows?.length === 1 ? "" : "s"}`
               : `${dayName(date)} · ${count} check-in${rows?.length === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="row no-print">
          <button className="rg-btn" onClick={() => window.print()}><PrinterIcon size={16} /> Print</button>
          {can("register.export") && (
            <ActionButton className="rg-btn" onClick={exportCsv} title={`All arrivals in ${longDate(date).slice(-8)}`}>
              <DownloadIcon size={16} /> Export CSV (month)
            </ActionButton>
          )}
        </div>
      </div>

      <div className="rg-bar no-print">
        <label className="rg-search">
          <SearchIcon size={16} />
          <input value={typed} onChange={(e) => setTyped(e.target.value)}
                 placeholder="Search name, phone or room (all dates)" maxLength={100} aria-label="Search" />
        </label>
        {!q && (
          <div className="rg-days">
            <button className="rg-square" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">
              <ChevronLeftIcon size={16} />
            </button>
            <button className="rg-date" onClick={() => setPicking(true)} aria-label="Pick a date">
              {dayName(date)}
            </button>
            {picking && (
              <DateSheet title="Pick a day" value={date} max={today} today={today} onClose={() => setPicking(false)}
                         onDone={(d) => { setDate(d); setPicking(false); }} />
            )}
            <button className="rg-square" onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day"
                    disabled={date >= today}>
              <ChevronRightIcon size={16} />
            </button>
            <button className="rg-today" onClick={() => setDate(today)}>Today</button>
          </div>
        )}
      </div>
      <ErrorBox error={error} />

      {rows && rows.length > 0 && <PrintedRegister rows={rows} title={q ? `Search: ${q}` : longDate(date)} />}

      {!rows ? <Loading /> : rows.length === 0 ? (
        <p className="muted">{q ? "No stays match." : "No check-ins on this day."}</p>
      ) : (
        <div className="table-wrap no-print rg-table">
          <table>
            <thead>
              <tr>
                <th>Bill no.</th><th>Room</th><th>Guest</th><th className="num">Guests</th><th>Plan &amp; rate</th>
                <th>Check-in</th><th>Checkout</th><th className="num">Charged</th><th className="num">Paid</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const tag = balanceTag(r);
                return (
                  <tr key={r.stay_id}>
                    <td className="muted">{r.bill_number ?? "—"}</td>
                    <td><strong>{r.room_number}</strong></td>
                    <td>
                      <Link className="rg-guest" to={`/stays/${r.stay_id}`}>{r.guest_name}</Link>
                      <div className="rg-small">{r.guest_phone}</div>
                      {r.guest_email && <div className="rg-small">{r.guest_email}</div>}
                      {r.guest_address && <div className="rg-small">{r.guest_address}</div>}
                    </td>
                    <td className="num">{r.occupancy}</td>
                    <td>
                      <strong>{r.plan_name} · {money(r.rate)}</strong>
                      <div className="rg-small">{r.room_periods} charged</div>
                    </td>
                    <td>{dateTime(r.check_in_at)}</td>
                    <td>
                      {r.checkout_at ? dateTime(r.checkout_at) : r.expected_checkout_at
                        ? <span className="muted">expected {dateTime(r.expected_checkout_at)}</span> : "—"}
                    </td>
                    <td className="num">{money(r.charged)}</td>
                    <td className="num">{money(r.paid)}</td>
                    <td className={`num rg-balance ${tag.key}`}>
                      <strong>{money(Math.abs(Number(r.balance)))}</strong>
                      <span>{tag.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {more && (
        <div className="row no-print">
          <button className="rg-btn" disabled={busy} onClick={() => load(rows?.length ?? 0)}>Load more</button>
        </div>
      )}
    </div>
  );
}

// "Wed, 2 Dec 2026" for a YYYY-MM-DD day (read as a calendar date, no timezone shift).
function dayName(day: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric",
  }).formatToParts(new Date(`${day}T00:00:00Z`));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}

// The balance states (owner's design, 2026-12-05).
function balanceTag(r: RegisterRow) {
  const b = Number(r.balance);
  if (b > 0) return r.checkout_at ? { key: "pending", label: <>Pending</> } : { key: "due", label: <>Due</> };
  if (b < 0) return { key: "refund", label: <><RefundIcon size={10} /> Refund</> };
  return { key: "settled", label: <><CheckIcon size={10} /> Settled</> };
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
