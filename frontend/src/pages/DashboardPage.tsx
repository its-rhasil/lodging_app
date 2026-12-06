import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, errorText } from "../api";
import { balanceClass, dateTime, dayLabel, money } from "../format";
import { CheckIcon, ChevronRightIcon, ClockIcon, RefreshIcon, RefundIcon, WrenchIcon } from "../icons";
import { useSession } from "../session";
import type { Dashboard, RoomCard } from "../types";
import { ActionButton, ErrorBox, Loading } from "../ui";
import { PhoneHeader } from "../PhoneHeader";
import { useIsMobile } from "../useIsMobile";
import { useLoad } from "../useLoad";

type Filter = "all" | RoomCard["status"];

// Grouping (owner, 2026-11-18). The choice is remembered on this device.
type GroupBy = "none" | "type" | "floor";
const GROUP_OPTIONS: [GroupBy, string][] = [["none", "None"], ["type", "Room type"], ["floor", "Floor"]];
const GROUP_KEY = "roomsGroupBy";

function savedGroupBy(): GroupBy {
  try {
    const value = localStorage.getItem(GROUP_KEY);
    if (GROUP_OPTIONS.some(([key]) => key === value)) return value as GroupBy;
  } catch {
    // storage unavailable: no grouping
  }
  return "none";
}

// The floor comes from the room number (no floor field in the beta): the number without its
// last two digits, so 201 -> 2, 305 -> 3, 1205 -> 12, 005 -> 0 (ground). Numbers that don't
// follow this (letters such as "A-12", or fewer than 3 digits) have no floor.
function floorOf(roomNumber: string): number | null {
  const digits = roomNumber.trim();
  if (!/^\d{3,}$/.test(digits)) return null;
  return Number(digits.slice(0, -2));
}

type Group = { key: string; label: string; rooms: RoomCard[] };

function groupRooms(rooms: RoomCard[], by: GroupBy): Group[] {
  if (by === "none") return [{ key: "all", label: "", rooms }];

  const groups = new Map<string, Group>();
  const add = (key: string, label: string, room: RoomCard) => {
    const group = groups.get(key) ?? { key, label, rooms: [] };
    group.rooms.push(room);
    groups.set(key, group);
  };
  for (const room of rooms) {
    if (by === "type") {
      add(room.room_type_name, room.room_type_name, room);
    } else {
      const floor = floorOf(room.room_number);
      if (floor === null) add("none", "No floor", room);
      else add(String(floor), floor === 0 ? "Ground floor" : `Floor ${floor}`, room);
    }
  }

  const list = [...groups.values()];
  if (by === "type") list.sort((a, b) => a.label.localeCompare(b.label));
  if (by === "floor") {
    const rank = (g: Group) => (g.key === "none" ? Infinity : Number(g.key));  // "No floor" last
    list.sort((a, b) => rank(a) - rank(b));
  }
  return list;
}

export function DashboardPage() {
  const { data, error, reload } = useLoad(() => api.get<Dashboard>("/dashboard"));
  const [filter, setFilter] = useState<Filter>("all");
  const [groupBy, setGroupByState] = useState<GroupBy>(savedGroupBy);
  const mobile = useIsMobile();

  const setGroupBy = (value: GroupBy) => {
    setGroupByState(value);
    try {
      localStorage.setItem(GROUP_KEY, value);
    } catch {
      // not saved: still applies for this visit
    }
  };

  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  const s = data.summary;
  const Card = mobile ? RoomRow : RoomTile;
  const shown = filter === "all" ? data.rooms : data.rooms.filter((r) => r.status === filter);
  const groups = groupRooms(shown, groupBy);
  const chips: [Filter, string, number][] = [
    ["all", "All", s.total_rooms],
    ["available", "Available", s.available],
    ["occupied", "Occupied", s.occupied],
    ["cleaning", "Cleaning", s.cleaning],
    ["maintenance", "Maintenance", s.maintenance],
  ];

  /* ---- How this works ----
     Rooms page (redesign, 2026-12-05), laptop layout:
     - Heading: "Rooms", below it the number of rooms and today's date (lodge timezone). On the
       right, the red pending-balances button (only when someone owes; opens Pending balances) and
       Refresh.
     - Filter chips (All / Available / Occupied / Cleaning / Maintenance, each with its count and a
       coloured dot) show only the rooms in that status. "Group by" (None / Room type / Floor) is a
       segmented switch, remembered on this device as before.
     - The cards: see RoomTile below.
     ---- end ---- */
  return (
    <div className="rooms-page">
      {mobile && (
        /* Phone header (mobile design, 2026-12-05): app name, title, Refresh and the user button
           (opens the menu panel: Setup, theme, Log out), then the pending-balances card. */
        <>
          <PhoneHeader title="Rooms">
            <button className="m-round" onClick={reload} aria-label="Refresh"><RefreshIcon size={18} /></button>
          </PhoneHeader>
          {s.pending_balances_count > 0 && (
            <Link className="m-pending" to="/pending">
              <span>
                <strong>{s.pending_balances_count} pending balance{s.pending_balances_count === 1 ? "" : "s"}</strong>
                <small>Checked-out guests who still owe</small>
              </span>
              <strong className="m-pending-amount">{money(s.pending_balances_total)}</strong>
              <ChevronRightIcon size={16} />
            </Link>
          )}
        </>
      )}
      <div className="page-head">
        <div>
          <h1>Rooms</h1>
          <p className="muted">{s.total_rooms} rooms · {dayLabel()}</p>
        </div>
        <div className="row">
          {s.pending_balances_count > 0 && (
            <Link className="pending-btn" to="/pending">
              {s.pending_balances_count} pending balance{s.pending_balances_count === 1 ? "" : "s"}
              <strong>{money(s.pending_balances_total)}</strong>
              <ChevronRightIcon size={16} />
            </Link>
          )}
          <button className="secondary icon-text" onClick={reload}><RefreshIcon size={16} /> Refresh</button>
        </div>
      </div>

      <div className="toolbar">
        <div className="chips">
          {chips.map(([key, label, count]) => (
            <button key={key} className={`chip ${key} ${filter === key ? "on" : ""}`}
                    onClick={() => setFilter(key)} aria-pressed={filter === key}>
              {key !== "all" && <span className="dot" />}
              {label} <strong>{count}</strong>
            </button>
          ))}
        </div>
        <div className="row">
          <span className="muted">Group by</span>
          <div className="segmented" role="group" aria-label="Group by">
            {GROUP_OPTIONS.map(([key, label]) => (
              <button key={key} className={groupBy === key ? "on" : ""} aria-pressed={groupBy === key}
                      onClick={() => setGroupBy(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <ErrorBox error={error} />
      {groups.map((group) => (
        <section key={`${groupBy}:${group.key}`} className="room-group">
          {groupBy !== "none" && <h2 className="group-head">{group.label}</h2>}
          <div className="rooms">
            {group.rooms.map((room) => <Card key={room.room_id} room={room} onChanged={reload} />)}
          </div>
        </section>
      ))}
      {data.rooms.length === 0 && <p className="muted">No rooms yet. Add them under Setup → Rooms.</p>}
      {data.rooms.length > 0 && shown.length === 0 && <p className="muted">No rooms are {filter}.</p>}
    </div>
  );
}

const STATUS_LABEL: Record<RoomCard["status"], string> = {
  available: "Available", occupied: "Occupied", cleaning: "Cleaning", maintenance: "Maintenance",
};

/* ---- How this works ----
   Checkout warning (owner, 2026-12-06), so the desk can remind the guest:
   - useNow: the current time, refreshed every 30 seconds while the card is on screen, so the
     warning appears and the minutes count down without pressing Refresh.
   - checkoutWarning: compares the expected checkout with now. Within the last hour -> "soon"
     with "45 min remaining"; at or past the time -> "overdue" with "Overdue by 20 min" (hours
     shown as "2 h 5 min"). More than an hour away, or no expected checkout -> no warning.
   ---- end ---- */
const SOON_MINUTES = 60;

function useNow(everyMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (everyMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

function minutesText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}

type CheckoutWarning = { kind: "soon" | "overdue"; text: string } | null;

function checkoutWarning(expectedAt: string | null | undefined, now: number): CheckoutWarning {
  if (!expectedAt) return null;
  const msLeft = new Date(expectedAt).getTime() - now;
  if (msLeft > SOON_MINUTES * 60000) return null;
  if (msLeft > 0) {
    const minutes = Math.max(1, Math.ceil(msLeft / 60000));
    return { kind: "soon", text: `${minutesText(minutes)} remaining` };
  }
  const minutesOver = Math.floor(-msLeft / 60000);
  if (minutesOver < 1) return { kind: "overdue", text: "Checkout time now" };
  return { kind: "overdue", text: `Overdue by ${minutesText(minutesOver)}` };
}

/* ---- How this works ----
   Room card (redesign, 2026-12-05). Every card is the same height.
   - Top: the room number in a tinted box coloured by status, and the status on the right (a dot,
     or a wrench for Maintenance). Below: the room type.
   - Occupied: the guest's name, "plan · In <check-in time>", and at the bottom right the balance
     with DUE (owes), CREDIT (paid in advance) or PAID. Clicking the card opens the stay.
   - Otherwise: one full-width main button (Check in on an available room; Ready on a cleaning or
     blocked room), and below it the other status buttons (Cleaning / Block, whichever the room
     isn't already) sharing one row. Buttons only show with their permission. If a status change
     fails, the error replaces that row.
   - Checkout warning (owner, 2026-12-06): within an hour of the expected checkout the card gets
     an orange border and tint, an orange "Checkout soon" pill in place of the status, and
     "45 min remaining" with a clock at the bottom left. Once the time is reached it turns red:
     an "Overdue" pill and "Overdue by 20 min".
   ---- end ---- */
/* ---- How this works ----
   useRoomActions: what a room's buttons do, shared by the laptop card and the phone row.
   - The main action: Check in on an available room (opens the check-in page; stay.check_in), or
     Ready on a cleaning or blocked room (sets it available; room.status.update).
   - setStatus changes the room's status and reloads the page; a failure is kept in `error`.
   - balanceTag: the balance states (owner's design): guest owes = DUE; lodge owes (overpaid) =
     ↺ REFUND; nothing owed = ✓ SETTLED.
   ---- end ---- */
function useRoomActions(room: RoomCard, onChanged: () => void) {
  const { can } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);

  const setStatus = async (status: string) => {
    setError(null);
    try {
      await api.patch(`/rooms/${room.room_id}/status`, { operational_status: status });
      onChanged();
    } catch (err) {
      setError(err);
    }
  };

  const canSetStatus = can("room.status.update");
  const primaryAction =
    room.status === "available"
      ? (can("stay.check_in") ? { text: "Check in", run: () => navigate(`/check-in/${room.room_id}`) } : null)
      : (canSetStatus ? { text: "Ready", run: () => setStatus("available") } : null);
  const balance = room.stay ? Number(room.stay.balance) : 0;
  const balanceTag = balance > 0 ? <>Due</>
    : balance < 0 ? <><RefundIcon size={11} /> Refund</>
    : <><CheckIcon size={11} /> Settled</>;
  const openStay = room.stay ? () => navigate(`/stays/${room.stay!.stay_id}`) : undefined;
  return { error, setStatus, canSetStatus, primaryAction, balance, balanceTag, openStay };
}

function RoomTile({ room, onChanged }: { room: RoomCard; onChanged: () => void }) {
  const { error, setStatus, canSetStatus, primaryAction, balance, balanceTag, openStay } = useRoomActions(room, onChanged);
  const stay = room.stay;
  const otherStatuses = (["cleaning", "maintenance"] as const).filter((s) => s !== room.status);
  const label = (status: string) => (status === "cleaning" ? "Cleaning" : "Block");
  const now = useNow(stay?.expected_checkout_at ? 30000 : null);
  const warning = checkoutWarning(stay?.expected_checkout_at, now);

  return (
    <div className={`room-card ${room.status} ${stay ? "clickable" : ""} ${warning ? `checkout-${warning.kind}` : ""}`}
         onClick={openStay}
         role={stay ? "link" : undefined}
         title={stay ? `Open ${stay.guest_name}'s stay` : undefined}>
      <div className="rc-top">
        <span className="rc-num">{room.room_number}</span>
        {warning ? (
          <span className="rc-pill">{warning.kind === "soon" ? "Checkout soon" : "Overdue"}</span>
        ) : (
          <span className="rc-status">
            {room.status === "maintenance" ? <WrenchIcon size={12} /> : <span className="dot" />}
            {STATUS_LABEL[room.status]}
          </span>
        )}
      </div>
      <span className="rc-type">{room.room_type_name}</span>

      {stay ? (
        <div className="rc-stay">
          <strong className="rc-guest" title={stay.guest_name}>{stay.guest_name}</strong>
          <span className="rc-meta ellipsis" title={`${stay.stay_plan_name} · checked in ${dateTime(stay.actual_check_in_at)}`}>
            {stay.stay_plan_name} · In {dateTime(stay.actual_check_in_at)}
          </span>
          <div className="rc-foot">
            {warning && (
              <span className="rc-left"><ClockIcon size={13} /> {warning.text}</span>
            )}
            <div className={`rc-balance ${balanceClass(stay.balance)}`}>
              <strong>{money(Math.abs(balance))}</strong>
              <span>{balanceTag}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="rc-actions">
          {primaryAction && (
            <ActionButton className="rc-primary" onClick={primaryAction.run}>{primaryAction.text}</ActionButton>
          )}
          {error ? (
            <span className="card-error" title={errorText(error)}>{errorText(error)}</span>
          ) : (
            canSetStatus && (
              <div className="rc-secondary">
                {otherStatuses.map((status) => (
                  <ActionButton key={status} onClick={() => setStatus(status)}>{label(status)}</ActionButton>
                ))}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

/* ---- How this works ----
   RoomRow: one room on a phone (mobile design, 2026-12-05). A full-width row:
   - left: the room number in a box tinted by status;
   - middle: the room type (or, when occupied, the guest's name), and below it the status with its
     dot (a wrench for Maintenance); occupied rooms add the plan and "In <check-in time>";
   - right: the main button (Check in / Ready) and a "⋯" button, or for an occupied room the balance
     with DUE / ↺ REFUND / ✓ SETTLED. Tapping an occupied row opens the stay.
   - "⋯" (owner, 2026-12-05) opens a sheet from the bottom with the room's actions: the main one
     (Check in / Ready), Mark cleaning and Block room (whichever the room isn't already), and Cancel.
     It only shows for users who may change a room's status (room.status.update).
   ---- end ---- */
function RoomRow({ room, onChanged }: { room: RoomCard; onChanged: () => void }) {
  const { error, setStatus, canSetStatus, primaryAction, balance, balanceTag, openStay } = useRoomActions(room, onChanged);
  const stay = room.stay;
  const [sheet, setSheet] = useState(false);
  const others: ["cleaning" | "maintenance", string][] = ([["cleaning", "Mark cleaning"], ["maintenance", "Block room"]] as const)
    .filter(([status]) => status !== room.status) as ["cleaning" | "maintenance", string][];
  return (
    <div className={`room-row ${room.status} ${stay ? "clickable" : ""}`} onClick={openStay}
         role={stay ? "link" : undefined}>
      <span className="rr-num">{room.room_number}</span>
      <div className="rr-main">
        <strong className="rr-title">{stay ? stay.guest_name : room.room_type_name}</strong>
        <span className="rr-status">
          {room.status === "maintenance" ? <WrenchIcon size={11} /> : <span className="dot" />}
          {STATUS_LABEL[room.status]}
          {stay && <span className="rr-plan"> · {stay.stay_plan_name}</span>}
        </span>
        {stay && <span className="rr-meta">In {dateTime(stay.actual_check_in_at)}</span>}
        {error ? <span className="card-error">{errorText(error)}</span> : null}
      </div>
      {stay ? (
        <div className={`rr-balance ${balanceClass(stay.balance)}`}>
          <strong>{money(Math.abs(balance))}</strong>
          <span>{balanceTag}</span>
        </div>
      ) : (
        <div className="rr-buttons">
          {primaryAction && (
            <ActionButton className="rr-action" onClick={(e) => { e.stopPropagation(); primaryAction.run(); }}>
              {primaryAction.text}
            </ActionButton>
          )}
          {canSetStatus && (
            <button type="button" className="rr-more" aria-label={`More actions for room ${room.room_number}`}
                    onClick={(e) => { e.stopPropagation(); setSheet(true); }}>⋯</button>
          )}
        </div>
      )}
      {sheet && (
        <div className="sheet-backdrop" onClick={(e) => { e.stopPropagation(); setSheet(false); }}>
          <div className="sheet" role="dialog" aria-label={`Room ${room.room_number}`} onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">
              <strong>Room {room.room_number} · {room.room_type_name}</strong>
              <span className="muted">{STATUS_LABEL[room.status]}</span>
            </div>
            {primaryAction && (
              <ActionButton className="sheet-main" onClick={() => { setSheet(false); primaryAction.run(); }}>
                {primaryAction.text}
              </ActionButton>
            )}
            {others.map(([status, label]) => (
              <ActionButton key={status} onClick={() => { setSheet(false); setStatus(status); }}>{label}</ActionButton>
            ))}
            <button type="button" className="secondary" onClick={() => setSheet(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
