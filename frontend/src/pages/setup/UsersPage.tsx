import { useState, type FormEvent } from "react";
import { api } from "../../api";
import { CloseIcon, UserPlusIcon } from "../../icons";
import { SetupPhoneHead } from "../../PhoneHeader";
import { useIsMobile } from "../../useIsMobile";
import { SheetHandle } from "../../SheetHandle";
import { useSession } from "../../session";
import type { PermissionInfo, User, UserDetail } from "../../types";
import { ActionButton, ConfirmModal, ErrorBox, Loading } from "../../ui";
import { useLoad } from "../../useLoad";

type Dialog =
  | { kind: "add" }
  | { kind: "deactivate"; user: User }
  | { kind: "reactivate"; user: User }
  | { kind: "permissions"; user: User };

/* ---- How this works ----
   Users page (redesign, 2026-12-05). Same rules and API calls as before, new look.
   - Heading "Users" with a one-line description and "Add user" on the right.
   - The table: an initial in a circle + name, email, the role as a tag, the status (Active /
     Deactivated) as a tag, and the actions. The tenant admin's row says "Owner account" and your own
     row says "You" (neither can be changed here). Others: Permissions, and Deactivate or Reactivate.
   - Add user: a dialog with name, email, password (8+ characters) and the role picked from two cards
     (Receptionist is the default).
   - Permissions: a panel sliding in from the right (PermissionsPanel below).
   ---- end ---- */
export function UsersPage() {
  const { me } = useSession();
  const { data, error, reload } = useLoad(() => api.get<User[]>("/users"));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => { setDialog(null); reload(); };
  const mobile = useIsMobile();

  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;

  const dialogs = (
    <>
      {dialog?.kind === "add" && <AddUserDialog onClose={close} />}
      {dialog?.kind === "deactivate" && (
        <ConfirmModal title={`Deactivate ${dialog.user.name}?`} danger confirmLabel="Deactivate"
                      message="They are logged out immediately and can't log in until reactivated."
                      onConfirm={() => api.post(`/users/${dialog.user.id}/deactivate`)} onClose={close} />
      )}
      {dialog?.kind === "reactivate" && (
        <ConfirmModal title={`Reactivate ${dialog.user.name}?`} confirmLabel="Reactivate"
                      message="They can log in again with their existing password."
                      onConfirm={() => api.post(`/users/${dialog.user.id}/reactivate`)} onClose={close} />
      )}
      {dialog?.kind === "permissions" && <PermissionsPanel user={dialog.user} onClose={close} />}
    </>
  );

  /* ---- How this works ----
     Phone layout (mobile design, 2026-12-06): "‹ Setup", title and description, then one card per
     user: initial, name, email, role and status tags; below a line the actions (Permissions, and
     Deactivate / Reactivate), or "Owner account" / "You". "+ Add user" stays fixed at the bottom.
     ---- end ---- */
  if (mobile) {
    return (
      <div className="users-page us-mobile">
        <SetupPhoneHead title="Users" subtitle="Who can sign in, and what each person can do" />
        {data.map((u) => {
          const owner = u.role_code === "tenant_admin";
          const self = u.id === me?.id;
          return (
            <div key={u.id} className="usm-card">
              <div className="usm-top">
                <span className="us-avatar big">{u.name.charAt(0).toUpperCase()}</span>
                <span className="usm-who"><strong>{u.name}</strong><span className="muted">{u.email}</span></span>
              </div>
              <div className="usm-tags">
                <span className="us-tag">{roleName(u.role_code)}</span>
                <span className={`us-status ${u.is_active ? "on" : ""}`}>{u.is_active ? "Active" : "Deactivated"}</span>
              </div>
              <div className="usm-actions">
                {owner ? <span className="muted us-note">Owner account</span>
                  : self ? <span className="muted us-note">You</span> : (
                  <>
                    <ActionButton className="usm-perm" onClick={() => setDialog({ kind: "permissions", user: u })}>Permissions</ActionButton>
                    {u.is_active
                      ? <ActionButton className="link us-danger" onClick={() => setDialog({ kind: "deactivate", user: u })}>Deactivate</ActionButton>
                      : <ActionButton className="link us-link" onClick={() => setDialog({ kind: "reactivate", user: u })}>Reactivate</ActionButton>}
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div className="m-bottom-bar">
          <ActionButton className="us-fill" onClick={() => setDialog({ kind: "add" })}><UserPlusIcon size={18} /> Add user</ActionButton>
        </div>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="users-page">
      <div className="us-head">
        <div>
          <h1>Users</h1>
          <p className="muted">Who can sign in, and what each person can do</p>
        </div>
        <ActionButton className="us-fill" onClick={() => setDialog({ kind: "add" })}><UserPlusIcon size={16} /> Add user</ActionButton>
      </div>
      <div className="table-wrap us-table">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data.map((u) => {
              const owner = u.role_code === "tenant_admin";
              const self = u.id === me?.id;
              return (
                <tr key={u.id}>
                  <td><span className="us-name"><span className="us-avatar">{u.name.charAt(0).toUpperCase()}</span>{u.name}</span></td>
                  <td className="muted">{u.email}</td>
                  <td><span className="us-tag">{roleName(u.role_code)}</span></td>
                  <td><span className={`us-status ${u.is_active ? "on" : ""}`}>{u.is_active ? "Active" : "Deactivated"}</span></td>
                  <td className="num">
                    {owner ? <span className="muted us-note">Owner account</span>
                      : self ? <span className="muted us-note">You</span> : (
                      <>
                        <ActionButton className="link us-link" onClick={() => setDialog({ kind: "permissions", user: u })}>Permissions</ActionButton>
                        {u.is_active
                          ? <ActionButton className="link us-danger" onClick={() => setDialog({ kind: "deactivate", user: u })}>Deactivate</ActionButton>
                          : <ActionButton className="link us-link" onClick={() => setDialog({ kind: "reactivate", user: u })}>Reactivate</ActionButton>}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {dialogs}
    </div>
  );
}

function roleName(code: string): string {
  return code === "tenant_admin" ? "Tenant admin" : code.charAt(0).toUpperCase() + code.slice(1);
}

/* ---- How this works ----
   useSubmit: the shared "send, show the error or close" step of both forms below. While sending,
   busy is true (the Save button is disabled); an error from the server is shown in the form.
   ---- end ---- */
function useSubmit(send: () => Promise<unknown>, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await send();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function AddUserDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("receptionist");
  const { busy, error, submit } = useSubmit(
    () => api.post("/users", { name, email, password, role_code: role }), onClose);
  const roles: [string, string, string][] = [["receptionist", "Receptionist", "Default"], ["manager", "Manager", ""]];

  return (
    <div className="modal-backdrop m-sheet-backdrop" onClick={onClose}>
      <form className="us-modal m-sheet" role="dialog" aria-label="Add user" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="m-only"><SheetHandle onClose={onClose} /></div>
        <div className="us-modal-head">
          <div>
            <h3>Add user</h3>
            <p className="muted">They sign in with this email and password</p>
          </div>
          <button type="button" className="us-close no-phone" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
        </div>
        <div className="us-modal-body">
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Full name" data-error="Enter the person's name" /></label>
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="name@example.com" data-error="Enter an email address" /></label>
          <label>Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} data-error="Enter a password"
                   autoComplete="new-password" />
            <span className="us-help">At least 8 characters</span>
          </label>
          <div className="us-field">
            <span>Role</span>
            <div className="us-roles">
              {roles.map(([code, label, note]) => (
                <button type="button" key={code} className={`us-role ${role === code ? "on" : ""}`}
                        aria-pressed={role === code} onClick={() => setRole(code)}>
                  <strong>{label}</strong>{note && <span>{note}</span>}
                </button>
              ))}
            </div>
          </div>
          <ErrorBox error={error} />
        </div>
        <div className="us-modal-foot">
          <button type="button" className="us-outline" onClick={onClose}>Cancel</button>
          <ActionButton type="submit" className="us-fill" disabled={busy}>{busy ? "Creating…" : "Create user"}</ActionButton>
        </div>
      </form>
    </div>
  );
}

// Which heading a permission is listed under in the panel.
const GROUPS: [string, (code: string) => boolean][] = [
  ["Rooms", (c) => c.startsWith("dashboard.") || c.startsWith("room.") || c === "inventory.manage"],
  ["Guests & stays", (c) => c.startsWith("guest.") || c.startsWith("stay.")],
  ["Bills & payments", (c) => c.startsWith("folio.") || c.startsWith("payment.")],
  ["Cashbook & reports", (c) => c.startsWith("cashbook.") || c.startsWith("register.")],
  ["Administration", () => true],
];

/* ---- How this works ----
   PermissionsPanel: per-user permission overrides (DL-R05), as a panel from the right.
   - Top: the user's initial, "Permissions · <name>", the role tag and email, and a summary line:
     how many of all actions the role allows, and how many overrides are set now.
   - The actions are listed in groups (Rooms, Guests & stays, Bills & payments, Cashbook & reports,
     Administration). Each row: the description and code, what the role gives (Yes / No), and a
     Grant | Deny switch showing what this person actually gets (owner, 2026-12-05). Picking what
     the role already gives removes the override (back to the default); picking the other side
     saves a grant or a deny.
   - Bottom: an optional reason, Cancel and Save. Save sends every grant and deny (PUT overrides),
     exactly as before.
   ---- end ---- */
function PermissionsPanel({ user, onClose }: { user: User; onClose: () => void }) {
  const { data: detail } = useLoad(() => api.get<UserDetail>(`/users/${user.id}`), [user.id]);
  const { data: catalogue } = useLoad(() => api.get<PermissionInfo[]>("/users/permission-catalogue"));
  const [choices, setChoices] = useState<Record<string, "default" | "grant" | "deny"> | null>(null);
  const [reason, setReason] = useState("");
  const current = choices ?? Object.fromEntries((detail?.overrides ?? []).map((o) => [o.permission_code, o.effect]));
  const { busy, error, submit } = useSubmit(() => api.put(`/users/${user.id}/overrides`, {
    overrides: Object.entries(current)
      .filter(([, effect]) => effect !== "default")
      .map(([permission_code, effect]) => ({ permission_code, effect, reason: reason || null })),
  }), onClose);

  const set = (code: string, value: "default" | "grant" | "deny") => setChoices({ ...current, [code]: value });
  const list = catalogue ?? [];
  const allowed = list.filter((p) => p.roles.includes(user.role_code)).length;
  const overrides = Object.values(current).filter((v) => v !== "default").length;
  const groupOf = (code: string) => GROUPS.find(([, test]) => test(code))![0];

  return (
    <div className="us-drawer-backdrop m-sheet-backdrop" onClick={onClose}>
      <form className="us-drawer m-sheet" role="dialog" aria-label={`Permissions for ${user.name}`}
            onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        {/* Phone (owner, 2026-12-06): a sheet from the bottom, like Add user: handle, title, close,
            then a card with the user. */}
        <div className="usm-perm-head m-only">
          <SheetHandle onClose={onClose} />
          <div className="us-modal-head usm-sheet-head">
            <h3>Permissions</h3>
          </div>
          <div className="usm-perm-user">
            <div className="usm-top">
              <span className="us-avatar big">{user.name.charAt(0).toUpperCase()}</span>
              <span className="usm-who"><strong>{user.name}</strong><span className="muted">{user.email}</span></span>
            </div>
            <div className="usm-tags">
              <span className="us-tag">{roleName(user.role_code)}</span>
              <span className="muted">Allows <strong>{allowed}</strong> of {list.length} · <strong>{overrides}</strong> overrides</span>
            </div>
          </div>
        </div>
        <div className="us-drawer-head no-phone">
          <span className="us-avatar big">{user.name.charAt(0).toUpperCase()}</span>
          <div className="us-drawer-title">
            <h3>Permissions · {user.name}</h3>
            <div><span className="us-tag">{roleName(user.role_code)}</span> <span className="muted">{user.email}</span></div>
          </div>
          <button type="button" className="us-close" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
        </div>
        <p className="us-summary muted no-phone">
          The {roleName(user.role_code)} role allows <strong>{allowed}</strong> of {list.length} actions.
          {" "}Overrides: <strong>{overrides}</strong>
        </p>

        <div className="us-drawer-body">
          {!detail || !catalogue ? <Loading /> : GROUPS.map(([group]) => {
            const items = list.filter((p) => groupOf(p.code) === group);
            if (items.length === 0) return null;
            return (
              <section key={group} className="us-group">
                <div className="us-group-head"><span>{group}</span><span>Role gives · Setting</span></div>
                <div className="us-group-list">
                  {items.map((p) => {
                    const fromRole = p.roles.includes(user.role_code);
                    const value = current[p.code] ?? "default";
                    // What this person ends up with: the role's answer unless overridden.
                    const allowedNow = value === "default" ? fromRole : value === "grant";
                    // Choosing what the role already gives = back to the default (no override saved).
                    const pick = (allow: boolean) => set(p.code, allow === fromRole ? "default" : allow ? "grant" : "deny");
                    return (
                      <div key={p.code} className="us-perm">
                        <div className="us-perm-text">
                          <span>{p.description}</span>
                          <code>{p.code}</code>
                        </div>
                        <span className="us-gives-wrap">
                          <small className="m-only">Role gives</small>
                          <span className={`us-gives ${fromRole ? "yes" : ""}`}>{fromRole ? "Yes" : "No"}</span>
                        </span>
                        <div className="us-switch" role="group" aria-label={p.description}>
                          <button type="button" className={allowedNow ? "on" : ""} aria-pressed={allowedNow}
                                  onClick={() => pick(true)}>Grant</button>
                          <button type="button" className={!allowedNow ? "on deny" : ""} aria-pressed={!allowedNow}
                                  onClick={() => pick(false)}>Deny</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        <div className="us-drawer-foot">
          <label>Reason (optional)
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you changing these?" />
          </label>
          <ErrorBox error={error} />
          <div className="row end">
            <button type="button" className="us-outline" onClick={onClose}>Cancel</button>
            <ActionButton type="submit" className="us-fill" disabled={busy || !detail}>{busy ? "Saving…" : "Save"}</ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}
