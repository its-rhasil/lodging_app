import { useState } from "react";
import { api } from "../../api";
import type { Room, RoomType } from "../../types";
import { ActionButton, ErrorBox, FormModal, Loading } from "../../ui";
import { useLoad } from "../../useLoad";
import { EditIcon, InfoIcon, PlusIcon, WrenchIcon } from "../../icons";
import { SetupPhoneHead } from "../../PhoneHeader";
import { useIsMobile } from "../../useIsMobile";

// The floor from the room number, as on the Rooms page: 201 -> 2, 1205 -> 12; other numbers: none.
function floorOf(roomNumber: string): number | null {
  const digits = roomNumber.trim();
  return /^\d{3,}$/.test(digits) ? Number(digits.slice(0, -2)) : null;
}

export function RoomsPage() {
  const { data: rooms, error, reload } = useLoad(() => api.get<Room[]>("/rooms"));
  const { data: types } = useLoad(() => api.get<RoomType[]>("/room-types"));
  const [editing, setEditing] = useState<Room | "new" | null>(null);
  const mobile = useIsMobile();

  if (!rooms || !types) return error ? <ErrorBox error={error} /> : <Loading />;
  const floors = new Set(rooms.map((r) => floorOf(r.room_number)).filter((f) => f !== null)).size;

  const subtitle = `${rooms.length} room${rooms.length === 1 ? "" : "s"}${floors > 0 ? ` on ${floors} floor${floors === 1 ? "" : "s"}` : ""}`;
  const dialog = editing && <RoomDialog room={editing === "new" ? null : editing} types={types}
                                        onClose={() => { setEditing(null); reload(); }} />;

  /* ---- How this works ----
     Phone (mobile design, 2026-12-06): title + user initial and "N rooms on M floors", then the rooms
     grouped by floor ("FLOOR 1 · 8 ROOMS"; Ground floor first, "No floor" last), each group one
     card of rows: the number in a box tinted by status, the type, the status with its dot and
     Active / Inactive, and a pencil to edit. "+ Add room" stays fixed at the bottom.
     ---- end ---- */
  if (mobile) {
    const groups = new Map<string, { label: string; rank: number; list: Room[] }>();
    for (const r of rooms) {
      const f = floorOf(r.room_number);
      const key = f === null ? "none" : String(f);
      const label = f === null ? "No floor" : f === 0 ? "Ground floor" : `Floor ${f}`;
      const group = groups.get(key) ?? { label, rank: f ?? Infinity, list: [] };
      group.list.push(r);
      groups.set(key, group);
    }
    return (
      <div className="setup-page su-mobile">
        <SetupPhoneHead title="Rooms" subtitle={subtitle} />
        {types.length === 0 && <p className="su-info"><InfoIcon size={16} /> Add a room type first.</p>}
        {[...groups.values()].sort((a, b) => a.rank - b.rank).map((g) => (
          <section key={g.label}>
            <div className="srm-head">{g.label} · {g.list.length} room{g.list.length === 1 ? "" : "s"}</div>
            <div className="srm-list">
              {g.list.map((r) => (
                <div key={r.id} className={`srm-row ${r.status}`}>
                  <span className="rr-num srm-num">{r.room_number}</span>
                  <span className="srm-main">
                    <strong>{r.room_type_name}</strong>
                    <span className="srm-status">
                      <span className="srm-state">
                        {r.status === "maintenance" ? <WrenchIcon size={11} /> : <span className="dot" />}
                        {r.status.charAt(0).toUpperCase() + r.status.slice(1)}
                      </span>
                      <span className="muted"> · {r.is_active ? "Active" : "Inactive"}</span>
                    </span>
                  </span>
                  <button className="srm-edit" onClick={() => setEditing(r)} aria-label={`Edit room ${r.room_number}`}>
                    <EditIcon size={16} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ))}
        <div className="m-bottom-bar">
          <ActionButton className="su-fill" onClick={() => setEditing("new")} disabled={types.length === 0}>
            <PlusIcon size={18} /> Add room
          </ActionButton>
        </div>
        {dialog}
      </div>
    );
  }

  /* ---- How this works ----
     Setup → Rooms (redesign, 2026-12-05): heading with "N rooms on M floors" (the floor is read from
     the room number, as on the Rooms page), "+ Add room", then the table: number (bold), type,
     status as a coloured tag with a dot, active Yes / No, and Edit.
     ---- end ---- */
  return (
    <div className="setup-page">
      <div className="su-head">
        <div>
          <h1>Rooms</h1>
          <p className="muted">{subtitle}</p>
        </div>
        <ActionButton className="su-fill" onClick={() => setEditing("new")} disabled={types.length === 0}><PlusIcon size={16} /> Add room</ActionButton>
      </div>
      {types.length === 0 && <p className="su-info"><InfoIcon size={16} /> Add a room type first.</p>}
      <div className="table-wrap su-table">
        <table>
          <thead><tr><th>Number</th><th>Type</th><th>Status</th><th>Active</th><th /></tr></thead>
          <tbody>
            {rooms.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.room_number}</strong></td>
                <td>{r.room_type_name}</td>
                <td>
                  <span className={`su-room-status ${r.status}`}>
                    {r.status === "maintenance" ? <WrenchIcon size={11} /> : <span className="dot" />}
                    {r.status.charAt(0).toUpperCase() + r.status.slice(1)}
                  </span>
                </td>
                <td>{r.is_active ? "Yes" : "No"}</td>
                <td className="num"><button className="link" onClick={() => setEditing(r)}><EditIcon size={14} /> Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog}
    </div>
  );
}

function RoomDialog({ room, types, onClose }: { room: Room | null; types: RoomType[]; onClose: () => void }) {
  const [number, setNumber] = useState(room?.room_number ?? "");
  const [typeId, setTypeId] = useState(String(room?.room_type_id ?? types.find((t) => t.is_active)?.id ?? ""));
  const [active, setActive] = useState(room?.is_active ?? true);
  return (
    <FormModal title={room ? `Edit room ${room.room_number}` : "New room"} submitLabel="Save" onClose={onClose}
               onSubmit={() => room
                 ? api.patch(`/rooms/${room.id}`, { room_number: number, room_type_id: Number(typeId), is_active: active })
                 : api.post("/rooms", { room_number: number, room_type_id: Number(typeId) })}>
      <label>Room number<input value={number} onChange={(e) => setNumber(e.target.value)} required autoFocus maxLength={20} placeholder="e.g., 101" data-error="Enter a room number" /></label>
      <label>Type
        <select value={typeId} onChange={(e) => setTypeId(e.target.value)} required data-error="Choose a room type">
          {types.filter((t) => t.is_active || t.id === room?.room_type_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      {room && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active (shown on the room grid)</label>}
    </FormModal>
  );
}
