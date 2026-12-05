import { useState, type FormEvent } from "react";
import { api } from "../../api";
import { money } from "../../format";
import { CloseIcon, EditIcon, InfoIcon, PlusIcon } from "../../icons";
import { SetupPhoneHead } from "../../PhoneHeader";
import { useSession } from "../../session";
import { useIsMobile } from "../../useIsMobile";
import { SheetHandle } from "../../SheetHandle";
import type { RoomType, StayPlan } from "../../types";
import { ActionButton, ErrorBox, Loading } from "../../ui";
import { useLoad } from "../../useLoad";

/* ---- How this works ----
   Room types & rates (redesign, 2026-12-05): heading with the number of room types,
   "+ Add room type", then one card per type (two per row on a laptop): name, "Up to N guests",
   Active / Inactive tag, Edit, and a table of prices: one row per plan, one column per number of
   guests ("—" where the plan isn't offered). Plans shown: the active ones, plus any inactive plan
   this type still has prices for.
   ---- end ---- */
export function RoomTypesPage() {
  const { data: types, error, reload } = useLoad(() => api.get<RoomType[]>("/room-types"));
  const { data: plans } = useLoad(() => api.get<StayPlan[]>("/stay-plans"));
  const [editing, setEditing] = useState<RoomType | "new" | null>(null);
  const mobile = useIsMobile();

  if (!types || !plans) return error ? <ErrorBox error={error} /> : <Loading />;
  const subtitle = `${types.length} room type${types.length === 1 ? "" : "s"} · price per plan and number of guests`;

  /* ---- How this works ----
     Phone (mobile design, 2026-12-06): "‹ Setup" header, the same cards one per row with a square
     pencil button, "+ Add room type" fixed at the bottom. A price table wider than the phone (many
     guests) can be swiped sideways inside its card.
     ---- end ---- */
  return (
    <div className={`setup-page ${mobile ? "rt-mobile" : ""}`}>
      {mobile ? <SetupPhoneHead title="Room types & rates" subtitle={subtitle} /> : (
        <div className="su-head">
          <div>
            <h1>Room types &amp; rates</h1>
            <p className="muted">{subtitle}</p>
          </div>
          <ActionButton className="su-fill" onClick={() => setEditing("new")}><PlusIcon size={16} /> Add room type</ActionButton>
        </div>
      )}
      <div className="rt-grid">
        {types.map((t) => {
          const shownPlans = plans.filter((p) => p.is_active || t.rates.some((r) => r.stay_plan_id === p.id));
          const price = (planId: number, occupancy: number) =>
            t.rates.find((r) => r.stay_plan_id === planId && r.occupancy === occupancy)?.price;
          return (
            <div key={t.id} className="su-card">
              <div className="rt-card-head">
                <div>
                  <h2>{t.name}</h2>
                  <span className="muted">
                    Up to {t.capacity} guest{t.capacity === 1 ? "" : "s"}
                    <span className={`su-status ${t.is_active ? "on" : ""}`}>{t.is_active ? "Active" : "Inactive"}</span>
                  </span>
                </div>
                {mobile
                  ? <button className="su-square-edit" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}><EditIcon size={16} /></button>
                  : <button className="su-outline" onClick={() => setEditing(t)}><EditIcon size={14} /> Edit</button>}
              </div>
              <div className="table-wrap rt-rates">
                <table>
                  <thead>
                    <tr>
                      <th>Plan</th>
                      {Array.from({ length: t.capacity }, (_, i) => <th key={i} className="num">{i + 1} guest{i ? "s" : ""}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {shownPlans.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.name}</strong></td>
                        {Array.from({ length: t.capacity }, (_, i) => {
                          const value = price(p.id, i + 1);
                          return <td key={i} className={`num ${value ? "" : "none"}`}>{value ? money(value) : "—"}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
      {mobile && (
        <div className="m-bottom-bar">
          <ActionButton className="su-fill" onClick={() => setEditing("new")}><PlusIcon size={18} /> Add room type</ActionButton>
        </div>
      )}
      {editing && <RoomTypeDialog type={editing === "new" ? null : editing} plans={plans}
                                  onClose={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

/* ---- How this works ----
   RoomTypeDialog: add or edit a room type (same request as before, new look).
   - Top row: name, max guests and (when editing) Active.
   - Rates: one row per plan, one price box (the lodge's currency) per number of guests. Full day (marked *) must be filled for
     every number of guests; other plans may stay blank ("Not offered").
   - Lowering max guests drops the prices for the higher numbers when saving.
   - The dialog keeps its size; each price box keeps room for the amount, and with many guests the
     price grid scrolls sideways (owner, 2026-12-05). The boxes have no up/down arrows.
   ---- end ---- */
function RoomTypeDialog({ type, plans, onClose }: { type: RoomType | null; plans: StayPlan[]; onClose: () => void }) {
  const [name, setName] = useState(type?.name ?? "");
  // Kept as typed text, so the box can be emptied while typing (owner, 2026-12-05: no forced 0 / "05").
  const [capacityText, setCapacityText] = useState(String(type?.capacity ?? 2));
  const capacity = Number(capacityText) || 0;
  const [active, setActive] = useState(type?.is_active ?? true);
  const [prices, setPrices] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const r of type?.rates ?? []) initial[`${r.stay_plan_id}:${r.occupancy}`] = r.price;
    return initial;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const visiblePlans = plans.filter((p) => p.is_active || type?.rates.some((r) => r.stay_plan_id === p.id));
  const columns = Math.max(1, Math.min(capacity || 1, 50));
  const mobile = useIsMobile();

  const rates = () => Object.entries(prices)
    .filter(([key, price]) => price !== "" && Number(key.split(":")[1]) <= capacity)
    .map(([key, price]) => {
      const [planId, occupancy] = key.split(":").map(Number);
      return { stay_plan_id: planId, occupancy, price };
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (type) await api.patch(`/room-types/${type.id}`, { name, capacity, is_active: active, rates: rates() });
      else await api.post("/room-types", { name, capacity, rates: rates() });
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop m-sheet-backdrop" onClick={onClose}>
      <form className="su-modal m-sheet" role="dialog" aria-label={type ? `Edit ${type.name}` : "New room type"}
            onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="m-only"><SheetHandle onClose={onClose} /></div>
        <div className="su-modal-head">
          <h3>{type ? `Edit ${type.name}` : "New room type"}</h3>
          <button type="button" className="su-close no-phone" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
        </div>
        <div className="su-modal-body">
          <div className="rt-top">
            <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus data-error="Enter a room type name" /></label>
            <label>Max guests
              <input type="number" min={1} max={50} value={capacityText} onChange={(e) => setCapacityText(e.target.value)} required data-error="Enter how many guests fit" />
            </label>
            {type && !mobile && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active</label>}
          </div>
          {type && mobile && (
            <label className="rt-toggle">
              Active
              <input type="checkbox" role="switch" checked={active} onChange={(e) => setActive(e.target.checked)} />
            </label>
          )}
          {mobile ? (
            /* Phone (owner, 2026-12-06): one block per plan; its price boxes sit 3 per row and wrap
               onto more rows for more guests, so nothing scrolls sideways. */
            <div className="rtm-rates">
              <span className="rtm-label">Rates</span>
              {visiblePlans.map((p) => {
                const empty = Array.from({ length: columns }, (_, i) => prices[`${p.id}:${i + 1}`] ?? "").every((v) => v === "");
                return (
                  <div key={p.id} className="rtm-plan">
                    <span className="rt-plan">
                      {p.name}{p.is_daily && <em> *</em>}{!p.is_daily && empty && <span className="muted"> · not offered</span>}
                    </span>
                    <div className="rtm-boxes">
                      {Array.from({ length: columns }, (_, i) => (
                        <label key={i} className="rtm-box">
                          <small>{i + 1} guest{i ? "s" : ""}</small>
                          <PriceInput plan={p} occupancy={i + 1} prices={prices}
                                      onChange={(key, value) => setPrices({ ...prices, [key]: value })} />
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
          <div>
            <label>Rates</label>
            {/* Each price box is at least 100px wide; with many guests the grid scrolls sideways. */}
            <div className="rt-grid-scroll">
            <div className="rt-grid-form" style={{ gridTemplateColumns: `90px repeat(${columns}, minmax(100px, 1fr))` }}>
              <span />
              {Array.from({ length: columns }, (_, i) => <span key={i} className="rt-col">{i + 1} guest{i ? "s" : ""}</span>)}
              {visiblePlans.map((p) => (
                <PlanRow key={p.id} plan={p} columns={columns} prices={prices}
                         onChange={(key, value) => setPrices({ ...prices, [key]: value })} />
              ))}
            </div>
            </div>
          </div>
          )}
          <div className="su-info">
            <InfoIcon size={16} />
            * Full day needs a price for every number of guests. Leave other plans blank if the room doesn't offer them.
          </div>
          <ErrorBox error={error} />
        </div>
        <div className="su-modal-foot">
          <button type="button" className="su-outline" onClick={onClose}>Cancel</button>
          <ActionButton type="submit" className="su-fill" disabled={busy}>{busy ? "Saving…" : "Save"}</ActionButton>
        </div>
      </form>
    </div>
  );
}

function PlanRow({ plan, columns, prices, onChange }: {
  plan: StayPlan; columns: number; prices: Record<string, string>; onChange: (key: string, value: string) => void;
}) {
  return (
    <>
      <span className="rt-plan">{plan.name}{plan.is_daily && <em> *</em>}</span>
      {Array.from({ length: columns }, (_, i) => (
        <PriceInput key={i} plan={plan} occupancy={i + 1} prices={prices} onChange={onChange} emptyText="Not offered" />
      ))}
    </>
  );
}

// One price box (currency sign + amount) for a plan and number of guests; laptop grid and phone.
function PriceInput({ plan, occupancy, prices, onChange, emptyText = "—" }: {
  plan: StayPlan; occupancy: number; prices: Record<string, string>; onChange: (key: string, value: string) => void;
  emptyText?: string; // what an empty box of an optional plan shows ("Not offered" on laptop, "—" on phone)
}) {
  // The lodge's currency symbol (₹ for INR), from Setup → Settings.
  const { settings } = useSession();
  const symbol = new Intl.NumberFormat("en-IN", { style: "currency", currency: settings?.currency ?? "INR" })
    .formatToParts(0).find((part) => part.type === "currency")?.value ?? "";
  const key = `${plan.id}:${occupancy}`;
  return (
    <span className="rt-price" data-field>
      <span>{symbol}</span>
      <input type="number" inputMode="decimal" min="0.01" step="0.01" value={prices[key] ?? ""} required={plan.is_daily}
             data-error={`Enter the ${plan.name} price for ${occupancy} guest${occupancy === 1 ? "" : "s"}`}
             placeholder={plan.is_daily ? "" : emptyText} aria-label={`${plan.name}, ${occupancy} guest(s)`}
             onChange={(e) => onChange(key, e.target.value)} />
    </span>
  );
}
