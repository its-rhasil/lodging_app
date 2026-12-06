import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api";
import { currencySymbol, dateTime, localInputToIso, money } from "../format";
import {
  CheckIcon, ChevronLeftIcon, ChevronRightIcon, MinusIcon, PhoneIcon, PlusIcon,
  SearchIcon, UserPlusIcon,
} from "../icons";
import { useSession } from "../session";
import type { Guest, Offer, Room, RoomType, Stay } from "../types";
import { DateField } from "../DateField";
import { ActionButton, ConfirmModal, ErrorBox, Loading, nowParts } from "../ui";
import { TimeField } from "../TimeField";
import { useIsMobile } from "../useIsMobile";
import { useLoad } from "../useLoad";

// Expected checkout as the API wants it. A date with no time gets the check-in time of day
// (owner, 2026-11-18): the backdated arrival time, else now.
function expectedCheckoutIso(expected: string, arrivedLocal: string): string | null {
  if (!expected) return null;
  if (expected.includes("T")) return localInputToIso(expected);
  const moment = arrivedLocal ? new Date(arrivedLocal) : new Date();
  const [year, month, day] = expected.split("-").map(Number);
  moment.setFullYear(year, month - 1, day);
  return moment.toISOString();
}

// A moment as the date and time boxes show it (the desk's local time): ["YYYY-MM-DD", "HH:mm"].
function localParts(d: Date): [string, string] {
  const pad = (n: number) => String(n).padStart(2, "0");
  return [`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}:${pad(d.getMinutes())}`];
}

/* ---- How this works ----
   Check-in page (redesign from the owner's images, 2026-12-06). Same request as before
   (POST /stays); only the layout changed.
   - Laptop: the form on the left in cards (Guests and plan, Guest, Price, Times) and a Summary
     card on the right (room, guests, plan, price) holding "Check in · price" and Cancel. The
     summary stays in view while the form scrolls.
   - Phone: shorter on purpose (owner: "don't let the user scroll much"): the two plans sit side by
     side, the price box is inside the "Guests and plan" card and each date/time pair shares a row. A bar fixed at the bottom shows "plan · guests  price" with
     Cancel and Check in.
   - Number of guests: − / + (1 up to the room type's capacity). Changing it reloads the plans this
     room offers at that number of guests (DL-R17); the chosen plan is kept if still offered.
   - Guest details (owner's design, 2026-12-06): type the phone and tap Find. Returning guests show
     as cards (initial, name, first seen, phone); one match is picked straight away, several wait
     for a tap. A picked guest's saved details fill the name, email and address boxes and lock. "Register a new
     guest instead" clears them for typing. No match: type the new guest's details.
   - Price: empty means the listed price. Only users with stay.override_rate can type another; a
     lower price shows the discount and an optional reason; over 50% off asks to confirm first.
   - Times: "arrived earlier" shows the arrival date and time (starting at now); going back further
     than the lodge's window needs a reason. Expected checkout: a date, and a time or "Same as
     check-in".
   - Default expected checkout (owner, 2026-12-06): in a rolling 24-hour lodge it starts as the
     arrival time plus the chosen plan's length (24-hour plan -> 24 hours later, 12-hour plan ->
     12 hours later). It follows the plan and a backdated arrival until staff change the date or
     time themselves; clearing the date leaves no expected checkout.
   ---- end ---- */
export function CheckInPage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { can, settings } = useSession();
  const mobile = useIsMobile();

  const { data: room, error: roomError } = useLoad(() => api.get<Room>(`/rooms/${roomId}`), [roomId]);
  const { data: types } = useLoad(() => api.get<RoomType[]>("/room-types"));
  const capacity = types?.find((t) => t.id === room?.room_type_id)?.capacity ?? 1;

  const [occupancy, setOccupancy] = useState(1);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [planId, setPlanId] = useState<number | null>(null);

  const [phone, setPhone] = useState("");
  const [matches, setMatches] = useState<Guest[] | null>(null);
  const [guestId, setGuestId] = useState<number | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");

  const [price, setPrice] = useState("");
  const [rateReason, setRateReason] = useState("");
  const [backdate, setBackdate] = useState(false);
  const [arrivedDate, setArrivedDate] = useState("");
  const [arrivedTime, setArrivedTime] = useState("");
  const [backdateReason, setBackdateReason] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [expectedTime, setExpectedTime] = useState("");
  const [expectedEdited, setExpectedEdited] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirmPrice, setConfirmPrice] = useState(false);

  // Plan picker: only plans this room offers at this occupancy (DL-R17).
  useEffect(() => {
    if (!roomId) return;
    api.get<Offer[]>(`/rooms/${roomId}/offers`, { occupancy }).then((list) => {
      setOffers(list);
      setPlanId((current) => (list.some((o) => o.stay_plan_id === current) ? current : list[0]?.stay_plan_id ?? null));
    }).catch(setError);
  }, [roomId, occupancy]);

  const offer = offers.find((o) => o.stay_plan_id === planId) ?? null;
  const listed = offer ? Number(offer.listed_price) : 0;
  const agreed = price === "" ? listed : Number(price);
  const discount = listed > 0 && agreed < listed ? ((listed - agreed) / listed) * 100 : 0;
  const per = (o: Offer | null) => (o?.period_hours === 24 ? "day" : `${o?.period_hours ?? 0}h`);

  const checkInLocal = backdate && arrivedDate && arrivedTime ? `${arrivedDate}T${arrivedTime}` : "";
  // Default expected checkout: arrival + the plan's length (rolling 24-hour lodges only).
  const rolling = settings?.billing_mode === "rolling_24h";
  const defaultCheckout = (arrival: Date) =>
    new Date(arrival.getTime() + (offer?.period_hours ?? 0) * 3600000);
  const useDefault = rolling && offer !== null && !expectedEdited;
  const [defaultDate, defaultTime] = localParts(defaultCheckout(checkInLocal ? new Date(checkInLocal) : new Date()));
  const shownExpectedDate = useDefault ? defaultDate : expectedDate;
  const shownExpectedTime = useDefault ? defaultTime : expectedTime;
  const expectedLocal = shownExpectedDate
    ? (shownExpectedTime ? `${shownExpectedDate}T${shownExpectedTime}` : shownExpectedDate)
    : "";
  // The first change by staff keeps what they were looking at and stops the default.
  const changeExpectedDate = (value: string) => {
    setExpectedDate(value);
    setExpectedTime(shownExpectedTime);
    setExpectedEdited(true);
  };
  const changeExpectedTime = (value: string) => {
    setExpectedDate(shownExpectedDate);
    setExpectedTime(value);
    setExpectedEdited(true);
  };

  const backdateMinutes = useMemo(() => {
    if (!checkInLocal) return 0;
    return (Date.now() - new Date(checkInLocal).getTime()) / 60000;
  }, [checkInLocal]);
  const beyondWindow = backdateMinutes > (settings?.max_backdate_minutes ?? 120);

  const toggleBackdate = (on: boolean) => {
    setBackdate(on);
    if (on && !arrivedDate) {
      const [d, t] = nowParts();
      setArrivedDate(d);
      setArrivedTime(t);
    }
  };

  // Returning guest: fill their saved details and show them (owner, 2026-11-18).
  // "New guest": clear the fields for typing.
  const pickGuest = (guest: Guest | null) => {
    setGuestId(guest?.id ?? null);
    setFullName(guest?.full_name ?? "");
    setEmail(guest?.email ?? "");
    setAddress(guest?.address ?? "");
  };

  const lookUp = async () => {
    setError(null);
    try {
      const found = await api.get<Guest[]>("/guests", { phone });
      setMatches(found);
      pickGuest(found.length === 1 ? found[0] : null); // one match: pick it (the owner's design)
    } catch (err) {
      setError(err);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!planId) return;
    // A very low price is usually a typo (e.g. 8 for 800): ask before saving.
    if (discount > 50) {
      setConfirmPrice(true);
      return;
    }
    checkIn();
  };

  const checkIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        room_id: Number(roomId), stay_plan_id: planId, occupancy,
        agreed_price: price === "" ? null : price, rate_reason: rateReason || null,
        check_in_at: checkInLocal ? localInputToIso(checkInLocal) : null,
        backdate_reason: backdateReason || null,
        // Default: measured from the arrival at the moment of saving, so it is exactly one plan length.
        expected_checkout_at: useDefault
          ? defaultCheckout(checkInLocal ? new Date(checkInLocal) : new Date()).toISOString()
          : expectedCheckoutIso(expectedLocal, checkInLocal),
      };
      if (guestId) body.guest_id = guestId;
      else body.guest = { full_name: fullName, phone, email: email || null, address: address || null };
      const stay = await api.post<Stay>("/stays", body);
      navigate(`/stays/${stay.id}`, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (!room) return roomError ? <ErrorBox error={roomError} /> : <Loading />;

  const optional = <span className="ci-optional">(optional)</span>;
  const checkInLabel = busy ? "Checking in…" : `Check in · ${money(agreed)}`;

  const plans = offers.length === 0 ? (
    <p className="error">This room has no price for {occupancy} guest(s).</p>
  ) : (
    <div className="ci-plans">
      {offers.map((o) => {
        const on = o.stay_plan_id === planId;
        return (
          <button type="button" key={o.stay_plan_id} className={`ci-plan ${on ? "on" : ""}`} aria-pressed={on}
                  onClick={() => setPlanId(o.stay_plan_id)}>
            <span className="ci-plan-mark">{on && <CheckIcon size={13} />}</span>
            <strong>{o.name}</strong>
            <span className="ci-plan-price"><b>{money(o.listed_price)}</b> / {per(o)}</span>
            <span className="ci-plan-grace">grace {o.grace_minutes} min</span>
          </button>
        );
      })}
    </div>
  );

  const priceBox = (
    <>
      <label>Price per {per(offer)}
        <span className="ci-prefix">
          <span>{currencySymbol()}</span>
          <input type="number" min="0.01" step="0.01" max={listed || undefined} value={price} inputMode="decimal"
                 onChange={(e) => setPrice(e.target.value)} placeholder={offer?.listed_price ?? ""}
                 disabled={!can("stay.override_rate")} />
        </span>
      </label>
      <span className="ci-help">
        {can("stay.override_rate")
          ? `Listed ${money(listed)}. Change it only for a bargained rate.`
          : `Listed ${money(listed)}. Only a manager can change it.`}
      </span>
      {discount > 0 && (
        <div className="ci-discount">
          <span className="notice">Discount {discount.toFixed(2)}%</span>
          <label><span>Reason for discount {optional}</span>
            <input value={rateReason} onChange={(e) => setRateReason(e.target.value)} placeholder="e.g. regular guest" />
          </label>
        </div>
      )}
    </>
  );

  const summaryRows: [string, ReactNode][] = [
    ["Room", `${room.room_number} · ${room.room_type_name}`],
    ["Guests", occupancy],
    ["Plan", offer ? `${offer.name} · grace ${offer.grace_minutes} min` : "—"],
    ["Price", offer ? `${money(agreed)} / ${per(offer)}` : "—"],
  ];
  if (discount > 0) summaryRows.push(["Discount", `${discount.toFixed(2)}%`]);

  return (
    <form className={`checkin-page ${mobile ? "ci-mobile" : ""}`} onSubmit={submit}>
      <div className="ci-main">
        <Link to="/" className="back-link"><ChevronLeftIcon size={16} /> Rooms</Link>
        <div className="ci-title">
          <h1>Check in</h1>
          <span className="ci-room">{mobile ? room.room_number : `Room ${room.room_number}`}</span>
        </div>
        <p className="muted ci-sub">{room.room_type_name} · up to {capacity} guest{capacity === 1 ? "" : "s"}</p>

        <section className="ci-card">
          <h2>Guests and plan</h2>
          <div className="ci-field">
            <span className="ci-label">Number of guests</span>
            <div className="ci-stepper">
              <button type="button" aria-label="One guest fewer" disabled={occupancy <= 1}
                      onClick={() => setOccupancy((n) => n - 1)}><MinusIcon size={16} /></button>
              <strong>{occupancy}</strong>
              <button type="button" aria-label="One guest more" disabled={occupancy >= capacity}
                      onClick={() => setOccupancy((n) => n + 1)}><PlusIcon size={16} /></button>
              <span className="muted">Up to {capacity} guest{capacity === 1 ? "" : "s"}</span>
            </div>
          </div>
          <div className="ci-field">
            <span className="ci-label">Plan</span>
            {plans}
            <span className="ci-help">Prices change with the number of guests.</span>
          </div>
          {mobile && <div className="ci-field">{priceBox}</div>}
        </section>

        <section className="ci-card ci-guest">
          <div>
            <h2>Guest details</h2>
            <p className="ci-help ci-card-sub">Search for an existing guest or register someone new.</p>
          </div>
          <label>Phone number
            <span className="ci-phone-row">
              <span className="ci-prefix ci-icon-box">
                <PhoneIcon size={15} />
                <input value={phone} onChange={(e) => { setPhone(e.target.value); setMatches(null); pickGuest(null); }}
                       required inputMode="tel" placeholder="98765 43210" data-error="Enter the guest's phone number" />
              </span>
              <button type="button" className="ci-find" onClick={lookUp} disabled={phone.trim().length < 7}>
                <SearchIcon size={15} /> Find
              </button>
            </span>
          </label>

          {matches && (
            <div className="ci-found">
              <div className="ci-found-head">
                <h3>{matches.length > 0 ? "Existing guest found" : "No existing guest"}</h3>
                {matches.length > 0 && (
                  <span className="ci-tag">{matches.length === 1 ? "Match found" : `${matches.length} matches`}</span>
                )}
              </div>
              {matches.length === 0 && <span className="ci-help">No guest with this phone yet. Fill in the new guest below.</span>}
              {matches.map((g) => {
                const on = guestId === g.id;
                return (
                  <button type="button" key={g.id} className={`ci-match ${on ? "on" : ""}`} aria-pressed={on}
                          onClick={() => pickGuest(g)}>
                    <span className="ci-avatar">{g.full_name.trim().charAt(0).toUpperCase()}</span>
                    <span className="ci-match-text">
                      <strong>{g.full_name}</strong>
                      <span>First seen {dateTime(g.created_at)}</span>
                    </span>
                    <span className="ci-match-mark">{on && <CheckIcon size={13} />}</span>
                    <span className="ci-match-phone">{g.phone}</span>
                  </button>
                );
              })}
              {matches.length > 0 && (
                <button type="button" className={`ci-new-guest ${guestId === null ? "on" : ""}`} onClick={() => pickGuest(null)}>
                  <UserPlusIcon size={17} />
                  <span>Register a new guest instead</span>
                  {guestId === null ? <CheckIcon size={16} /> : <ChevronRightIcon size={16} />}
                </button>
              )}
            </div>
          )}

          <div className="ci-guest-info">
            <label>Full name
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} required readOnly={guestId !== null}
                     data-error="Enter the guest's full name" />
            </label>
            <label><span>Email address {optional}</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={guestId !== null} />
            </label>
            <label><span>Address {optional}</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} readOnly={guestId !== null} />
            </label>
          </div>
        </section>

        {!mobile && (
          <section className="ci-card">
            <h2>Price</h2>
            <div className="ci-field">{priceBox}</div>
          </section>
        )}

        <section className="ci-card">
          <h2>Times</h2>
          <label className="check ci-check">
            <input type="checkbox" checked={backdate} onChange={(e) => toggleBackdate(e.target.checked)} />
            The guest arrived earlier (backdate the check-in)
          </label>
          {backdate && (
            <div className="ci-indent">
              <div className="ci-field">
                <span className="ci-label">Arrived at</span>
                <div className="dt-when">
                  <DateField value={arrivedDate} onChange={setArrivedDate} title="Arrival Date" label="Arrival date"
                             required max={nowParts()[0]} />
                  <TimeField value={arrivedTime} onChange={setArrivedTime} label="Arrival time" required />
                </div>
              </div>
              {beyondWindow && (
                <label>Reason (needed beyond {settings?.max_backdate_minutes} min)
                  <input value={backdateReason} onChange={(e) => setBackdateReason(e.target.value)} required
                         data-error="Enter why the check-in is backdated" />
                </label>
              )}
            </div>
          )}
          <div className="ci-field">
            <span className="ci-label">Expected checkout {optional}</span>
            <div className="dt-when">
              <DateField value={shownExpectedDate} onChange={changeExpectedDate} title="Expected Checkout"
                         label="Expected checkout date" required={shownExpectedTime !== ""}
                         min={checkInLocal ? arrivedDate : nowParts()[0]} />
              <TimeField value={shownExpectedTime} onChange={changeExpectedTime} placeholder="Same as check-in"
                         label="Expected checkout time" />
            </div>
          </div>
        </section>
      </div>

      {confirmPrice && (
        <ConfirmModal title="Check the price" confirmLabel={`Yes, ${money(agreed)}`} danger
                      message={`${money(agreed)} is ${discount.toFixed(0)}% below the listed ${money(listed)}. Is that right?`}
                      onConfirm={checkIn} onClose={() => setConfirmPrice(false)} />
      )}

      {mobile ? (
        <div className="m-bottom-bar ci-bar">
          <ErrorBox error={error} />
          <div className="ci-bar-line">
            <span>{offer ? `${offer.name} · ${occupancy} guest${occupancy === 1 ? "" : "s"}` : ""}</span>
            <span>{money(agreed)}</span>
          </div>
          <div className="m-bar-two">
            <button type="button" className="ci-cancel" onClick={() => navigate(-1)}>Cancel</button>
            <ActionButton type="submit" className="ci-go" disabled={busy || !planId}>{checkInLabel}</ActionButton>
          </div>
        </div>
      ) : (
        <aside className="ci-summary">
          <h2>Summary</h2>
          <dl>
            {summaryRows.map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <ErrorBox error={error} />
          <ActionButton type="submit" className="ci-go" disabled={busy || !planId}>{checkInLabel}</ActionButton>
          <button type="button" className="ci-cancel" onClick={() => navigate(-1)}>Cancel</button>
        </aside>
      )}
    </form>
  );
}
