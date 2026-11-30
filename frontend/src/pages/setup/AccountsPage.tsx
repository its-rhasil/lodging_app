import { useState, type FormEvent } from "react";
import { api } from "../../api";
import type { Account, AccountKind, PaymentMethod } from "../../types";
import { ActionButton, ErrorBox, Loading } from "../../ui";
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

const GROUPS: { title: string; test: (a: Account) => boolean }[] = [
  { title: "Money (cash drawer, bank)", test: (a) => a.is_money },
  { title: "Expense", test: (a) => a.kind === "expense" },
  { title: "Income", test: (a) => a.kind === "income" },
  { title: "Equity", test: (a) => a.kind === "equity" },
  { title: "Other", test: (a) => !a.is_money && !["expense", "income", "equity"].includes(a.kind) },
];

export function AccountsPage() {
  const accounts = useLoad(() => api.get<Account[]>("/accounts"));
  const methods = useLoad(() => api.get<PaymentMethod[]>("/payment-methods"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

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

  return (
    <div className="stack">
      <h1>Accounts &amp; payment methods</h1>
      <ErrorBox error={error} />

      <section className="card stack">
        <h2>Payment methods</h2>
        <p className="muted">How guests pay, and which money account each one lands in.</p>
        <AddMethod moneyAccounts={moneyAccounts} busy={busy} run={run} />
        <div className="table-wrap">
          <table>
            <tbody>
              {methods.data.map((m) => (
                <MethodRow key={m.id} method={m} moneyAccounts={moneyAccounts} busy={busy} run={run} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card stack">
        <h2>Accounts</h2>
        <AddAccount busy={busy} run={run} />
        {GROUPS.map((g) => {
          const list = accounts.data!.filter(g.test);
          if (list.length === 0) return null;
          return (
            <div key={g.title} className="stack">
              <h3>{g.title}</h3>
              <div className="table-wrap">
                <table>
                  <tbody>
                    {list.map((a) => <AccountRow key={a.id} account={a} busy={busy} run={run} />)}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}

type Run = (action: () => Promise<unknown>) => Promise<boolean>;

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
    <form className="row" onSubmit={submit}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New account name" maxLength={60} required />
      <select value={kind} onChange={(e) => setKind(e.target.value as AccountKind)} aria-label="Kind">
        <option value="expense">Expense</option>
        <option value="income">Income</option>
        <option value="asset">Asset</option>
        <option value="equity">Equity</option>
        <option value="liability">Liability</option>
      </select>
      {kind === "asset" && (
        <label className="row">
          <input type="checkbox" checked={isMoney} onChange={(e) => setIsMoney(e.target.checked)} /> holds money (drawer, bank)
        </label>
      )}
      <ActionButton type="submit" className="primary" disabled={busy}>Add account</ActionButton>
    </form>
  );
}

function AccountRow({ account, busy, run }: { account: Account; busy: boolean; run: Run }) {
  const [editing, setEditing] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (editing !== null && (await run(() => api.patch(`/accounts/${account.id}`, { name: editing.trim() })))) setEditing(null);
  };
  return (
    <tr>
      <td>
        {editing !== null ? (
          <form className="row" onSubmit={save}>
            <input value={editing} onChange={(e) => setEditing(e.target.value)} maxLength={60} required autoFocus />
            <ActionButton type="submit" className="small" disabled={busy}>Save</ActionButton>
            <button type="button" className="secondary small" onClick={() => setEditing(null)}>Cancel</button>
          </form>
        ) : (
          <>
            {account.name}
            {account.system_code && <span className="muted"> · used by the app (locked)</span>}
            {!account.is_active && <span className="muted"> · deactivated</span>}
          </>
        )}
      </td>
      <td className="num">
        {!account.system_code && editing === null && (
          <>
            <ActionButton className="link" disabled={busy} onClick={() => setEditing(account.name)}>Rename</ActionButton>
            {" "}
            <ActionButton className="link" disabled={busy}
                          onClick={() => run(() => api.patch(`/accounts/${account.id}`, { is_active: !account.is_active }))}>
              {account.is_active ? "Deactivate" : "Activate"}
            </ActionButton>
          </>
        )}
      </td>
    </tr>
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
    <form className="row" onSubmit={submit}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. GPay" maxLength={60} required />
      <select value={accountId} onChange={(e) => setAccountId(e.target.value)} required aria-label="Lands in">
        <option value="">Lands in…</option>
        {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <ActionButton type="submit" className="primary" disabled={busy}>Add method</ActionButton>
    </form>
  );
}

function MethodRow({ method, moneyAccounts, busy, run }: {
  method: PaymentMethod; moneyAccounts: Account[]; busy: boolean; run: Run;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (editing !== null && (await run(() => api.patch(`/payment-methods/${method.id}`, { name: editing.trim() })))) setEditing(null);
  };
  return (
    <tr>
      <td>
        {editing !== null ? (
          <form className="row" onSubmit={save}>
            <input value={editing} onChange={(e) => setEditing(e.target.value)} maxLength={60} required autoFocus />
            <ActionButton type="submit" className="small" disabled={busy}>Save</ActionButton>
            <button type="button" className="secondary small" onClick={() => setEditing(null)}>Cancel</button>
          </form>
        ) : (
          <>{method.name}{!method.is_active && <span className="muted"> · deactivated</span>}</>
        )}
      </td>
      <td>
        <select value={method.account_id} disabled={busy} aria-label={`${method.name} lands in`}
                onChange={(e) => run(() => api.patch(`/payment-methods/${method.id}`, { account_id: Number(e.target.value) }))}>
          {!moneyAccounts.some((a) => a.id === method.account_id) && (
            <option value={method.account_id}>{method.account_name}</option>
          )}
          {moneyAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </td>
      <td className="num">
        {editing === null && (
          <>
            <ActionButton className="link" disabled={busy} onClick={() => setEditing(method.name)}>Rename</ActionButton>
            {" "}
            <ActionButton className="link" disabled={busy}
                          onClick={() => run(() => api.patch(`/payment-methods/${method.id}`, { is_active: !method.is_active }))}>
              {method.is_active ? "Deactivate" : "Activate"}
            </ActionButton>
          </>
        )}
      </td>
    </tr>
  );
}
