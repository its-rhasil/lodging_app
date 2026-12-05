import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { dateTime, money } from "../format";
import type { StaySummary } from "../types";
import { ActionButton, ErrorBox, Loading } from "../ui";
import { PaymentDialog } from "./StayPage";
import { PhoneHeader } from "../PhoneHeader";
import { useIsMobile } from "../useIsMobile";
import { useLoad } from "../useLoad";

/* ---- How this works ----
   Pending balances (DL-P08; redesign 2026-12-05): checked-out guests who still owe.
   - Heading and a one-line description, then two summary cards: Total pending (red, the sum of
     every balance below) and Guests (how many).
   - The table: guest name with phone (teal) below, room, checkout time, the reason given when the
     guest left owing, and the amount owed in red with PENDING. "Take payment" opens the same
     Take payment dialog as the stay page, right here (owner, 2026-12-06); the amount starts at
     what they owe, and the list reloads after. The guest's name opens the stay.
   - Up to 200 stays are loaded (the same list the sidebar's count uses).
   ---- end ---- */
export function PendingPage() {
  const { data, error, reload } = useLoad(() => api.get<StaySummary[]>("/stays/pending-balances", { limit: 200 }));
  const mobile = useIsMobile();
  const [paying, setPaying] = useState<StaySummary | null>(null);

  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  const total = data.reduce((sum, s) => sum + Number(s.balance), 0);
  const dialog = paying && (
    <PaymentDialog stayId={paying.id} owed={Number(paying.balance)} onClose={() => { setPaying(null); reload(); }} />
  );

  /* ---- How this works ----
     Phone layout (mobile design, 2026-12-05): the phone header ("Balances" + user button), one red
     card with the total and how many checked-out guests owe, then one card per guest: the room
     number in a red-tinted box, name and phone, the amount owed with PENDING; below a line, when
     they checked out and the reason; and a full-width Take payment (the payment dialog).
     ---- end ---- */
  if (mobile) {
    return (
      <div className="pending-page pp-mobile">
        <PhoneHeader title="Balances" />
        <div className="pp-total-card">
          <span>
            <strong>Pending balances</strong>
            <small>{data.length} checked-out guest{data.length === 1 ? "" : "s"}</small>
          </span>
          <strong className="pp-total-amount">{money(total)}</strong>
        </div>
        {data.length === 0 && <p className="muted">Nobody owes anything. 🎉</p>}
        {data.map((s) => (
          <div key={s.id} className="pp-card">
            <div className="pp-card-top">
              <span className="pp-room">{s.room_number}</span>
              <span className="pp-who">
                <Link to={`/stays/${s.id}`} className="pp-name"><strong>{s.guest_name}</strong></Link>
                <span className="pp-phone">{s.guest_phone}</span>
              </span>
              <span className="pp-owes"><strong>{money(s.balance)}</strong><span>Pending</span></span>
            </div>
            <div className="pp-card-facts">
              <span><small>Checked out</small><strong>{dateTime(s.actual_checkout_at)}</strong></span>
              <span><small>Reason</small><strong>{s.forced_checkout_reason || "—"}</strong></span>
            </div>
            <ActionButton className="pp-pay pp-pay-wide" onClick={() => setPaying(s)}>Take payment</ActionButton>
          </div>
        ))}
        {dialog}
      </div>
    );
  }

  return (
    <div className="pending-page">
      <div>
        <h1>Pending balances</h1>
        <p className="muted">Checked-out guests who still owe money</p>
      </div>

      <div className="pp-stats">
        <div className="pp-stat pp-total">
          <span>Total pending</span>
          <strong>{money(total)}</strong>
        </div>
        <div className="pp-stat">
          <span>Guests</span>
          <strong>{data.length}</strong>
        </div>
      </div>

      {data.length === 0 ? (
        <p className="muted">Nobody owes anything. 🎉</p>
      ) : (
        <div className="table-wrap pp-table">
          <table>
            <thead>
              <tr>
                <th>Guest</th><th>Room</th><th>Checked out</th><th>Reason</th><th className="num">Owes</th><th />
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id}>
                  <td><Link to={`/stays/${s.id}`} className="pp-name"><strong>{s.guest_name}</strong></Link><div className="pp-phone">{s.guest_phone}</div></td>
                  <td><strong>{s.room_number}</strong></td>
                  <td>{dateTime(s.actual_checkout_at)}</td>
                  <td>{s.forced_checkout_reason}</td>
                  <td className="num pp-owes"><strong>{money(s.balance)}</strong><span>Pending</span></td>
                  <td className="num"><ActionButton className="pp-pay" onClick={() => setPaying(s)}>Take payment</ActionButton></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
    </div>
  );
}
