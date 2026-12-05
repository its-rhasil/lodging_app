import { useState } from "react";
import { api } from "../../api";
import type { StayPlan } from "../../types";
import { ActionButton, ConfirmModal, ErrorBox, FormModal, Loading, Stepper } from "../../ui";
import { useLoad } from "../../useLoad";
import { EditIcon, InfoIcon, PlusIcon } from "../../icons";
import { SetupPhoneHead } from "../../PhoneHeader";
import { useIsMobile } from "../../useIsMobile";

type Dialog = { kind: "edit"; plan: StayPlan | null } | { kind: "toggle"; plan: StayPlan } | { kind: "delete"; plan: StayPlan };

export function PlansPage() {
  const { data, error, reload } = useLoad(() => api.get<StayPlan[]>("/stay-plans"));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => { setDialog(null); reload(); };
  const mobile = useIsMobile();

  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;

  /* ---- How this works ----
     Stay plans (redesign, 2026-12-05): heading, "+ Add plan", an info note on how periods are
     charged, then the table: name (Full day carries a "Daily · always present" tag), period, grace,
     status as a tag, and Edit / Deactivate (or Activate) / Delete. Full day can only be edited.
     ---- end ---- */
  const dialogs = (
    <>
      {dialog?.kind === "edit" && <PlanDialog plan={dialog.plan} onClose={close} />}
      {dialog?.kind === "toggle" && (
        <ConfirmModal
          title={`${dialog.plan.is_active ? "Deactivate" : "Activate"} ${dialog.plan.name}?`}
          message={dialog.plan.is_active
            ? "It won't be offered at check-in. Guests already on it are not affected."
            : "It will be offered again at check-in for rooms that have a price for it."}
          confirmLabel={dialog.plan.is_active ? "Deactivate" : "Activate"}
          onConfirm={() => api.patch(`/stay-plans/${dialog.plan.id}`, { is_active: !dialog.plan.is_active })}
          onClose={close} />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmModal
          title={`Delete ${dialog.plan.name}?`} danger confirmLabel="Delete"
          message="Its prices are removed from every room type. A plan guests have already stayed on can't be deleted; deactivate it instead."
          onConfirm={() => api.delete(`/stay-plans/${dialog.plan.id}`)}
          onClose={close} />
      )}
    </>
  );

  /* ---- How this works ----
     Phone (mobile design, 2026-12-06): title + user initial, the info note, then one card per plan:
     name (Full day with its "Daily · always present" tag) and status, Period and Grace, and below a
     line Edit / Deactivate (or Activate) / Delete. "+ Add plan" stays fixed at the bottom.
     ---- end ---- */
  if (mobile) {
    return (
      <div className="setup-page su-mobile">
        <SetupPhoneHead title="Stay plans" />
        <div className="su-info">
          <InfoIcon size={16} />
          Full day is always present; Fresh-up, Hourly and others are optional. Each period is charged once its time plus the grace has passed.
        </div>
        {data.map((p) => (
          <div key={p.id} className="sum-card">
            <div className="sum-card-top">
              <strong>{p.name}</strong>
              {p.is_daily && <span className="su-chip">Daily · always present</span>}
              <span className={`su-status ${p.is_active ? "on" : ""}`}>{p.is_active ? "Active" : "Inactive"}</span>
            </div>
            <div className="sum-facts">
              <span><small>Period</small><strong>{p.period_hours} h</strong></span>
              <span><small>Grace</small><strong>{p.grace_minutes} min</strong></span>
            </div>
            <div className="sum-actions">
              <button className="link" onClick={() => setDialog({ kind: "edit", plan: p })}><EditIcon size={15} /> Edit</button>
              {!p.is_daily && (
                <>
                  <ActionButton className="link sum-plain" onClick={() => setDialog({ kind: "toggle", plan: p })}>
                    {p.is_active ? "Deactivate" : "Activate"}
                  </ActionButton>
                  <ActionButton className="link su-danger sum-right" onClick={() => setDialog({ kind: "delete", plan: p })}>Delete</ActionButton>
                </>
              )}
            </div>
          </div>
        ))}
        <div className="m-bottom-bar">
          <ActionButton className="su-fill" onClick={() => setDialog({ kind: "edit", plan: null })}><PlusIcon size={18} /> Add plan</ActionButton>
        </div>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="setup-page">
      <div className="su-head">
        <div>
          <h1>Stay plans</h1>
          <p className="muted">What the lodge sells</p>
        </div>
        <ActionButton className="su-fill" onClick={() => setDialog({ kind: "edit", plan: null })}><PlusIcon size={16} /> Add plan</ActionButton>
      </div>
      <div className="su-info">
        <InfoIcon size={16} />
        Full day is always present; Fresh-up, Hourly and others are optional. Each period is charged once its time plus the grace has passed.
      </div>
      <div className="table-wrap su-table">
        <table>
          <thead><tr><th>Name</th><th>Period</th><th>Grace</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.name}</strong>{p.is_daily && <span className="su-chip">Daily · always present</span>}</td>
                <td>{p.period_hours} h</td>
                <td>{p.grace_minutes} min</td>
                <td><span className={`su-status ${p.is_active ? "on" : ""}`}>{p.is_active ? "Active" : "Inactive"}</span></td>
                <td className="num">
                  <span className="su-actions">
                    <button className="link" onClick={() => setDialog({ kind: "edit", plan: p })}><EditIcon size={14} /> Edit</button>
                    {!p.is_daily && (
                      <>
                        <ActionButton className="link" onClick={() => setDialog({ kind: "toggle", plan: p })}>
                          {p.is_active ? "Deactivate" : "Activate"}
                        </ActionButton>
                        <ActionButton className="link su-danger" onClick={() => setDialog({ kind: "delete", plan: p })}>Delete</ActionButton>
                      </>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {dialogs}
    </div>
  );
}

/* ---- How this works ----
   New / Edit stay plan (owner's design, 2026-12-06): Name, then Period (hours) and Grace (minutes)
   side by side as − number + steppers (period 1–24 by 1 hour, grace 0–240 by 5 minutes; the number
   can also be typed), the note, then Cancel / Save. Full day's period is fixed at 24 hours.
   ---- end ---- */
function PlanDialog({ plan, onClose }: { plan: StayPlan | null; onClose: () => void }) {
  const [name, setName] = useState(plan?.name ?? "");
  const [hours, setHours] = useState(String(plan?.period_hours ?? 2));
  const [grace, setGrace] = useState(String(plan?.grace_minutes ?? 15));
  const body = { name, period_hours: Number(hours), grace_minutes: Number(grace) };
  return (
    <FormModal title={plan ? "Edit stay plan" : "New stay plan"} submitLabel="Save" onClose={onClose}
               onSubmit={() => plan ? api.patch(`/stay-plans/${plan.id}`, body) : api.post("/stay-plans", body)}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="e.g., Quick 2-Hour Stay" data-error="Enter a stay plan name" /></label>
      <div className="dlg-two">
        <label>Period (hours)
          <Stepper value={hours} onChange={setHours} min={1} max={24} label="period hours" disabled={plan?.is_daily} />
        </label>
        <label>Grace (minutes)
          <Stepper value={grace} onChange={setGrace} min={0} max={240} step={5} label="grace minutes" />
        </label>
      </div>
      <p>Changes apply to new check-ins only; guests already in keep their plan's times.</p>
    </FormModal>
  );
}
