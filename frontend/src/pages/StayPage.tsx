import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, api } from "../api";
import { TXN_LABELS, dateTime, localInputToIso, money } from "../format";
import {
  CheckIcon, ChevronLeftIcon, ChevronRightIcon, PhoneIcon, PlusIcon, RefreshIcon, RefundIcon,
} from "../icons";
import { useSession } from "../session";
import type { Guest, Offer, PaymentMethod, Room, StayDetail, StayPlan, Transaction } from "../types";
import { ActionButton, DateTimePicker, ErrorBox, FormModal, Loading, Modal, nowParts, ReasonModal } from "../ui";
import { useIsMobile } from "../useIsMobile";
import { useLoad } from "../useLoad";

type Dialog =
  | { kind: "payment" } | { kind: "charge" } | { kind: "refund" } | { kind: "extend" }
  | { kind: "change-room" } | { kind: "convert" } | { kind: "checkout" } | { kind: "correct-price" }
  | { kind: "update-price" }
  | { kind: "cancel" } | { kind: "edit-guest" }
  | { kind: "waive"; txn: Transaction } | { kind: "reverse"; txn: Transaction };

/* ---- How this works ----
   folioTotals: what the guest has paid (payments minus refunds, leaving out any that were
   reversed) and what was charged (= balance + paid, so the three figures always agree).
   A reversal of a payment takes it back out of "paid"; a reversal of a refund puts it back.
   ---- end ---- */
function folioTotals(txns: Transaction[]) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  let paid = 0;
  let balance = 0;
  for (const t of txns) {
    const amount = Number(t.amount);
    balance += t.direction === "debit" ? amount : -amount;
    if (t.txn_type === "payment") paid += amount;
    if (t.txn_type === "refund") paid -= amount;
    if (t.txn_type === "reversal" && t.related_txn_id !== null) {
      const original = byId.get(t.related_txn_id)?.txn_type;
      if (original === "payment") paid -= amount;
      if (original === "refund") paid += amount;
    }
  }
  return { paid, charged: balance + paid };
}

/* ---- How this works ----
   balanceState: the four balance states from the owner's design (2026-12-05):
   guest owes during the stay = DUE; checked out and still owes = PENDING (red); the guest overpaid
   = REFUND (the lodge owes); nothing owed = SETTLED.
   ---- end ---- */
function balanceState(balance: number, active: boolean) {
  if (balance > 0 && active) return { key: "due", title: "Guest owes", tag: <>Due</> };
  if (balance > 0) return { key: "pending", title: "Guest owes", tag: <>Pending</> };
  if (balance < 0) return { key: "refund", title: "Lodge owes", tag: <><RefundIcon size={11} /> Refund</> };
  return { key: "settled", title: "Settled", tag: <><CheckIcon size={11} /> Settled</> };
}

export function StayPage() {
  const { stayId } = useParams();
  const navigate = useNavigate();
  const { can } = useSession();
  const { data: stay, error, reload } = useLoad(() => api.get<StayDetail>(`/stays/${stayId}`), [stayId]);
  const { data: plans } = useLoad(() => api.get<StayPlan[]>("/stay-plans"));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const mobile = useIsMobile();

  if (!stay) return error ? <ErrorBox error={error} /> : <Loading />;

  const folio = stay.folio;
  const balance = Number(folio.balance);
  const active = stay.status === "active";
  const open = folio.status === "open";
  const isDaily = plans?.find((p) => p.id === stay.stay_plan_id)?.is_daily ?? true;
  // While staying: any payment. After checkout: only towards what is still owed (DL-R22).
  const canPay = can("payment.record") && open && (active || balance > 0);
  const close = () => { setDialog(null); reload(); };

  const { charged, paid } = folioTotals(folio.transactions);
  const when = (t: Transaction) => t.period_start_at ?? t.created_at;
  const lines = [...folio.transactions].sort((a, b) => when(b).localeCompare(when(a)) || b.id - a.id);
  const state = balanceState(balance, active);
  const perPeriod = stay.period_hours === 24 ? "day" : `${stay.period_hours}h`;
  const actions: [string, ReactNode, () => void][] = [];
  if (active && can("folio.post_charge")) actions.push(["Add charge", <PlusIcon size={16} />, () => setDialog({ kind: "charge" })]);
  if (active && balance < 0 && can("payment.refund")) actions.push(["Refund", <RefundIcon size={16} />, () => setDialog({ kind: "refund" })]);
  if (active && can("stay.change_room")) actions.push(["Change room", <ChevronRightIcon size={16} />, () => setDialog({ kind: "change-room" })]);
  if (active && !isDaily && can("stay.convert_to_daily")) actions.push(["Convert to full day", <ChevronRightIcon size={16} />, () => setDialog({ kind: "convert" })]);
  if (active && can("stay.extend")) actions.push(["Extend", <RefreshIcon size={16} />, () => setDialog({ kind: "extend" })]);

  // Who may waive / reverse which bill line (the same rules on laptop and phone).
  const canWaive = (t: Transaction) =>
    open && !t.is_reversed && t.waivable_amount !== null && Number(t.waivable_amount) > 0 && can("folio.waive");
  const canReverse = (t: Transaction) => open && !t.is_reversed && t.txn_type !== "reversal" && can("folio.reverse");

  const dialogs = (
    <>
      {dialog?.kind === "payment" && <PaymentDialog stayId={stay.id} owed={balance} onClose={close} />}
      {dialog?.kind === "charge" && <ChargeDialog stayId={stay.id} onClose={close} />}
      {dialog?.kind === "refund" && <RefundDialog stayId={stay.id} credit={-balance} onClose={close} />}
      {dialog?.kind === "extend" && <ExtendDialog stayId={stay.id} onClose={close} />}
      {dialog?.kind === "change-room" && <ChangeRoomDialog stay={stay} onClose={close} />}
      {dialog?.kind === "convert" && <ConvertDialog stay={stay} onClose={close} />}
      {dialog?.kind === "correct-price" && <CorrectPriceDialog stay={stay} onClose={close} />}
      {dialog?.kind === "update-price" && <UpdatePriceDialog stay={stay} onClose={close} />}
      {dialog?.kind === "edit-guest" && <EditGuestDialog guest={stay.guest} onClose={close} />}
      {dialog?.kind === "cancel" && (
        <ReasonModal title="Cancel this check-in?" submitLabel="Cancel check-in" onClose={close}
                     label="All charges are reversed and the room becomes available. Why is it being cancelled?"
                     onSubmit={async (reason) => {
                       await api.post(`/stays/${stay.id}/cancel`, { reason });
                       navigate("/");
                     }} />
      )}
      {dialog?.kind === "waive" && <WaiveDialog stayId={stay.id} txn={dialog.txn} onClose={close} />}
      {dialog?.kind === "reverse" && (
        <ReasonModal title={`Reverse ${TXN_LABELS[dialog.txn.txn_type].toLowerCase()} ${money(dialog.txn.amount)}`}
                     label="Why is this being reversed?" submitLabel="Reverse" onClose={close}
                     onSubmit={(reason) => api.post(`/stays/${stay.id}/folio/transactions/${dialog.txn.id}/reverse`, { reason })} />
      )}
      {dialog?.kind === "checkout" && <CheckoutDialog stay={stay} balance={balance} onClose={close} />}
    </>
  );

  if (mobile) {
    return (
      <StayPhone stay={stay} state={state} perPeriod={perPeriod} lines={lines} when={when} actions={actions}
                 canPay={canPay} active={active} canWaive={canWaive} canReverse={canReverse}
                 setDialog={setDialog} dialogs={dialogs} />
    );
  }

  /* ---- How this works ----
     Stay (folio) page (redesign, 2026-12-05). Two columns on a laptop:
     - Left: "‹ Rooms" back link; the room number (tinted box) + guest name + Edit guest; a line with
       the phone, plan · guests, check-in time and Expected checkout (or Checked out). Then the price
       card (price per day/period, listed price, discount, grace; Update price / Correct price), and
       the Folio table, latest first, with Waive / Reverse on each line where allowed.
     - Right: the balance card (Guest owes / Lodge owes / Settled / Pending, with DUE, REFUND,
       SETTLED or PENDING; Charged, Paid and Balance; Take payment and Check out), the card of other
       actions (Add charge, Refund, Change room, Convert, Extend: each only when allowed), and
       Cancel check-in.
     - Charged and Paid are added up on this page from the bill lines (folioTotals below); Charged -
       Paid always equals the balance from the server.
     - Below 1000px wide the right column moves under the left one.
     ---- end ---- */
  return (
    <div className="stay-page">
      <div className="stay-main">
        <Link to="/" className="back-link"><ChevronLeftIcon size={16} /> Rooms</Link>
        <div className="stay-title">
          <span className="stay-room">{stay.room_number}</span>
          <h1>{stay.guest.full_name}</h1>
          {can("guest.update") && (
            <ActionButton className="link" onClick={() => setDialog({ kind: "edit-guest" })}>Edit guest</ActionButton>
          )}
        </div>
        <div className="stay-facts">
          <span className="stay-phone"><PhoneIcon size={14} /> {stay.guest.phone}</span>
          <span>{stay.stay_plan_name} · {stay.occupancy} guest{stay.occupancy === 1 ? "" : "s"}</span>
          <span>In {dateTime(stay.actual_check_in_at)}</span>
          {stay.actual_checkout_at ? (
            <span><strong>Checked out</strong> {dateTime(stay.actual_checkout_at)}</span>
          ) : active && (
            <span><strong>Expected checkout</strong> {stay.expected_checkout_at ? dateTime(stay.expected_checkout_at) : "not set"}</span>
          )}
        </div>

        <div className="price-card">
          <div className="price-text">
            <span className="price-big">{money(stay.agreed_price)}</span>
            <span className="muted"> / {perPeriod}</span>
            <span className="muted price-notes">
              {Number(stay.discount_percent) > 0 && `Listed ${money(stay.listed_price)} · ${stay.discount_percent}% off · `}
              grace {stay.grace_minutes} min
            </span>
          </div>
          <div className="row">
            {active && can("stay.override_rate") && (
              <ActionButton className="soft-btn" onClick={() => setDialog({ kind: "update-price" })}>Update price</ActionButton>
            )}
            {active && can("folio.reverse") && (
              <ActionButton className="soft-btn" onClick={() => setDialog({ kind: "correct-price" })}>Correct price</ActionButton>
            )}
          </div>
        </div>

        <div className="folio-head">
          <h2>Folio</h2>
          <span className="muted">Latest first · {lines.length} entr{lines.length === 1 ? "y" : "ies"}</span>
        </div>
        <div className="table-wrap folio-table">
          <table>
            <thead>
              <tr><th>When</th><th>Type</th><th>Details</th><th className="num">Amount</th><th /></tr>
            </thead>
            <tbody>
              {lines.map((t) => (
                <tr key={t.id} className={t.is_reversed ? "reversed" : ""}>
                  <td className="muted-cell">{dateTime(when(t))}</td>
                  <td>{TXN_LABELS[t.txn_type]}</td>
                  <td>
                    {t.description}
                    {t.payment_method && ` · ${t.payment_method.replace("_", " ")}`}
                    {t.reference && <span className="muted"> · {t.reference}</span>}
                    {t.related_txn_id && <span className="muted"> · for #{t.related_txn_id}</span>}
                    {t.reason && <div className="muted">{t.reason}</div>}
                  </td>
                  <td className="num amount">{t.direction === "credit" ? "−" : ""}{money(t.amount)}</td>
                  <td className="num row-actions">
                    {canWaive(t) && (
                      <ActionButton className="link" onClick={() => setDialog({ kind: "waive", txn: t })}>Waive</ActionButton>
                    )}
                    {canReverse(t) && (
                      <ActionButton className="link" onClick={() => setDialog({ kind: "reverse", txn: t })}>Reverse</ActionButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <aside className="stay-side">
        <div className="side-card balance-card">
          <div className="balance-top">
            <div>
              <strong>{state.title}</strong>
              <span className="muted">Folio {folio.status}{!active && ` · ${stay.status.replace("_", " ")}`}</span>
            </div>
            <div className={`balance-big ${state.key}`}>
              <strong>{money(Math.abs(balance))}</strong>
              <span>{state.tag}</span>
            </div>
          </div>
          <div className="balance-figures">
            <div><span>Charged</span><strong>{money(charged)}</strong></div>
            <div><span>Paid</span><strong>{money(paid)}</strong></div>
            <div><span>Balance</span><strong>{money(balance)}</strong></div>
          </div>
          {canPay && <ActionButton className="primary wide-btn" onClick={() => setDialog({ kind: "payment" })}>Take payment</ActionButton>}
          {active && can("stay.check_out") && (
            <ActionButton className="secondary wide-btn" onClick={() => setDialog({ kind: "checkout" })}>Check out</ActionButton>
          )}
        </div>

        {actions.length > 0 && (
          <div className="side-card action-list">
            {actions.map(([label, icon, run]) => (
              <ActionButton key={label} onClick={run}>{icon} {label}</ActionButton>
            ))}
          </div>
        )}

        {active && can("stay.check_in") && (
          <ActionButton className="cancel-link" onClick={() => setDialog({ kind: "cancel" })}>Cancel check-in</ActionButton>
        )}
      </aside>

      {dialogs}
    </div>
  );
}

// ---- How this works ----
// Check out opens this dialog instead of checking out at once (owner, 2026-11-23).
// - Default: the checkout time is now (the moment the button in the dialog is pressed).
// - "The guest left earlier": a date + time (the new date/time boxes, starting at now), sent as checkout_at. The API saves it as the
//   checkout time and stops room charges there. Further back than the lodge's backdate window
//   (Setup → Settings) a reason box appears; the API also requires a manager for that.
// - Leaving with money owed: the API answers reason_required (for the balance). If this user
//   may check out with a balance, the dialog adds "Why is the guest leaving without paying?"
//   and sends the same time again with force_reason. Without that permission the API's own
//   message is shown ("Take the payment, or ask a manager...").
// - charges_after_checkout: a room charge for time after the guest left is already on the
//   bill. The API's message names it; a manager reverses it on this page, then try again.
// - The balance shown is the bill as it stands now; with an earlier time it can only stay the
//   same (later charges block the checkout instead of being dropped silently).
// ---- end ----
function CheckoutDialog({ stay, balance, onClose }: { stay: StayDetail; balance: number; onClose: () => void }) {
  const { can, settings } = useSession();
  const [earlier, setEarlier] = useState(false);
  const [leftLocal, setLeftLocal] = useState("");
  const [backdateReason, setBackdateReason] = useState("");
  const [askBackdateReason, setAskBackdateReason] = useState(false); // the API asked for it
  const [owing, setOwing] = useState<string | null>(null);           // balance owed, once the API says so
  const [forceReason, setForceReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const backdateWindow = settings?.max_backdate_minutes ?? 120;
  const minutesBack = earlier && leftLocal ? (Date.now() - new Date(leftLocal).getTime()) / 60000 : 0;
  const showBackdateReason = earlier && (minutesBack > backdateWindow || askBackdateReason);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/stays/${stay.id}/checkout`, {
        checkout_at: earlier && leftLocal ? localInputToIso(leftLocal) : null,
        backdate_reason: showBackdateReason ? backdateReason.trim() || null : null,
        force_reason: owing !== null ? forceReason.trim() || null : null,
      });
      onClose();
    } catch (err) {
      const field = err instanceof ApiError ? (err.details as { field?: string } | null)?.field : undefined;
      const owed = err instanceof ApiError ? (err.details as { balance?: string } | null)?.balance : undefined;
      if (err instanceof ApiError && err.code === "reason_required" && field === "backdate_reason") {
        setAskBackdateReason(true);
        setError(err);
      } else if (err instanceof ApiError && err.code === "reason_required" && owed && can("folio.close_with_balance")) {
        setOwing(owed);
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Check out" onClose={onClose}>
      <form onSubmit={submit} className="dlg-form">
        <div className="dlg-body">
          <div className="co-who">
            <strong>Room {stay.room_number} · {stay.guest.full_name}</strong>
            <span className={balance > 0 ? "co-owes" : ""}>
              {balance > 0 ? `Guest owes ${money(balance)}` : balance < 0 ? `Guest is owed ${money(-balance)}` : "Bill settled"}
            </span>
          </div>

          <label className="check">
            <input type="checkbox" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} />
            The guest left earlier
          </label>
          {earlier ? (
            <label>Left at<DateTimePicker onChange={setLeftLocal} required startNow dateTitle="Check-out Date" max={nowParts()[0]} /></label>
          ) : (
            <p>Checkout time: now</p>
          )}
          {showBackdateReason && (
            <label>Reason (needed beyond {backdateWindow} min)
              <input value={backdateReason} onChange={(e) => setBackdateReason(e.target.value)} required
                     data-error="Enter why the checkout is backdated" />
            </label>
          )}

          {owing !== null && (
            <label>
              The guest owes {money(owing)}. The stay moves to Pending balances. Why is the guest leaving without paying?
              <textarea value={forceReason} onChange={(e) => setForceReason(e.target.value)} required rows={3} autoFocus
                        data-error="Enter why the guest is leaving without paying" />
            </label>
          )}

          <ErrorBox error={error} />
        </div>
        <div className="dlg-foot">
          <button type="button" onClick={onClose}>Cancel</button>
          <ActionButton type="submit" className="dlg-go danger" disabled={busy}>
            {busy ? "Saving…" : owing !== null ? "Check out with balance" : "Check out"}
          </ActionButton>
        </div>
      </form>
    </Modal>
  );
}

// The lodge's own active payment methods (owner, 2026-11-28), e.g. "GPay → SBI current".
// Starts on the first one; the list is set up under Setup → Accounts & payment methods.
function MethodSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = useLoad(() => api.get<PaymentMethod[]>("/payment-methods"));
  const active = (data ?? []).filter((m) => m.is_active);
  useEffect(() => {
    if (!value && active.length > 0) onChange(String(active[0].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, data]);
  return (
    <label>Method
      <select value={value} onChange={(e) => onChange(e.target.value)} required data-error="Choose a payment method">
        {!data && <option value="">Loading…</option>}
        {active.map((m) => <option key={m.id} value={m.id}>{m.name} → {m.account_name}</option>)}
      </select>
      {data && active.length === 0 && <span className="muted">No payment methods yet: ask a manager to add one.</span>}
    </label>
  );
}

export function PaymentDialog({ stayId, owed, onClose }: { stayId: number; owed: number; onClose: () => void }) {
  const [amount, setAmount] = useState(owed > 0 ? owed.toFixed(2) : "");
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  // One key per submission: a double tap or a retry after a network error records the payment once.
  const [key] = useState(() => crypto.randomUUID());
  return (
    <FormModal title="Take payment" submitLabel="Record payment" onClose={onClose}
               onSubmit={() => api.post(`/stays/${stayId}/folio/payments`,
                 { amount, payment_method_id: Number(method), reference: reference || null, idempotency_key: key })}>
      <label>Amount<input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus /></label>
      <MethodSelect value={method} onChange={setMethod} />
      <label>Reference (optional, e.g. UPI id)<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>
    </FormModal>
  );
}

// Correct the guest's details (owner, 2026-11-26): PATCH /guests/{id}. The form starts with the
// current details; the server only saves (and audits) what actually changed, normalises the phone
// like at check-in, and refuses an empty name or phone. An empty email or address removes it.
// The guest is shared by all of this person's stays, so this is for typos, not for a wrong guest.
function EditGuestDialog({ guest, onClose }: { guest: Guest; onClose: () => void }) {
  const [name, setName] = useState(guest.full_name);
  const [phone, setPhone] = useState(guest.phone);
  const [email, setEmail] = useState(guest.email ?? "");
  const [address, setAddress] = useState(guest.address ?? "");
  return (
    <FormModal title="Edit guest" submitLabel="Save" onClose={onClose}
               onSubmit={() => api.patch(`/guests/${guest.id}`, {
                 full_name: name, phone, email: email.trim() || null, address: address.trim() || null,
               })}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus data-error="Enter the guest's name" /></label>
      <label>Phone<input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={25} required inputMode="tel" data-error="Enter the guest's phone number" /></label>
      <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Address<textarea value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} rows={2} /></label>
      <p className="muted">This changes the guest on all their stays. If the wrong person was checked in, don't edit them here.</p>
    </FormModal>
  );
}

function ChargeDialog({ stayId, onClose }: { stayId: number; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  return (
    <FormModal title="Add charge" submitLabel="Add charge" onClose={onClose}
               onSubmit={() => api.post(`/stays/${stayId}/folio/charges`, { amount, description })}>
      <label>What for<input value={description} onChange={(e) => setDescription(e.target.value)} required autoFocus placeholder="e.g. Dinner, laundry" data-error="Enter what the charge is for" /></label>
      <label>Amount<input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
    </FormModal>
  );
}

function RefundDialog({ stayId, credit, onClose }: { stayId: number; credit: number; onClose: () => void }) {
  const [amount, setAmount] = useState(credit.toFixed(2));
  const [method, setMethod] = useState("");
  const [reason, setReason] = useState("");
  return (
    <FormModal title="Refund" submitLabel="Record refund" danger onClose={onClose}
               onSubmit={() => api.post(`/stays/${stayId}/folio/refunds`, { amount, payment_method_id: Number(method), reason })}>
      <label>Amount (up to {money(credit)})<input type="number" min="0.01" step="0.01" max={credit} value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
      <MethodSelect value={method} onChange={setMethod} />
      <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} required /></label>
    </FormModal>
  );
}

function WaiveDialog({ stayId, txn, onClose }: { stayId: number; txn: Transaction; onClose: () => void }) {
  const [amount, setAmount] = useState(txn.waivable_amount ?? "");
  const [reason, setReason] = useState("");
  return (
    <FormModal title={`Waive part of ${txn.description ?? "charge"}`} submitLabel="Waive" danger onClose={onClose}
               onSubmit={() => api.post(`/stays/${stayId}/folio/transactions/${txn.id}/waive`, { amount, reason })}>
      <label>Amount (up to {money(txn.waivable_amount)})<input type="number" min="0.01" step="0.01" max={txn.waivable_amount ?? undefined} value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
      <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="e.g. late bus, regular guest" /></label>
    </FormModal>
  );
}

function ExtendDialog({ stayId, onClose }: { stayId: number; onClose: () => void }) {
  const [when, setWhen] = useState("");
  return (
    <FormModal title="Extend stay" submitLabel="Save" onClose={onClose}
               onSubmit={() => api.patch(`/stays/${stayId}/extend`, { expected_checkout_at: localInputToIso(when) })}>
      <label>Expected checkout<DateTimePicker onChange={setWhen} required dateTitle="Expected Checkout" min={nowParts()[0]} /></label>
      <span className="muted">Charges keep posting while the guest stays; this is only a note for the desk.</span>
    </FormModal>
  );
}

function ChangeRoomDialog({ stay, onClose }: { stay: StayDetail; onClose: () => void }) {
  const { can } = useSession();
  const { data: rooms } = useLoad(() => api.get<Room[]>("/rooms"));
  const free = (rooms ?? []).filter((r) => r.status === "available" && r.is_active && r.id !== stay.room_id);
  const [roomId, setRoomId] = useState("");
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  return (
    <FormModal title="Change room" submitLabel="Move guest" onClose={onClose}
               onSubmit={() => api.post(`/stays/${stay.id}/change-room`, {
                 new_room_id: Number(roomId), agreed_price: price || null, reason: reason || null })}>
      <label>New room
        <select value={roomId} onChange={(e) => setRoomId(e.target.value)} required data-error="Choose the new room">
          <option value="">Choose…</option>
          {free.map((r) => <option key={r.id} value={r.id}>{r.room_number} · {r.room_type_name}</option>)}
        </select>
      </label>
      <label>Price (optional; blank = the new room's listed price)
        <input type="number" min="0.01" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} disabled={!can("stay.override_rate")} />
      </label>
      <label>Why (optional)<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. AC broken" /></label>
      <span className="muted">Anything already due is charged at the current price first.</span>
    </FormModal>
  );
}

// Warns when a typed price is far below the listed one: usually a typo (e.g. 8 for 800).
function LowPriceWarning({ price, listed }: { price: string; listed: number }) {
  if (!price || !listed) return null;
  const off = ((listed - Number(price)) / listed) * 100;
  if (off <= 50) return null;
  return <div className="error">{money(price)} is {off.toFixed(0)}% below the listed {money(listed)}. Check the amount.</div>;
}

function ConvertDialog({ stay, onClose }: { stay: StayDetail; onClose: () => void }) {
  const { can } = useSession();
  const [price, setPrice] = useState("");
  const { data: offers } = useLoad(
    () => api.get<Offer[]>(`/rooms/${stay.room_id}/offers`, { occupancy: stay.occupancy }), [stay.room_id]);
  const listed = Number(offers?.find((o) => o.is_daily)?.listed_price ?? 0);
  return (
    <FormModal title="Convert to full day" submitLabel="Convert" onClose={onClose}
               onSubmit={() => api.post(`/stays/${stay.id}/convert-to-daily`, { agreed_price: price || null })}>
      <p className="muted">The short-stay charges are reversed and the full-day charge is posted from the original check-in time.</p>
      <label>Price per day (blank = listed {listed ? money(listed) : ""})
        <input type="number" min="0.01" step="0.01" max={listed || undefined} value={price}
               onChange={(e) => setPrice(e.target.value)} disabled={!can("stay.override_rate")} />
      </label>
      <LowPriceWarning price={price} listed={listed} />
    </FormModal>
  );
}

// Fix a wrongly entered price (manager). Charges already posted at the wrong price are re-posted.
function CorrectPriceDialog({ stay, onClose }: { stay: StayDetail; onClose: () => void }) {
  const [price, setPrice] = useState(stay.listed_price);
  const [reason, setReason] = useState("");
  const listed = Number(stay.listed_price);
  return (
    <FormModal title="Correct the price" submitLabel="Correct price" danger onClose={onClose}
               onSubmit={() => api.post(`/stays/${stay.id}/correct-price`, { agreed_price: price, reason })}>
      <p className="muted">
        Now {money(stay.agreed_price)} per {stay.period_hours === 24 ? "day" : "period"} (listed {money(listed)}).
        Room charges already posted at {money(stay.agreed_price)} are reversed and posted again at the new price.
        Use this only when the price was entered wrong; for a new deal from now on, use Update price.
      </p>
      <label>Correct price<input type="number" min="0.01" step="0.01" max={listed} value={price}
                                 onChange={(e) => setPrice(e.target.value)} required autoFocus /></label>
      <LowPriceWarning price={price} listed={listed} />
      <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="e.g. typed 8 instead of 800" /></label>
    </FormModal>
  );
}

/* ---- How this works ----
   Update price (owner, 2026-12-01): a new price agreed partway through the stay, e.g. the guest
   stays longer at a lower rate, or a second guest joins. POST /stays/{id}/update-price.
   - Nothing already on the bill changes. The period that has already started (today, for a full
     day stay) is charged at the old price; the new price starts with the next one.
   - Correct price (managers) is different: it is for a price entered WRONG, and re-charges
     everything already posted at the new price. Both dialogs say which one to use.
   - Same price rules as at check-in: not above the listed price; a reason is required and shows
     in the Audit log.
   ---- end ---- */
function UpdatePriceDialog({ stay, onClose }: { stay: StayDetail; onClose: () => void }) {
  const [price, setPrice] = useState("");
  const [reason, setReason] = useState("");
  const listed = Number(stay.listed_price);
  const per = stay.period_hours === 24 ? "day" : "period";
  return (
    <FormModal title="Update the price" submitLabel="Update price" onClose={onClose}
               onSubmit={() => api.post(`/stays/${stay.id}/update-price`, { agreed_price: price, reason })}>
      <p className="muted">
        Now {money(stay.agreed_price)} per {per} (listed {money(listed)}). The new price starts with the
        next {per}. Charges already on the bill stay as they are.
        If the price was entered wrong, ask a manager to use Correct price instead.
      </p>
      <label>New price per {per}<input type="number" min="0.01" step="0.01" max={listed} value={price}
                                       onChange={(e) => setPrice(e.target.value)} required autoFocus /></label>
      <LowPriceWarning price={price} listed={listed} />
      <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="e.g. staying a week, second guest joined" /></label>
    </FormModal>
  );
}

/* ---- How this works ----
   StayPhone: the stay page on a phone (mobile design, 2026-12-05). Same data, rules and dialogs as
   the laptop page; only the layout differs.
   - Top: "‹ Rooms" and Edit guest; the room number + guest name; the phone; plan · guests · check-in
     time; Expected checkout (or Checked out).
   - The balance card (Guest owes / Lodge owes / Settled / Pending with DUE, REFUND, SETTLED,
     PENDING), then the price card (price per day/period, grace, listed price and discount; Update
     price / Correct price side by side).
   - The other actions as a row of buttons (Add charge, Change room, Extend; Refund and Convert when
     they apply), then the folio as a list, latest first. A line's "•••" opens a small menu from the
     bottom with Waive / Reverse (only those allowed); lines with neither have no "•••".
   - Take payment and Check out stay fixed at the bottom of the screen (the tab bar is hidden on this
     page), with Cancel check-in below them.
   ---- end ---- */
function StayPhone({ stay, state, perPeriod, lines, when, actions, canPay, active, canWaive, canReverse, setDialog, dialogs }: {
  stay: StayDetail;
  state: ReturnType<typeof balanceState>;
  perPeriod: string;
  lines: Transaction[];
  when: (t: Transaction) => string;
  actions: [string, ReactNode, () => void][];
  canPay: boolean;
  active: boolean;
  canWaive: (t: Transaction) => boolean;
  canReverse: (t: Transaction) => boolean;
  setDialog: (d: Dialog) => void;
  dialogs: ReactNode;
}) {
  const { can } = useSession();
  const [menu, setMenu] = useState<Transaction | null>(null);
  const balance = Number(stay.folio.balance);
  const showBar = canPay || (active && can("stay.check_out")) || (active && can("stay.check_in"));

  return (
    <div className={`stay-page stay-mobile ${showBar ? "has-bar" : ""}`}>
      <div className="sp-top">
        <Link to="/" className="back-link"><ChevronLeftIcon size={16} /> Rooms</Link>
        {can("guest.update") && (
          <ActionButton className="link" onClick={() => setDialog({ kind: "edit-guest" })}>Edit guest</ActionButton>
        )}
      </div>
      <div className="stay-title">
        <span className="stay-room">{stay.room_number}</span>
        <h1>{stay.guest.full_name}</h1>
      </div>
      <span className="stay-phone-no"><PhoneIcon size={14} /> {stay.guest.phone}</span>
      <div className="sp-facts">
        <span>{stay.stay_plan_name} · {stay.occupancy} guest{stay.occupancy === 1 ? "" : "s"} · In {dateTime(stay.actual_check_in_at)}</span>
        {stay.actual_checkout_at ? (
          <span><strong>Checked out</strong> {dateTime(stay.actual_checkout_at)}</span>
        ) : active && (
          <span><strong>Expected checkout</strong> {stay.expected_checkout_at ? dateTime(stay.expected_checkout_at) : "not set"}</span>
        )}
      </div>

      <div className="side-card sp-balance">
        <div>
          <strong>{state.title}</strong>
          <span className="muted">Folio {stay.folio.status}{!active && ` · ${stay.status.replace("_", " ")}`}</span>
        </div>
        <div className={`balance-big ${state.key}`}>
          <strong>{money(Math.abs(balance))}</strong>
          <span>{state.tag}</span>
        </div>
      </div>

      <div className="side-card sp-price">
        <div className="sp-price-top">
          <span><span className="price-big">{money(stay.agreed_price)}</span><span className="muted"> / {perPeriod}</span></span>
          <span className="muted">grace {stay.grace_minutes} min</span>
        </div>
        {Number(stay.discount_percent) > 0 && (
          <span className="muted sp-small">Listed {money(stay.listed_price)} · {stay.discount_percent}% off</span>
        )}
        {active && (can("stay.override_rate") || can("folio.reverse")) && (
          <div className="sp-two">
            {can("stay.override_rate") && (
              <ActionButton className="soft-btn" onClick={() => setDialog({ kind: "update-price" })}>Update price</ActionButton>
            )}
            {can("folio.reverse") && (
              <ActionButton className="soft-btn" onClick={() => setDialog({ kind: "correct-price" })}>Correct price</ActionButton>
            )}
          </div>
        )}
      </div>

      {actions.length > 0 && (
        <div className="sp-actions">
          {actions.map(([label, , run]) => <ActionButton key={label} onClick={run}>{label}</ActionButton>)}
        </div>
      )}

      <div className="sp-folio-head"><span>Folio</span><span>Latest first</span></div>
      <div className="sp-lines">
        {lines.map((t) => {
          const allowed = canWaive(t) || canReverse(t);
          return (
            <div key={t.id} className={`sp-line ${t.is_reversed ? "reversed" : ""}`}>
              <div className="sp-line-main">
                <span><strong>{TXN_LABELS[t.txn_type]}</strong>{lineDetail(t) && <span className="muted"> · {lineDetail(t)}</span>}</span>
                <span className="muted sp-small">{dateTime(when(t))}</span>
                {t.reason && <span className="muted sp-small">{t.reason}</span>}
              </div>
              <strong className="sp-amount">{t.direction === "credit" ? "−" : ""}{money(t.amount)}</strong>
              {allowed ? (
                <button type="button" className="sp-more" onClick={() => setMenu(t)} aria-label="More">•••</button>
              ) : <span className="sp-more-space" />}
            </div>
          );
        })}
      </div>

      {showBar && (
        <div className="sp-bar">
          <div className="sp-bar-buttons">
            {canPay && <ActionButton className="primary wide-btn" onClick={() => setDialog({ kind: "payment" })}>Take payment</ActionButton>}
            {active && can("stay.check_out") && (
              <ActionButton className="secondary wide-btn" onClick={() => setDialog({ kind: "checkout" })}>Check out</ActionButton>
            )}
          </div>
          {active && can("stay.check_in") && (
            <ActionButton className="cancel-link" onClick={() => setDialog({ kind: "cancel" })}>Cancel check-in</ActionButton>
          )}
        </div>
      )}

      {menu && (
        <div className="sheet-backdrop" onClick={() => setMenu(null)}>
          <div className="sheet" role="dialog" aria-label="Line actions" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">
              <strong>{TXN_LABELS[menu.txn_type]}{lineDetail(menu) && ` · ${lineDetail(menu)}`}</strong>
              <span className="muted">{money(menu.amount)} · {dateTime(when(menu))}</span>
            </div>
            {canWaive(menu) && (
              <ActionButton onClick={() => { setDialog({ kind: "waive", txn: menu }); setMenu(null); }}>Waive</ActionButton>
            )}
            {canReverse(menu) && (
              <ActionButton onClick={() => { setDialog({ kind: "reverse", txn: menu }); setMenu(null); }}>Reverse</ActionButton>
            )}
            <button type="button" className="secondary" onClick={() => setMenu(null)}>Cancel</button>
          </div>
        </div>
      )}
      {dialogs}
    </div>
  );
}

// The short detail after a line's type: the description, or the payment method.
function lineDetail(t: Transaction): string {
  return [t.description, t.payment_method?.replace("_", " ")].filter(Boolean).join(" · ");
}
