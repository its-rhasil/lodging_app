import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { DateSheet } from "../DateField";
import { currencySymbol, dateTime, localInputToIso, longDate, money, shiftDate, todayInLodge } from "../format";
import { CalendarIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, InfoIcon, PlusIcon } from "../icons";
import { useSession } from "../session";
import type { Account, CashbookDay, EntryType, LedgerEntry } from "../types";
import { TimeField } from "../TimeField";
import { ActionButton, ErrorBox, FormModal, Loading, nowParts, ReasonModal } from "../ui";
import { PhoneHeader } from "../PhoneHeader";
import { useIsMobile } from "../useIsMobile";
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
  const [picking, setPicking] = useState(false); // the calendar (DateSheet) behind the day button
  const mobile = useIsMobile();
  const [tab, setTab] = useState<"in" | "out" | "corrections">("in"); // phone: which list is shown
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

  // The account filter. An account missing on this day (closed and empty) falls back to All.
  const selected = data.accounts.find((a) => a.account_id === accountId) ?? null;
  const into = (e: LedgerEntry) => selected === null || e.debit_account_id === selected.account_id;
  const outOf = (e: LedgerEntry) => selected === null || e.credit_account_id === selected.account_id;
  const moneyIn = data.money_in.filter(into);
  const moneyOut = data.money_out.filter(outOf);
  const corrections = data.corrections.filter((e) => into(e) || outOf(e));
  const toggle = (id: number) => setAccountId(selected?.account_id === id ? null : id);
  const titled = (title: string) => (selected ? `${title} · ${selected.name}` : title);

  const dialogs = (
    <>
      {dialog?.kind === "add" && <AddEntryDialog date={shown} onClose={close} />}
      {dialog?.kind === "correct" && <CorrectBalanceDialog date={shown} day={data} onClose={close} />}
      {dialog?.kind === "reverse" && (
        <ReasonModal title={`Reverse ${LABELS[dialog.entry.entry_type].toLowerCase()} ${money(dialog.entry.amount)}`}
                     label="Why is this being reversed?" submitLabel="Reverse" onClose={close}
                     onSubmit={(reason) => api.post(`/cashbook/entries/${dialog.entry.id}/reverse`, { reason })} />
      )}
    </>
  );
  const dayPicker = (
    <div className="cb-days">
      <button className="cb-square" onClick={() => setDate(shiftDate(shown, -1))} aria-label="Previous day">
        <ChevronLeftIcon size={16} />
      </button>
      <button className="cb-date" onClick={() => setPicking(true)} aria-label="Pick a date">
        {dayName(shown)}
      </button>
      {picking && (
        <DateSheet title="Pick a day" value={shown} max={today} today={today} onClose={() => setPicking(false)}
                   onDone={(d) => { setDate(d); setPicking(false); }} />
      )}
      <button className="cb-square" onClick={() => setDate(shiftDate(shown, 1))} aria-label="Next day"
              disabled={shown >= today}>
        <ChevronRightIcon size={16} />
      </button>
      <button className="cb-today" onClick={() => setDate(null)}>Today</button>
    </div>
  );

  /* ---- How this works ----
     Phone layout (mobile design, 2026-12-05); same data, filters and dialogs as the laptop page.
     - The phone header ("Cashbook" + user button), the day picker, then one summary card: Opening,
       Money in, Money out, Corrections in a 2 x 2 grid and the Closing balance below a line.
     - The accounts as a row of tappable cards (All accounts first) that scrolls sideways; the chosen
       one is outlined. Tapping one filters the entries, as the laptop's accounts table does.
     - In · n / Out · n / Corrections · n switches which list is shown below (one at a time).
     - Correct balance and + Add entry stay fixed at the bottom, above the tab bar (cashbook.record).
     ---- end ---- */
  if (mobile) {
    const card = (key: number | null, name: string, closing: string) => {
      const on = (selected?.account_id ?? null) === key;
      return (
        <button key={key ?? "all"} className={`cbm-acc ${on ? "on" : ""}`} aria-pressed={on}
                onClick={() => (key === null ? setAccountId(null) : toggle(key))}>
          <span>{name}</span><strong>{money(closing)}</strong>
        </button>
      );
    };
    const lists = {
      in: <Side bare title="Money in" total="" entries={moneyIn} onReverse={(entry) => setDialog({ kind: "reverse", entry })} />,
      out: <Side bare title="Money out" total="" entries={moneyOut} onReverse={(entry) => setDialog({ kind: "reverse", entry })} />,
      corrections: <Side bare title="Corrections" total="" entries={corrections}
                         moneyIds={selected ? new Set([selected.account_id]) : moneyIds} dayIds={dayIds}
                         onReverse={(entry) => setDialog({ kind: "reverse", entry })} />,
    };
    const tabs: ["in" | "out" | "corrections", string, number][] = [
      ["in", "In", moneyIn.length], ["out", "Out", moneyOut.length], ["corrections", "Corrections", corrections.length],
    ];
    const canRecord = can("cashbook.record");
    return (
      <div className={`cashbook-page cb-mobile ${canRecord ? "has-bar" : ""}`}>
        <PhoneHeader title="Cashbook" />
        {dayPicker}
        <ErrorBox error={error} />
        <div className="cbm-summary">
          <div className="cbm-grid">
            <span><small>Opening</small><strong>{money(data.opening_balance)}</strong></span>
            <span><small>Money in</small><strong>{money(data.total_in)}</strong></span>
            <span><small>Money out</small><strong>{money(data.total_out)}</strong></span>
            <span><small>Corrections</small><strong>{signed(data.total_corrections)}</strong></span>
          </div>
          <div className="cbm-closing"><span>Closing balance</span><strong>{money(data.closing_balance)}</strong></div>
        </div>
        <div className="cbm-accounts">
          {card(null, "All accounts", data.closing_balance)}
          {data.accounts.map((a) => card(a.account_id, a.name, a.closing))}
        </div>
        <div className="segmented cbm-tabs" role="group" aria-label="Entries">
          {tabs.map(([key, label, count]) => (
            <button key={key} className={tab === key ? "on" : ""} aria-pressed={tab === key} onClick={() => setTab(key)}>
              {label} · {count}
            </button>
          ))}
        </div>
        {lists[tab]}
        {canRecord && (
          <div className="cbm-bar">
            <ActionButton className="cb-outline" onClick={() => setDialog({ kind: "correct" })}>Correct balance</ActionButton>
            <ActionButton className="cb-fill" onClick={() => setDialog({ kind: "add" })}><PlusIcon size={16} /> Add entry</ActionButton>
          </div>
        )}
        {dialogs}
      </div>
    );
  }

  /* ---- How this works ----
     Cashbook day (redesign, 2026-12-05), same data and rules as before, new look:
     - Top: "Cashbook" with Correct balance and + Add entry on the right (cashbook.record).
       Below it the day picker: ‹ [the day, tap to pick a date] › and Today. Never past today.
     - Five summary cards: Opening, Money in, Money out, Corrections, and Closing (highlighted).
     - The accounts table: "All accounts" first, then each money account. Tap a row to show only
       that account's entries below; the chosen row's name is shown as a highlighted tag.
     - Three lists side by side: Money in, Money out, Corrections, each with its total. An entry
       shows its type, the two accounts (from → to), the description (a guest's room and name link
       to the stay), then time · #id · method · reference · who. Reversed entries are struck
       through with a REVERSED tag. Reverse (with a reason) on hand entries, as before.
     ---- end ---- */
  return (
    <div className="cashbook-page">
      <div className="cb-head">
        <h1>Cashbook</h1>
        {can("cashbook.record") && (
          <div className="row">
            <ActionButton className="cb-outline" onClick={() => setDialog({ kind: "correct" })}>Correct balance</ActionButton>
            <ActionButton className="cb-fill" onClick={() => setDialog({ kind: "add" })}><PlusIcon size={16} /> Add entry</ActionButton>
          </div>
        )}
      </div>

      {dayPicker}
      <ErrorBox error={error} />

      <div className="cb-stats">
        <Total label="Opening balance" value={money(data.opening_balance)} />
        <Total label="Money in" value={money(data.total_in)} />
        <Total label="Money out" value={money(data.total_out)} />
        <Total label="Corrections" value={signed(data.total_corrections)} />
        <Total label="Closing balance" value={money(data.closing_balance)} highlight />
      </div>

      {data.accounts.length > 0 && (
        <div className="table-wrap cb-accounts">
          <table>
            <thead>
              <tr>
                <th>Account</th><th className="num">Opening</th><th className="num">In</th><th className="num">Out</th>
                <th className="num">Corrections</th><th className="num">Closing</th>
              </tr>
            </thead>
            <tbody>
              <tr className="pickable" onClick={() => setAccountId(null)}>
                <td>
                  <button type="button" className={`cb-pick ${selected === null ? "on" : ""}`} aria-pressed={selected === null}
                          onClick={(e) => { e.stopPropagation(); setAccountId(null); }}>
                    All accounts
                  </button>
                </td>
                <td className="num">{money(data.opening_balance)}</td>
                <td className="num">{money(data.total_in)}</td>
                <td className="num">{money(data.total_out)}</td>
                <td className="num">{signed(data.total_corrections)}</td>
                <td className="num"><strong>{money(data.closing_balance)}</strong></td>
              </tr>
              {data.accounts.map((a) => {
                const picked = selected?.account_id === a.account_id;
                return (
                  <tr key={a.account_id} className="pickable" onClick={() => toggle(a.account_id)}>
                    <td>
                      <button type="button" className={`cb-pick ${picked ? "on" : ""}`} aria-pressed={picked}
                              onClick={(e) => { e.stopPropagation(); toggle(a.account_id); }}>
                        {a.name}
                      </button>
                      {!a.is_active && <span className="muted"> · deactivated</span>}
                    </td>
                    <td className="num">{money(a.opening)}</td>
                    <td className="num">{money(a.money_in)}</td>
                    <td className="num">{money(a.money_out)}</td>
                    <td className="num">{signed(a.corrections)}</td>
                    <td className="num"><strong>{money(a.closing)}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="cb-lists">
        <Side title={titled("Money in")} total={money(selected ? selected.money_in : data.total_in)} entries={moneyIn}
              onReverse={(entry) => setDialog({ kind: "reverse", entry })} />
        <Side title={titled("Money out")} total={money(selected ? selected.money_out : data.total_out)} entries={moneyOut}
              onReverse={(entry) => setDialog({ kind: "reverse", entry })} />
        {/* Corrections: + / − from the chosen account's side (a reversed transfer touches two accounts). */}
        <Side title={titled("Corrections")} total={signed(selected ? selected.corrections : data.total_corrections)}
              entries={corrections} moneyIds={selected ? new Set([selected.account_id]) : moneyIds}
              dayIds={dayIds} onReverse={(entry) => setDialog({ kind: "reverse", entry })} />
      </div>

      {dialogs}
    </div>
  );
}

// "+₹200.00" / "−₹200.00" / "₹0.00"
function signed(value: string): string {
  const n = Number(value);
  return n > 0 ? `+${money(n)}` : n < 0 ? `−${money(-n)}` : money(0);
}

// "Wed, 2 Dec 2026" for a YYYY-MM-DD day (read as a calendar date, no timezone shift).
function dayName(day: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric",
  }).formatToParts(new Date(`${day}T00:00:00Z`));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}

function Total({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`cb-stat ${highlight ? "on" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

/* ---- How this works ----
   Side: one list (Money in / Money out / Corrections) as a card: title and total, then one block
   per entry. In Corrections (moneyIds given) each amount shows + (into a money account) or −
   (out of one). A reversed entry, or the reversal of a same-day entry, is struck through with a
   REVERSED tag. "Nothing on this day." when empty.
   ---- end ---- */
function Side({ title, total, entries, onReverse, moneyIds, dayIds, bare }: {
  title: string; total: string; entries: LedgerEntry[]; onReverse: (e: LedgerEntry) => void;
  moneyIds?: Set<number>; dayIds?: Set<number>;
  bare?: boolean; // phone: no title row (the In / Out / Corrections switch names the list)
}) {
  const { can } = useSession();
  const amount = (e: LedgerEntry) =>
    !moneyIds ? money(e.amount) : moneyIds.has(e.debit_account_id) ? `+${money(e.amount)}` : `−${money(e.amount)}`;
  const struck = (e: LedgerEntry) =>
    e.is_reversed || (e.entry_type === "reversal" && e.related_entry_id !== null && !!dayIds?.has(e.related_entry_id));
  return (
    <div className="cb-list">
      {!bare && (
        <div className="cb-list-head">
          <h2>{title}</h2>
          <strong>{total}</strong>
        </div>
      )}
      {entries.length === 0 ? (
        <p className="muted cb-empty">Nothing on this day.</p>
      ) : (
        entries.map((e) => (
          <div key={e.id} className={`cb-entry ${struck(e) ? "struck" : ""}`}>
            <div className="cb-entry-top">
              <strong className="cb-entry-title">
                {LABELS[e.entry_type]}
                {e.related_entry_id && <> of #{e.related_entry_id}{e.reversed_entry_type && ` (${LABELS[e.reversed_entry_type]})`}</>}
              </strong>
              {struck(e) && <span className="cb-tag">Reversed</span>}
              <strong className="cb-amount">{amount(e)}</strong>
            </div>
            <div className="cb-line">{e.credit_account_name} → {e.debit_account_name}</div>
            {e.description && (
              <div className="cb-desc">
                {e.stay_id ? <Link to={`/stays/${e.stay_id}`}>{e.description}</Link> : e.description}
                {e.reason && ` · Reason: ${e.reason}`}
              </div>
            )}
            {!e.description && e.reason && <div className="cb-desc">Reason: {e.reason}</div>}
            <div className="cb-line">
              {dateTime(e.occurred_at)} · #{e.id}{e.payment_method_name && ` · ${e.payment_method_name}`}
              {e.reference && ` · ${e.reference}`}{e.created_by_name && ` · ${e.created_by_name}`}
              {!e.is_reversed && MANUAL.includes(e.entry_type) && can("cashbook.reverse") && (
                <ActionButton className="link cb-reverse" onClick={() => onReverse(e)}>Reverse</ActionButton>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

type Kind = "expense" | "income" | "opening_balance" | "move";

const KINDS: { kind: Kind; name: string; hint: string }[] = [
  { kind: "expense", name: "Expense", hint: "Money out, spending" },
  { kind: "income", name: "Other income", hint: "Money in" },
  { kind: "opening_balance", name: "Starting balance", hint: "Money already there on day one" },
  { kind: "move", name: "Move money", hint: "Transfer or owner withdrawal" },
];

/* ---- How this works ----
   MoneyChips: accounts as round buttons (Bank, Cash drawer, Safe); tap one to pick it (the picked
   one is filled, with a tick). A chip may carry a small grey tag (e.g. "Owner" on Move money → To). A hidden required box behind them makes "nothing
   picked" show its own red message under the chips (fieldErrors.ts), like any missed field.
   ---- end ---- */
type Chip = { id: number | string; name: string; tag?: string };

function MoneyChips({ label, list, value, onChange, error }: {
  label: string; list: Chip[]; value: string; onChange: (id: string) => void; error: string;
}) {
  return (
    <label>
      {label}
      <span className="chip-row" role="radiogroup" aria-label={label}>
        {list.map((a) => {
          const on = String(a.id) === value;
          return (
            <button type="button" key={a.id} role="radio" aria-checked={on} className={`chip ${on ? "on" : ""}`}
                    onClick={() => onChange(String(a.id))}>
              {on && <CheckIcon size={14} />} {a.name}
              {a.tag && <small className="chip-tag">{a.tag}</small>}
            </button>
          );
        })}
        <input className="chip-proxy" value={value} onChange={() => undefined} required tabIndex={-1}
               aria-hidden="true" data-error={error} />
      </span>
    </label>
  );
}

// "₹ 0.00": the big amount box of the cashbook dialogs.
function AmountBox({ label, value, onChange, min, error }: {
  label: string; value: string; onChange: (v: string) => void; min: string; error: string;
}) {
  return (
    <label>{label}
      <span className="amount-box">
        <span>{currencySymbol()}</span>
        <input type="number" inputMode="decimal" min={min} step="0.01" value={value} placeholder="0.00"
               onChange={(e) => onChange(e.target.value)} required autoFocus data-error={error} />
      </span>
    </label>
  );
}

/* ---- How this works ----
   Add cashbook entry (owner's design, 2026-12-06): same request as before (POST /cashbook/entries).
   - Type: four cards (Expense, Other income, Starting balance, Move money); the fields below change
     with it. Starting balance is greyed out once every money account has one.
   - Amount in a big "₹ 0.00" box.
   - Two columns on a laptop (one on a phone): Expense / Income account (dropdown) with Paid from /
     Into (money-account chips); for Move money, From and To, both chips (owner, 2026-12-06: no
     dropdown). To lists the other money accounts (a transfer) and the owner accounts, tagged
     "Owner" (a withdrawal: the money leaves the lodge); Description and Reference; the Date (the day shown
     on the Cashbook page) and the Time, filled in with the time now.
   ---- end ---- */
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
  const [time, setTime] = useState(() => nowParts()[1]);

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

  const accountSelect = (label: string, list: Account[], error: string) => (
    <label>
      {label}
      <select value={otherId} onChange={(e) => setOtherId(e.target.value)} required data-error={error}>
        <option value="">Choose…</option>
        {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  );

  if (!accounts) return null;
  return (
    <FormModal title="Add cashbook entry" subtitle={`For ${longDate(date)}`} wide submitLabel="Save" onSubmit={submit} onClose={onClose}>
      <div className="dlg-field">
        <span className="dlg-label">Type</span>
        <div className="kind-cards">
          {KINDS.map((k) => (
            <button type="button" key={k.kind} className={`kind-card ${kind === k.kind ? "on" : ""}`} aria-pressed={kind === k.kind}
                    disabled={k.kind === "opening_balance" && unstarted.length === 0}
                    title={k.kind === "opening_balance" && unstarted.length === 0 ? "Every account has one" : undefined}
                    onClick={() => { setKind(k.kind); setOtherId(""); setMoveTo(""); setMoneyId(""); }}>
              <strong>{k.name}</strong>
              <span>{k.hint}</span>
            </button>
          ))}
        </div>
        <span className="dlg-help">The fields below change with the type.</span>
      </div>

      <AmountBox label="Amount" value={amount} onChange={setAmount} min="0.01" error="Enter the amount" />

      <div className="dlg-grid">
        {kind === "expense" && <>
          {accountSelect("Expense", ofKind("expense"), "Choose what the money was spent on")}
          <MoneyChips label="Paid from" list={money_} value={moneyId} onChange={setMoneyId} error="Choose where the money came from" />
        </>}
        {kind === "income" && <>
          {accountSelect("Income", ofKind("income"), "Choose the kind of income")}
          <MoneyChips label="Into" list={money_} value={moneyId} onChange={setMoneyId} error="Choose where the money went" />
        </>}
        {kind === "opening_balance" && <>
          <MoneyChips label="Into" list={unstarted} value={moneyId} onChange={setMoneyId} error="Choose the account" />
          <p className="dlg-help">
            The money already in this account when you started using the cashbook (e.g. the drawer count on day one).
            Entered once per account. A difference found later is a correction: use Correct balance.
          </p>
        </>}
        {kind === "move" && <>
          <MoneyChips label="From" list={money_} value={moneyId} error="Choose where the money comes from"
                      onChange={(id) => { setMoneyId(id); if (moveTo === `transfer:${id}`) setMoveTo(""); }} />
          <MoneyChips label="To" value={moveTo} onChange={setMoveTo} error="Choose where the money goes"
                      list={[
                        ...money_.filter((a) => String(a.id) !== moneyId).map((a) => ({ id: `transfer:${a.id}`, name: a.name })),
                        ...ofKind("equity").map((a) => ({ id: `cash_out:${a.id}`, name: a.name, tag: "Owner" })),
                      ]} />
          {moveTo.startsWith("cash_out:") && (
            <p className="dlg-help dlg-span">Owner withdrawal: the money leaves the lodge.</p>
          )}
        </>}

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

        <div className="dlg-field">
          <span className="dlg-label">Date</span>
          <span className="dlg-date"><CalendarIcon size={16} /> {longDate(date)}</span>
          <span className="dlg-help">The day shown on the Cashbook page. Change it there.</span>
        </div>
        <label className="dlg-span">
          Time
          <TimeField value={time} onChange={setTime} label="Time" required help="Filled in with the time now." />
        </label>
      </div>
    </FormModal>
  );
}

/* ---- How this works ----
   Correct balance (owner's design, 2026-12-06): a count correction, same request as before (POST
   /cashbook/corrections). The amount actually counted in a money account; the server compares it
   with the books at that moment and records only the difference.
   - Account: chips (the first active one is picked). Under them "The books say": that account's
     balance at the end of the day shown.
   - Counted amount in a big "₹ 0.00" box, a Note, the Date (the day shown on the Cashbook page) and
     the Time of the count, filled in with the time now.
   ---- end ---- */
function CorrectBalanceDialog({ date, day, onClose }: { date: string; day: CashbookDay; onClose: () => void }) {
  const accounts = day.accounts.filter((a) => a.is_active);
  const [accountId, setAccountId] = useState(accounts[0]?.account_id.toString() ?? "");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [time, setTime] = useState(() => nowParts()[1]);
  const shown = day.accounts.find((a) => String(a.account_id) === accountId);

  return (
    <FormModal title="Correct balance" subtitle={`For ${longDate(date)}`} wide submitLabel="Save correction" onClose={onClose}
               onSubmit={() => api.post("/cashbook/corrections", {
                 money_account_id: Number(accountId), counted_amount: counted, description: note || null,
                 occurred_at: localInputToIso(`${date}T${time}`),
               })}>
      <div className="su-info cb-info"><InfoIcon size={16} /> Count the money actually there and enter it. Only the difference is recorded.</div>
      <MoneyChips label="Account" list={accounts.map((a) => ({ id: a.account_id, name: a.name }))}
                  value={accountId} onChange={setAccountId} error="Choose the account you counted" />
      {shown && (
        <div className="books-say">
          <span>
            <strong>The books say</strong>
            <small>{shown.name}, at the end of {longDate(date).replace(/^\w+, /, "")}</small>
          </span>
          <strong className="books-amount">{money(shown.closing)}</strong>
        </div>
      )}
      <AmountBox label="Counted amount" value={counted} onChange={setCounted} min="0" error="Enter the amount you counted" />
      <label>
        Note
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Evening count" />
      </label>
      <div className="dlg-field">
        <span className="dlg-label">Date</span>
        <span className="dlg-date"><CalendarIcon size={16} /> {longDate(date)}</span>
      </div>
      <label>
        Time of the count
        <TimeField value={time} onChange={setTime} label="Time of the count" required help="Filled in with the time now." />
      </label>
    </FormModal>
  );
}
