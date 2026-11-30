"""Guest register (owner, 2026-11-28): who stayed, when, in which room, at what rate.

>>> EXPLANATION (review note; delete this block once agreed) >>>
What it is
- A READ-ONLY view over stays + guests + rooms + plans + each stay's folio totals. No table of
  its own (the bill number will be stored on the folio later; until then it's empty).
- One row per stay: bill no., room, guest name / phone / email / address, guests (occupancy),
  plan and rate (agreed, and listed if discounted), check-in, expected checkout, checkout,
  status, periods charged (days or blocks), charged, paid, balance.

Filters (all optional; days are the LODGE's calendar days)
- mode "check_in": stays checked in between date_from and date_to.
- mode "staying":  stays that were in the lodge at any time in that range (checked in before
  the range ends, and not checked out before it starts): "who stayed on the night of ...".
- status: all (default: every stay except cancelled ones), active, checked_out, cancelled.
  Cancelled check-ins were mistakes, so they're left out unless asked for.
- q: part of the guest's name or phone, or the room number.
The date range is turned into two exact moments (local midnight of date_from, local midnight
after date_to) by PostgreSQL in the lodge's timezone, so the filter is a plain range on
stays.actual_check_in_at and uses the index ix_stays_tenant_check_in.

Money columns
- From the folio rows of the stays on the page (one query), worked out like the bill:
  reversed rows and their reversals cancel out; charged = room charges + charges - waivers;
  paid = payments - refunds; balance = charged - paid (= the folio balance).
- Active stays on the page get their due room charges posted first (as every list showing
  balances does), so the numbers are current.

Export (CSV)
- Manager and admin only (register.export): it's a bulk download of guests' personal data.
- Needs a date range of at most 366 days and at most 10,000 stays (narrow the dates otherwise).
- Times are written in the lodge's local time (worked out by PostgreSQL).
- A cell starting with = + - @ gets a leading ' so a spreadsheet never runs it as a formula
  (plain numbers like a +91 phone or a -250.00 balance are left alone: they can't run anything).
- UTF-8 with a BOM, so Excel shows ₹ and · correctly.
- Every export writes an audit row (who, which dates, how many stays).
<<< EXPLANATION <<<
"""
import csv
import io
import re
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import DateTime, cast, func, literal, or_, select

from app.core.errors import ValidationFailed
from app.models import Folio, FolioTransaction, Guest, Room, Stay, StayPlan, TenantSettings
from app.service import audit_service
from app.service.stay_read_service import catch_up
from app.service.stay_service import CENT

ZERO = Decimal("0.00")
MAX_PAGE = 200
MAX_EXPORT_DAYS = 366
MAX_EXPORT_ROWS = 10_000
CHARGE_TYPES = ("room_charge", "charge")


def _timezone(db, tenant_id: int) -> str:
    return db.scalar(select(TenantSettings.timezone).where(TenantSettings.tenant_id == tenant_id))


def _range(db, tz: str, date_from: date, date_to: date) -> tuple[datetime, datetime]:
    """Local midnight of date_from, and local midnight after date_to, as exact moments."""
    start = func.timezone(tz, cast(literal(date_from), DateTime))
    end = func.timezone(tz, cast(literal(date_to + timedelta(days=1)), DateTime))
    return tuple(db.execute(select(start, end)).one())


def _dates(date_from: date | None, date_to: date | None) -> tuple[date | None, date | None]:
    """One date alone means that single day. Both left out: no date filter."""
    date_from, date_to = date_from or date_to, date_to or date_from
    if date_from and date_to < date_from:
        raise ValidationFailed("The end date is before the start date.", code="invalid_date_range",
                               details={"field": "date_to"})
    return date_from, date_to


def _conditions(db, tenant_id: int, tz: str, *, mode, date_from, date_to, status, q) -> list:
    conditions = [Stay.tenant_id == tenant_id]
    if status == "all":
        conditions.append(Stay.status != "cancelled")
    else:
        conditions.append(Stay.status == status)
    if date_from:
        start, end = _range(db, tz, date_from, date_to)
        conditions.append(Stay.actual_check_in_at < end)
        if mode == "check_in":
            conditions.append(Stay.actual_check_in_at >= start)
        else:  # staying: not checked out before the range starts
            conditions.append(or_(Stay.actual_checkout_at.is_(None), Stay.actual_checkout_at >= start))
    text = (q or "").strip()
    if text:
        matches = [Guest.full_name.ilike(f"%{text}%"), Room.room_number.ilike(f"%{text}%")]
        digits = re.sub(r"\D", "", text)
        if len(digits) >= 3:
            matches.append(Guest.phone.contains(digits))
        conditions.append(or_(*matches))
    return conditions


def _query(tz: str, conditions: list):
    def local(column):
        return func.to_char(func.timezone(tz, column), "YYYY-MM-DD HH24:MI")
    return (
        select(Stay, Guest, Room.room_number, StayPlan.name, Folio.id,
               local(Stay.actual_check_in_at), local(Stay.expected_checkout_at), local(Stay.actual_checkout_at))
        .join(Guest, (Guest.tenant_id == Stay.tenant_id) & (Guest.id == Stay.guest_id))
        .join(Room, (Room.tenant_id == Stay.tenant_id) & (Room.id == Stay.room_id))
        .join(StayPlan, (StayPlan.tenant_id == Stay.tenant_id) & (StayPlan.id == Stay.stay_plan_id))
        .join(Folio, Folio.stay_id == Stay.id)
        .where(*conditions)
        .order_by(Stay.actual_check_in_at.desc(), Stay.id.desc())
    )


def _money(db, folio_ids: list[int]) -> dict[int, dict]:
    """folio_id -> periods charged, charged, paid, balance (one query for all folios)."""
    totals = {fid: {"room_periods": 0, "charged": ZERO, "paid": ZERO} for fid in folio_ids}
    if not folio_ids:
        return {}
    txns = db.execute(
        select(FolioTransaction.folio_id, FolioTransaction.id, FolioTransaction.txn_type,
               FolioTransaction.amount, FolioTransaction.related_txn_id)
        .where(FolioTransaction.folio_id.in_(folio_ids))
    ).all()
    reversed_ids = {related for _, _, txn_type, _, related in txns if txn_type == "reversal"}
    for folio_id, txn_id, txn_type, amount, _ in txns:
        if txn_type == "reversal" or txn_id in reversed_ids:
            continue  # a reversed row and its reversal cancel out
        t = totals[folio_id]
        if txn_type in CHARGE_TYPES:
            t["charged"] += amount
            t["room_periods"] += txn_type == "room_charge"
        elif txn_type == "waiver":
            t["charged"] -= amount
        elif txn_type == "payment":
            t["paid"] += amount
        elif txn_type == "refund":
            t["paid"] -= amount
    for t in totals.values():
        t["charged"], t["paid"] = t["charged"].quantize(CENT), t["paid"].quantize(CENT)
        t["balance"] = t["charged"] - t["paid"]
    return totals


def _rows(db, result, now) -> list[dict]:
    catch_up(db, [stay for stay, *_ in result if stay.status == "active"], now)
    db.commit()  # keep the room charges just posted
    money = _money(db, [folio_id for *_, folio_id, _, _, _ in result])
    rows = []
    for stay, guest, room_number, plan_name, folio_id, check_in_local, expected_local, checkout_local in result:
        rows.append({
            "stay_id": stay.id, "bill_number": None, "status": stay.status, "room_number": room_number,
            "guest_name": guest.full_name, "guest_phone": guest.phone, "guest_email": guest.email,
            "guest_address": guest.address, "occupancy": stay.occupancy,
            "plan_name": plan_name, "period_hours": stay.period_hours,
            "rate": stay.agreed_price, "listed_rate": stay.listed_price,
            "check_in_at": stay.actual_check_in_at, "expected_checkout_at": stay.expected_checkout_at,
            "checkout_at": stay.actual_checkout_at,
            "check_in_local": check_in_local, "expected_checkout_local": expected_local,
            "checkout_local": checkout_local,
            **money[folio_id],
        })
    return rows


def register(db, principal, *, mode, date_from, date_to, status, q, limit, offset, now) -> list[dict]:
    """One page of the register, latest check-in first."""
    date_from, date_to = _dates(date_from, date_to)
    tz = _timezone(db, principal.tenant_id)
    conditions = _conditions(db, principal.tenant_id, tz, mode=mode, date_from=date_from, date_to=date_to,
                             status=status, q=q)
    result = db.execute(_query(tz, conditions).limit(max(1, min(limit, MAX_PAGE))).offset(max(0, offset))).all()
    return _rows(db, result, now)


CSV_COLUMNS = (
    ("Bill no.", "bill_number"), ("Room", "room_number"), ("Guest", "guest_name"), ("Phone", "guest_phone"),
    ("Email", "guest_email"), ("Address", "guest_address"), ("Guests", "occupancy"), ("Plan", "plan_name"),
    ("Rate", "rate"), ("Listed rate", "listed_rate"), ("Check-in", "check_in_local"),
    ("Expected checkout", "expected_checkout_local"), ("Checkout", "checkout_local"), ("Status", "status"),
    ("Periods charged", "room_periods"), ("Charged", "charged"), ("Paid", "paid"), ("Balance", "balance"),
)


_PLAIN_NUMBER = re.compile(r"^[+-]?\d[\d.]*$")  # a phone like +919876543210, a balance like -250.00


def _cell(value) -> str:
    """Never a spreadsheet formula: text starting with = + - @ gets a leading '. A plain number
    (phone, negative balance) is left as it is: it can't run anything."""
    text = "" if value is None else str(value)
    if text[:1] in ("=", "+", "-", "@") and not _PLAIN_NUMBER.match(text):
        return "'" + text
    return text


def export(db, principal, *, mode, date_from, date_to, status, q, now, meta) -> tuple[str, str]:
    """(file name, CSV text) for a date range. Audited."""
    if not (date_from and date_to):
        raise ValidationFailed("Choose the dates to export.", code="field_required", details={"field": "date_from"})
    date_from, date_to = _dates(date_from, date_to)
    if (date_to - date_from).days + 1 > MAX_EXPORT_DAYS:
        raise ValidationFailed(f"Export at most {MAX_EXPORT_DAYS} days at a time.", code="date_range_too_long",
                               details={"field": "date_to"})
    tz = _timezone(db, principal.tenant_id)
    conditions = _conditions(db, principal.tenant_id, tz, mode=mode, date_from=date_from, date_to=date_to,
                             status=status, q=q)
    result = db.execute(_query(tz, conditions).limit(MAX_EXPORT_ROWS + 1)).all()
    if len(result) > MAX_EXPORT_ROWS:
        raise ValidationFailed(f"More than {MAX_EXPORT_ROWS} stays: choose fewer days.", code="too_many_rows")
    rows = _rows(db, result, now)

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow([title for title, _ in CSV_COLUMNS])
    for row in rows:
        writer.writerow([_cell(row[key]) for _, key in CSV_COLUMNS])

    audit_service.record(
        db, action="guest_register.exported", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="guest_register", summary=f"Guest register exported · {date_from} to {date_to} · {len(rows)} stays",
        changes={"mode": [None, mode], "date_from": [None, str(date_from)], "date_to": [None, str(date_to)],
                 "status": [None, status], "q": [None, q], "rows": [None, len(rows)]},
        meta=meta,
    )
    db.commit()
    return f"guest-register_{date_from}_{date_to}.csv", "﻿" + out.getvalue()
