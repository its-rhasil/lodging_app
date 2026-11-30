import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { dateTime, localInputToIso, longDate, money, shiftDate, todayInLodge } from "../format";
import { useSession } from "../session";
import type { Account, CashbookDay, EntryType, LedgerEntry } from "../types";
import { ActionButton, ErrorBox, FormModal, Loading, ReasonModal, TimeInput } from "../ui";
import { useLoad } from "../useLoad";

/* ---- How this works ----
   Cashbook (docs/bookkeeping-design.md, owner 2026-11-28/29): one calendar day of the lodge's money,
   per MONEY ACCOUNT (Cash drawer, SBI current, ...). It is a view of the ledger: every entry moves
   money from one account (credit) to another (debit).
   - GET /cashbook?date=YYYY-MM-DD; no date = today in the lodge's timezone. ◀ / ▶ / the date box
     move between days, never past today.
   - The server works the day out: a line per money account (opening, in, out, corrections,
     closing: check each against the drawer count or the bank statement), the lodge totals and
     three lists (it also sends spent / owner withdrawals / refunds, not shown here since
     2026-11-29):
       Money in / Money out   real money moving. An entry reversed the SAME day is struck through and
                              counts nowhere (it and its reversal cancel out). A transfer between two
                              of the lodge's accounts is on both sides and doesn't change the total.
       Corrections            reversals and count corrections made this day. A reversal of an EARLIER
                              day's entry and a count correction add (+) or take away (−) here;
                              closing = opening + in − out + corrections.
   - Account filter (owner, 2026-11-30): each money-account row (Cash drawer, Bank, ...) is a toggle.
     Clicking one highlights it and shows only that account's entries: Money in = entries INTO it
     (debit), Money out = entries OUT of it (credit), Corrections = entries touching it, signed from
     its side. The list headers then show that account's own In / Out / Corrections figures (from
     the server, so they match the row). Clicking it again, or "All accounts" (the default: the
     lodge totals, the first row), shows everything. The choice stays while moving between days. The cards
     at the top always show the whole lodge.
   - Guest payments and refunds appear by themselves (from the stay page), into the account their
     payment method lands in. They link to the stay and are reversed there, not here.
   - "Add entry" (cashbook.record), on the day being viewed, time always asked:
       Expense            an expense account + paid from (money account)
       Other income       an income account + into
       Starting balance   into: the money already in an account when the lodge started using the
                          cashbook. ONCE per account: only accounts without one are offered; reverse a
                          wrong one to enter it again.
       Move money         from + to: another of the lodge's accounts (a Transfer) or an account like
                          Owner's drawings (an Owner withdrawal: money leaves the lodge, not spending)
   - "Correct balance" (cashbook.record): enter what was actually COUNTED in an account; the server
     records the difference as a count correction (against "Cash over / short").
   - "Reverse" (cashbook.reverse) cancels a hand entry or a count correction, with a reason.
   - Accounts and payment methods are managed under Setup → Accounts & payment methods (no link here).
   ---- end ---- */

const LABELS: Record<EntryType, string> = {
  guest_payment: "Guest payment",
  guest_refund: "Guest refund",
  expense: "Expense",
  income: "Income",
  opening_balance: "Starting balance",
  cash_out: "Owner withdrawal",
  transfer: "Transfer",
  adjustment: "Count correction",
  reversal: "Reversal",
};
const MANUAL: EntryType[] = ["expense", "income", "opening_balance", "cash_out", "transfer", "adjustment"];

type Dialog = { kind: "add" } | { kind: "correct" } | { kind: "reverse"; entry: LedgerEntry } | null;

export function CashbookPage() {
  const { can } = useSession();
  const [date, setDate] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [accountId, setAccountId] = useState<number | null>(null); // null = All accounts
  // null = today (the server decides which date that is in the lodge's timezone).
  const { data, error, reload } = useLoad(() => api.get<CashbookDay>("/cashbook", { date }), [date]);

  const close = () => {
    setDialog(null);
    reload();
  };

  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  const shown = date ?? data.date;
  const today = todayInLodge();
  const moneyIds = new Set(data.accounts.map((a) => a.account_id));
  // Every entry made this day: a reversal of one of these cancels it out and counts nowhere.
  const dayIds = new Set([...data.money_in, ...data.money_out, ...data.corrections].map((e) => e.id));
  const hasCorrections = data.corrections.length > 0 || Number(data.total_corrections) !== 0;

  // The account filter. An account missing on this day (closed and empty) falls back to All.
  const selected = data.accounts.find((a) => a.account_id === accountId) ?? null;
  const into = (e: LedgerEntry) => selected === null || e.debit_account_id === selected.account_id;
  const outOf = (e: LedgerEntry) => selected === null || e.credit_account_id === selected.account_id;
  const moneyIn = data.money_in.filter(into);
  const moneyOut = data.money_out.filter(outOf);
  const corrections = data.corrections.filter((e) => into(e) || outOf(e));
  const toggle = (id: number) => setAccountId(selected?.account_id === id ? null : id);
  const titled = (title: string) => (selected ? `${title} · ${selected.name}` : title);

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Cashbook</h1>
        {can("cashbook.record") && (
          <div className="row">
            <ActionButton className="secondary" onClick={() => setDialog({ kind: "correct" })}>Correct balance</ActionButton>
            <ActionButton className="primary" onClick={() => setDialog({ kind: "add" })}>Add entry</ActionButton>
          </div>
        )}
      </div>

      <div className="row">
        <button className="secondary" onClick={() => setDate(shiftDate(shown, -1))} aria-label="Previous day">◀</button>
        <input type="date" value={shown} max={today}
               onChange={(e) => e.target.value && e.target.value <= today && setDate(e.target.value)} />
        <button className="secondary" onClick={() => setDate(shiftDate(shown, 1))} aria-label="Next day"
                disabled={shown >= today}>▶</button>
        <button className="secondary" onClick={() => setDate(null)}>Today</button>
        <strong>{longDate(shown)}</strong>
      </div>
      <ErrorBox error={error} />

      <div className="grid2">
        <Total label="Opening balance" value={data.opening_balance} />
        <Total label="Money in" value={data.total_in} className="credit" />
        <Total label="Money out" value={data.total_out} className="owes" />
        {hasCorrections && <Total label="Corrections" value={data.total_corrections} signed />}
        <Total label="Closing balance" value={data.closing_balance} />
      </div>

      {data.accounts.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Account</th><th className="num">Opening</th><th className="num">In</th><th className="num">Out</th>
                {hasCorrections && <th className="num">Corrections</th>}<th className="num">Closing</th>
              </tr>
            </thead>
            <tbody>
              <tr className={selected === null ? "pickable picked total-row" : "pickable total-row"}
                  onClick={() => setAccountId(null)}>
                <td>
                  <button type="button" className="pick" aria-pressed={selected === null}
                          onClick={(e) => { e.stopPropagation(); setAccountId(null); }}>
                    All accounts
                  </button>
                </td>
                <td className="num">{money(data.opening_balance)}</td>
                <td className="num">{money(data.total_in)}</td>
                <td className="num">{money(data.total_out)}</td>
                {hasCorrections && <td className="num">{signed(data.total_corrections)}</td>}
                <td className="num"><strong>{money(data.closing_balance)}</strong></td>
              </tr>
              {data.accounts.map((a) => {
                const picked = selected?.account_id === a.account_id;
                return (
                  <tr key={a.account_id} className={picked ? "pickable picked" : "pickable"}
                      onClick={() => toggle(a.account_id)}>
                    <td>
                      <button type="button" className="pick" aria-pressed={picked}
                              onClick={(e) => { e.stopPropagation(); toggle(a.account_id); }}>
                        {a.name}
                      </button>
                      {!a.is_active && <span className="muted"> · deactivated</span>}
                    </td>
                    <td className="num">{money(a.opening)}</td>
                    <td className="num">{money(a.money_in)}</td>
                    <td className="num">{money(a.money_out)}</td>
                    {hasCorrections && <td className="num">{signed(a.corrections)}</td>}
                    <td className="num"><strong>{money(a.closing)}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid2">
        <Side title={titled("Money in")} total={selected ? selected.money_in : data.total_in} entries={moneyIn}
              onReverse={(entry) => setDialog({ kind: "reverse", entry })} />
        <Side title={titled("Money out")} total={selected ? selected.money_out : data.total_out} entries={moneyOut}
              onReverse={(entry) => setDialog({ kind: "reverse", entry })} />
      </div>
      {corrections.length > 0 && (
        // Filtered: + / − from the chosen account's side (a reversed transfer touches two accounts).
        <Side title={titled("Corrections")} total={selected ? selected.corrections : data.total_corrections}
              entries={corrections} moneyIds={selected ? new Set([selected.account_id]) : moneyIds}
              dayIds={dayIds} onReverse={(entry) => setDialog({ kind: "reverse", entry })} />
      )}

      {dialog?.kind === "add" && <AddEntryDialog date={shown} onClose={close} />}
      {dialog?.kind === "correct" && <CorrectBalanceDialog date={shown} day={data} onClose={close} />}
      {dialog?.kind === "reverse" && (
        <ReasonModal title={`Reverse ${LABELS[dialog.entry.entry_type].toLowerCase()} ${money(dialog.entry.amount)}`}
                     label="Why is this being reversed?" submitLabel="Reverse" onClose={close}
                     onSubmit={(reason) => api.post(`/cashbook/entries/${dialog.entry.id}/reverse`, { reason })} />
      )}
    </div>
  );
}

// "+₹200.00" / "−₹200.00" / "₹0.00"
function signed(value: string): string {
  const n = Number(value);
  return n > 0 ? `+${money(n)}` : n < 0 ? `−${money(-n)}` : money(0);
}

function Total({ label, value, className, signed: withSign }: {
  label: string; value: string; className?: string; signed?: boolean;
}) {
  return (
    <div className="card">
      <div className="muted">{label}</div>
      <div className={className} style={{ fontSize: 22, fontWeight: 700 }}>{withSign ? signed(value) : money(value)}</div>
    </div>
  );
}

// One list of entries. In Corrections (moneyIds given) each amount shows + (into a money account)
// or − (out of one); a reversal of a same-day entry is struck through like its original.
function Side({ title, total, entries, onReverse, moneyIds, dayIds }: {
  title: string; total: string; entries: LedgerEntry[]; onReverse: (e: LedgerEntry) => void;
  moneyIds?: Set<number>; dayIds?: Set<number>;
}) {
  const { can } = useSession();
  const amount = (e: LedgerEntry) =>
    !moneyIds ? money(e.amount) : moneyIds.has(e.debit_account_id) ? `+${money(e.amount)}` : `−${money(e.amount)}`;
  const struck = (e: LedgerEntry) =>
    e.is_reversed || (e.entry_type === "reversal" && e.related_entry_id !== null && !!dayIds?.has(e.related_entry_id));
  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2>{title}</h2>
        <strong>{moneyIds ? signed(total) : money(total)}</strong>
      </div>
      {entries.length === 0 ? (
        <p className="muted">Nothing on this day.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Time</th><th>Details</th><th className="num">Amount</th><th /></tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className={struck(e) ? "reversed" : ""}>
                  <td>{dateTime(e.occurred_at)}</td>
                  <td>
                    <div>
                      {LABELS[e.entry_type]}
                      {e.related_entry_id && (
                        <span className="muted">
                          {" "}of #{e.related_entry_id}{e.reversed_entry_type && ` (${LABELS[e.reversed_entry_type]})`}
                        </span>
                      )}
                    </div>
                    <div className="muted">{e.credit_account_name} → {e.debit_account_name}</div>
                    {e.description && (
                      <div className="muted">
                        {e.stay_id ? <Link to={`/stays/${e.stay_id}`}>{e.description}</Link> : e.description}
                      </div>
                    )}
                    <div className="muted">
                      #{e.id}{e.payment_method_name && ` · ${e.payment_method_name}`}{e.reference && ` · ${e.reference}`}
                      {e.created_by_name && ` · ${e.created_by_name}`}
                    </div>
                    {e.reason && <div className="muted">Reason: {e.reason}</div>}
                  </td>
                  <td className="num">{amount(e)}</td>
                  <td className="num">
                    {!e.is_reversed && MANUAL.includes(e.entry_type) && can("cashbook.reverse") && (
                      <ActionButton className="link" onClick={() => onReverse(e)}>Reverse</ActionButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type Kind = "expense" | "income" | "opening_balance" | "move";

function AddEntryDialog({ date, onClose }: { date: string; onClose: () => void }) {
  const { data: accounts } = useLoad(() => api.get<Account[]>("/accounts"));
  const active = (accounts ?? []).filter((a) => a.is_active);
  const money_ = active.filter((a) => a.is_money);
  const unstarted = money_.filter((a) => !a.has_starting_balance); // starting balance: once per account
  const ofKind = (kind: Account["kind"]) => active.filter((a) => a.kind === kind && !a.system_code && !a.is_money);

  const [kind, setKind] = useState<Kind>("expense");
  const [amount, setAmount] = useState("");
  const [moneyId, setMoneyId] = useState("");
  const [otherId, setOtherId] = useState("");    // expense / income account
  const [moveTo, setMoveTo] = useState("");      // "transfer:ID" (money account) or "cash_out:ID" (equity)
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [time, setTime] = useState("");

  const submit = () => {
    let entryType: string = kind;
    let other: number | null = otherId ? Number(otherId) : null;
    if (kind === "move") {
      const [type, id] = moveTo.split(":");
      entryType = type;
      other = Number(id);
    }
    return api.post("/cashbook/entries", {
      entry_type: entryType,
      amount,
      money_account_id: Number(moneyId),
      other_account_id: kind === "opening_balance" ? null : other,
      description: description || null,
      reference: reference || null,
      occurred_at: localInputToIso(`${date}T${time}`),
    });
  };

  const moneySelect = (label: string, list: Account[] = money_) => (
    <label>
      {label}
      <select value={moneyId} onChange={(e) => setMoneyId(e.target.value)} required>
        <option value="">Choose…</option>
        {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  );
  const accountSelect = (label: string, list: Account[]) => (
    <label>
      {label}
      <select value={otherId} onChange={(e) => setOtherId(e.target.value)} required>
        <option value="">Choose…</option>
        {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  );

  if (!accounts) return null;
  return (
    <FormModal title="Add cashbook entry" submitLabel="Save" onSubmit={submit} onClose={onClose}>
      <label>
        Type
        <select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setOtherId(""); setMoveTo(""); setMoneyId(""); }}>
          <option value="expense">Expense (money out, spending)</option>
          <option value="income">Other income (money in)</option>
          <option value="opening_balance" disabled={unstarted.length === 0}>
            Starting balance{unstarted.length === 0 ? " (every account has one)" : ""}
          </option>
          <option value="move">Move money (transfer or owner withdrawal)</option>
        </select>
      </label>
      <label>
        Amount
        <input type="number" inputMode="decimal" min="0.01" step="0.01" value={amount}
               onChange={(e) => setAmount(e.target.value)} required autoFocus />
      </label>
      {kind === "expense" && <>{accountSelect("Expense", ofKind("expense"))}{moneySelect("Paid from")}</>}
      {kind === "income" && <>{accountSelect("Income", ofKind("income"))}{moneySelect("Into")}</>}
      {kind === "opening_balance" && (
        <>
          {moneySelect("Into", unstarted)}
          <p className="muted">
            The money already in this account when you started using the cashbook (e.g. the drawer count on day one).
            Entered once per account. A difference found later is a correction: use Correct balance.
          </p>
        </>
      )}
      {kind === "move" && (
        <>
          {moneySelect("From")}
          <label>
            To
            <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} required>
              <option value="">Choose…</option>
              <optgroup label="Transfer: to another of the lodge's accounts">
                {money_.filter((a) => String(a.id) !== moneyId).map((a) => (
                  <option key={a.id} value={`transfer:${a.id}`}>{a.name}</option>
                ))}
              </optgroup>
              <optgroup label="Owner withdrawal: leaves the lodge">
                {ofKind("equity").map((a) => <option key={a.id} value={`cash_out:${a.id}`}>{a.name}</option>)}
              </optgroup>
            </select>
          </label>
        </>
      )}
      <label>
        Description
        <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200}
               placeholder={kind === "expense" ? "e.g. November electricity bill" : ""} />
      </label>
      <label>
        Reference
        <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100}
               placeholder="Bill number, UPI id…" />
      </label>
      <div>
        Date
        <div><strong>{longDate(date)}</strong></div>
        <span className="muted">The day shown on the Cashbook page. Change it there.</span>
      </div>
      <label>
        Time
        <TimeInput onChange={setTime} required />
      </label>
    </FormModal>
  );
}

// Count correction (owner, 2026-11-29): the amount actually counted in a money account. The server
// compares it with the books at that moment and records only the difference.
function CorrectBalanceDialog({ date, day, onClose }: { date: string; day: CashbookDay; onClose: () => void }) {
  const [accountId, setAccountId] = useState(day.accounts.find((a) => a.is_active)?.account_id.toString() ?? "");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [time, setTime] = useState("");
  const shownBalance = day.accounts.find((a) => String(a.account_id) === accountId)?.closing;

  return (
    <FormModal title="Correct balance" submitLabel="Save correction" onClose={onClose}
               onSubmit={() => api.post("/cashbook/corrections", {
                 money_account_id: Number(accountId), counted_amount: counted, description: note || null,
                 occurred_at: localInputToIso(`${date}T${time}`),
               })}>
      <p className="muted">Count the money actually there and enter it. Only the difference is recorded.</p>
      <label>
        Account
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
          <option value="">Choose…</option>
          {day.accounts.filter((a) => a.is_active).map((a) => (
            <option key={a.account_id} value={a.account_id}>{a.name}</option>
          ))}
        </select>
      </label>
      {shownBalance !== undefined && (
        <p className="muted">The books say {money(shownBalance)} at the end of this day.</p>
      )}
      <label>
        Counted amount
        <input type="number" inputMode="decimal" min="0" step="0.01" value={counted}
               onChange={(e) => setCounted(e.target.value)} required autoFocus />
      </label>
      <label>
        Note
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Evening count" />
      </label>
      <div>
        Date
        <div><strong>{longDate(date)}</strong></div>
      </div>
      <label>
        Time of the count
        <TimeInput onChange={setTime} required />
      </label>
    </FormModal>
  );
}
