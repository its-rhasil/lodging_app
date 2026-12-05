import { useState, type FormEvent } from "react";
import { api } from "../../api";
import type { Account, AccountKind, PaymentMethod } from "../../types";
import { LockIcon, PlusIcon } from "../../icons";
import { SetupPhoneHead } from "../../PhoneHeader";
import { ActionButton, ErrorBox, Loading } from "../../ui";
import { useIsMobile } from "../../useIsMobile";
import { useLoad } from "../../useLoad";

/* ---- How this works ----
   Setup → Accounts & payment methods (docs/bookkeeping-design.md, owner 2026-11-28). Manager and
   admin (cashbook.record).
   - Accounts are listed by kind: Money (drawer, bank: where real money sits), Expense, Income,
     Equity (e.g. Owner's drawings), Other. Add one with a name and a kind; a money account is an
     asset with "holds money" ticked. Rename / deactivate / activate in the row. The kind can't
     change later. System accounts (Guest receivables, Opening balance) are used by the app itself
     and are locked. A money account can't be deactivated while a payment method lands in it.
   - Payment methods: how guests pay (Cash, GPay, NEFT…), each landing in one money account. Add,
     rename, move to another account (only future payments go there), deactivate / activate. The
     desk only sees active methods on the stay page.
   - Every change is one request; errors from the server (taken name, account in use…) show above
     the list.
   ---- end ---- */

// Account groups in the order of the owner's design (2026-12-05); `note` is the small text on the right.
const GROUPS: { title: string; test: (a: Account) => boolean; note?: (list: Account[]) => string }[] = [
  { title: "Money", test: (a) => a.is_money, note: () => "Cash drawer, bank" },
  { title: "Income", test: (a) => a.kind === "income" },
  { title: "Equity", test: (a) => a.kind === "equity" },
  { title: "Other", test: (a) => !a.is_money && !["expense", "income", "equity"].includes(a.kind) },
  { title: "Expense", test: (a) => a.kind === "expense", note: (list) => `${list.length} accounts` },
];

/* ---- How this works ----
   Layout (redesign, 2026-12-05): Payment methods on the left, Accounts on the right (stacked on a
   narrow screen). Each has its add form on top and a list below. A method's row: name, "Lands in"
   dropdown, Rename, Deactivate. An account's row: name, then Rename / Deactivate, or "Used by the app"
   with a lock for the app's own accounts. Behaviour is unchanged (see the block above).
   ---- end ---- */
export function AccountsPage() {
  const accounts = useLoad(() => api.get<Account[]>("/accounts"));
  const methods = useLoad(() => api.get<PaymentMethod[]>("/payment-methods"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mobile = useIsMobile();
  const [tab, setTab] = useState<"methods" | "accounts">("methods"); // phone: which list is shown

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await Promise.all([accounts.reload(), methods.reload()]);
      return true;
    } catch (err) {
      setError(err);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!accounts.data || !methods.data) {
    return accounts.error || methods.error ? <ErrorBox error={accounts.error || methods.error} /> : <Loading />;
  }
  const moneyAccounts = accounts.data.filter((a) => a.is_money && a.is_active);

  /* ---- How this works ----
     Phone (mobile design, 2026-12-06): title + user initial, a Payment methods | Accounts switch
     (one list at a time), the list's description, its add form in a card, then the rows. A row's
     "•••" opens a sheet with Rename and Deactivate / Activate; a payment method also shows its
     "Lands in" dropdown on the row. The app's own accounts show "Used by the app" instead.
     ---- end ---- */
  if (mobile) {
    return (
      <div className="setup-page su-mobile ac-mobile">
        <SetupPhoneHead title="Accounts & payments" />
        <div className="segmented acm-tabs" role="group" aria-label="Show">
          <button className={tab === "methods" ? "on" : ""} aria-pressed={tab === "methods"} onClick={() => setTab("methods")}>Payment methods</button>
          <button className={tab === "accounts" ? "on" : ""} aria-pressed={tab === "accounts"} onClick={() => setTab("accounts")}>Accounts</button>
        </div>
        <ErrorBox error={error} />
        {tab === "methods" ? (
          <>
            <p className="muted acm-desc">How guests pay, and which money account each one lands in.</p>
            <div className="su-card"><AddMethod moneyAccounts={moneyAccounts} busy={busy} run={run} /></div>
            <div className="ac-list acm-list">
              {methods.data.map((m) => <MethodRow key={m.id} method={m} moneyAccounts={moneyAccounts} busy={busy} run={run} mobile />)}
            </div>
          </>
        ) : (
          <>
            <p className="muted acm-desc">Where money is kept, and what it is spent on or earned from.</p>
            <div className="su-card"><AddAccount busy={busy} run={run} /></div>
            {GROUPS.map((g) => {
              const list = accounts.data!.filter(g.test);
              if (list.length === 0) return null;
              return (
                <div key={g.title}>
                  <div className="ac-group-head"><span>{g.title}</span><span>{g.note?.(list)}</span></div>
                  <div className="ac-list acm-list">
                    {list.map((a) => <AccountRow key={a.id} account={a} busy={busy} run={run} mobile />)}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="setup-page">
      <div className="su-head"><h1>Accounts &amp; payment methods</h1></div>
      <ErrorBox error={error} />

      <div className="ac-cols">
        <section className="su-card">
          <h2>Payment methods</h2>
          <p className="muted">How guests pay, and which money account each one lands in.</p>
          <AddMethod moneyAccounts={moneyAccounts} busy={busy} run={run} />
          <div className="ac-list">
            {methods.data.map((m) => (
              <MethodRow key={m.id} method={m} moneyAccounts={moneyAccounts} busy={busy} run={run} />
            ))}
          </div>
        </section>

        <section className="su-card">
          <h2>Accounts</h2>
          <p className="muted">Where money is kept, and what it is spent on or earned from.</p>
          <AddAccount busy={busy} run={run} />
          {GROUPS.map((g) => {
            const list = accounts.data!.filter(g.test);
            if (list.length === 0) return null;
            return (
              <div key={g.title}>
                <div className="ac-group-head"><span>{g.title}</span><span>{g.note?.(list)}</span></div>
                <div className="ac-list">
                  {list.map((a) => <AccountRow key={a.id} account={a} busy={busy} run={run} />)}
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
}

type Run = (action: () => Promise<unknown>) => Promise<boolean>;

/* ---- How this works ----
   RowSheet: the phone "•••" menu of an account or payment method: its name as the title, then
   Rename and Deactivate / Activate, and Cancel. Tapping outside closes it.
   ---- end ---- */
function RowSheet({ title, active, busy, onRename, onToggle, onClose }: {
  title: string; active: boolean; busy: boolean; onRename: () => void; onToggle: () => void; onClose: () => void;
}) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title"><strong>{title}</strong></div>
        <ActionButton disabled={busy} onClick={() => { onClose(); onRename(); }}>Rename</ActionButton>
        <ActionButton disabled={busy} onClick={() => { onClose(); onToggle(); }}>{active ? "Deactivate" : "Activate"}</ActionButton>
        <button type="button" className="secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function AddAccount({ busy, run }: { busy: boolean; run: Run }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AccountKind>("expense");
  const [isMoney, setIsMoney] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(() => api.post("/accounts", { name: name.trim(), kind, is_money: kind === "asset" && isMoney }));
    if (ok) setName("");
  };
  return (
    <form className="ac-form" onSubmit={submit}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New account name" maxLength={60} required data-error="Enter an account name" />
      <select value={kind} onChange={(e) => setKind(e.target.value as AccountKind)} aria-label="Kind">
        <option value="expense">Expense</option>
        <option value="income">Income</option>
        <option value="asset">Asset</option>
        <option value="equity">Equity</option>
        <option value="liability">Liability</option>
      </select>
      {kind === "asset" && (
        <label className="check">
          <input type="checkbox" checked={isMoney} onChange={(e) => setIsMoney(e.target.checked)} /> holds money (drawer, bank)
        </label>
      )}
      <ActionButton type="submit" className="su-soft-btn" disabled={busy}><PlusIcon size={15} /> <span className="no-phone">Add account</span><span className="m-only">Add</span></ActionButton>
    </form>
  );
}

function AccountRow({ account, busy, run, mobile }: { account: Account; busy: boolean; run: Run; mobile?: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const toggle = () => run(() => api.patch(`/accounts/${account.id}`, { is_active: !account.is_active }));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (editing !== null && (await run(() => api.patch(`/accounts/${account.id}`, { name: editing.trim() })))) setEditing(null);
  };
  return (
    <div className="ac-row">
      {editing !== null ? (
        <form onSubmit={save}>
          <input value={editing} onChange={(e) => setEditing(e.target.value)} maxLength={60} required autoFocus data-error="Enter a name" />
          <ActionButton type="submit" className="su-fill small" disabled={busy}>Save</ActionButton>
          <button type="button" className="su-outline small" onClick={() => setEditing(null)}>Cancel</button>
        </form>
      ) : (
        <>
          <span className="ac-name">
            {account.name}
            {!account.is_active && <span className="muted"> · deactivated</span>}
          </span>
          {account.system_code ? (
            <span className="su-note"><LockIcon size={12} /> Used by the app</span>
          ) : mobile ? (
            <button type="button" className="acm-more" onClick={() => setSheet(true)} aria-label={`More for ${account.name}`}>•••</button>
          ) : (
            <span className="su-actions">
              <ActionButton className="link" disabled={busy} onClick={() => setEditing(account.name)}>Rename</ActionButton>
              <ActionButton className="link" disabled={busy} onClick={toggle}>
                {account.is_active ? "Deactivate" : "Activate"}
              </ActionButton>
            </span>
          )}
        </>
      )}
      {sheet && <RowSheet title={account.name} active={account.is_active} busy={busy}
                          onRename={() => setEditing(account.name)} onToggle={toggle} onClose={() => setSheet(false)} />}
    </div>
  );
}

function AddMethod({ moneyAccounts, busy, run }: { moneyAccounts: Account[]; busy: boolean; run: Run }) {
  const [name, setName] = useState("");
  const [accountId, setAccountId] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.post("/payment-methods", { name: name.trim(), account_id: Number(accountId) }))) setName("");
  };
  return (
    <form className="ac-form" onSubmit={submit}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GPay" maxLength={60} required data-error="Enter a payment method name" />
      <select value={accountId} onChange={(e) => setAccountId(e.target.value)} required aria-label="Lands in" data-error="Choose the account the money lands in">
        <option value="">Lands in…</option>
        {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <ActionButton type="submit" className="su-soft-btn" disabled={busy}><PlusIcon size={15} /> <span className="no-phone">Add method</span><span className="m-only">Add</span></ActionButton>
    </form>
  );
}

function MethodRow({ method, moneyAccounts, busy, run, mobile }: {
  method: PaymentMethod; moneyAccounts: Account[]; busy: boolean; run: Run; mobile?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const toggle = () => run(() => api.patch(`/payment-methods/${method.id}`, { is_active: !method.is_active }));
  const landsIn = (
    <select value={method.account_id} disabled={busy} aria-label={`${method.name} lands in`}
            onChange={(e) => run(() => api.patch(`/payment-methods/${method.id}`, { account_id: Number(e.target.value) }))}>
      {!moneyAccounts.some((a) => a.id === method.account_id) && (
        <option value={method.account_id}>{method.account_name}</option>
      )}
      {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select>
  );
  if (mobile && editing === null) {
    return (
      <div className="ac-row acm-method">
        <div className="acm-method-top">
          <strong>{method.name}{!method.is_active && <span className="muted"> · deactivated</span>}</strong>
          <button type="button" className="acm-more" onClick={() => setSheet(true)} aria-label={`More for ${method.name}`}>•••</button>
        </div>
        <label className="acm-lands"><span className="ac-lands">Lands in</span>{landsIn}</label>
        {sheet && <RowSheet title={method.name} active={method.is_active} busy={busy}
                            onRename={() => setEditing(method.name)} onToggle={toggle} onClose={() => setSheet(false)} />}
      </div>
    );
  }
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (editing !== null && (await run(() => api.patch(`/payment-methods/${method.id}`, { name: editing.trim() })))) setEditing(null);
  };
  return (
    <div className="ac-row">
      {editing !== null ? (
        <form onSubmit={save}>
          <input value={editing} onChange={(e) => setEditing(e.target.value)} maxLength={60} required autoFocus data-error="Enter a name" />
          <ActionButton type="submit" className="su-fill small" disabled={busy}>Save</ActionButton>
          <button type="button" className="su-outline small" onClick={() => setEditing(null)}>Cancel</button>
        </form>
      ) : (
        <>
          <strong>{method.name}{!method.is_active && <span className="muted"> · deactivated</span>}</strong>
          <span className="ac-lands">Lands in</span>
          <select value={method.account_id} disabled={busy} aria-label={`${method.name} lands in`}
                  onChange={(e) => run(() => api.patch(`/payment-methods/${method.id}`, { account_id: Number(e.target.value) }))}>
            {!moneyAccounts.some((a) => a.id === method.account_id) && (
              <option value={method.account_id}>{method.account_name}</option>
            )}
            {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <span className="su-actions" style={{ marginLeft: "auto" }}>
            <ActionButton className="link" disabled={busy} onClick={() => setEditing(method.name)}>Rename</ActionButton>
            <ActionButton className="link" disabled={busy}
                          onClick={() => run(() => api.patch(`/payment-methods/${method.id}`, { is_active: !method.is_active }))}>
              {method.is_active ? "Deactivate" : "Activate"}
            </ActionButton>
          </span>
        </>
      )}
    </div>
  );
}
