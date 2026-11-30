"""Guest register (owner, 2026-11-28). The fake clock starts at Mon 2026-11-16 08:00 UTC = 13:30 in India
(the tenant's default timezone)."""
import uuid
from datetime import datetime, timezone

import pytest

from app.models import AuditEvent
from tests.factories import daily_plan, log_in, make_room, make_room_type, make_tenant, make_user, method_id


@pytest.fixture
def tenant(db):
    return make_tenant(db)


@pytest.fixture
def manager(db, tenant):
    return make_user(db, tenant, role_code="manager")


def login(db, client, user):
    log_in(client, db, user)
    db.commit()


def check_in(db, client, tenant, number, name="Ravi Kumar", phone="9876543210", **guest):
    room = make_room(db, tenant, number=number,
                     room_type=make_room_type(db, tenant, capacity=2, daily_price="1000.00"))
    db.commit()
    res = client.post("/stays", json={
        "room_id": room.id, "stay_plan_id": daily_plan(db, tenant).id, "occupancy": 2,
        "guest": {"full_name": name, "phone": phone, **guest},
    })
    assert res.status_code == 201, res.json()
    return res.json()["id"]


def pay(client, stay_id, amount):
    res = client.post(f"/stays/{stay_id}/folio/payments", json={
        "amount": amount, "payment_method_id": method_id(client), "idempotency_key": str(uuid.uuid4())})
    assert res.status_code == 201, res.json()


def register(client, **params):
    res = client.get("/guest-register", params=params)
    assert res.status_code == 200, res.json()
    return res.json()


def rooms(rows):
    return [r["room_number"] for r in rows]


def test_a_row_shows_the_guest_the_stay_and_the_money(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant, "101", email="ravi@example.com", address="Kochi")
    pay(client, stay_id, "400.00")
    [row] = register(client)
    assert (row["stay_id"], row["bill_number"], row["status"], row["room_number"]) == (stay_id, None, "active", "101")
    assert (row["guest_name"], row["guest_phone"], row["guest_email"], row["guest_address"]) == \
        ("Ravi Kumar", "+919876543210", "ravi@example.com", "Kochi")
    assert (row["occupancy"], row["plan_name"], row["period_hours"], row["rate"], row["listed_rate"]) == \
        (2, "Full day", 24, "1000.00", "1000.00")
    assert (row["room_periods"], row["charged"], row["paid"], row["balance"]) == (1, "1000.00", "400.00", "600.00")
    assert datetime.fromisoformat(row["check_in_at"]) == datetime(2026, 11, 16, 8, 0, tzinfo=timezone.utc)


def test_check_in_dates_are_the_lodges_days(db, client, tenant, manager, fake_clock):
    login(db, client, manager)
    fake_clock.set(datetime(2026, 11, 15, 10, 0, tzinfo=timezone.utc))  # 15 Nov, 15:30 in India
    check_in(db, client, tenant, "101")
    fake_clock.set(datetime(2026, 11, 15, 20, 0, tzinfo=timezone.utc))  # 16 Nov, 01:30 in India
    check_in(db, client, tenant, "102", phone="9876543211")
    assert rooms(register(client, date_from="2026-11-15", date_to="2026-11-15")) == ["101"]
    assert rooms(register(client, date_from="2026-11-16")) == ["102"]  # one date = that day
    assert rooms(register(client, date_from="2026-11-15", date_to="2026-11-16")) == ["102", "101"]  # latest first


def test_staying_means_in_the_lodge_on_those_days(db, client, tenant, manager, fake_clock):
    login(db, client, manager)
    fake_clock.set(datetime(2026, 11, 15, 6, 0, tzinfo=timezone.utc))
    left = check_in(db, client, tenant, "101")
    fake_clock.set(datetime(2026, 11, 16, 6, 0, tzinfo=timezone.utc))
    pay(client, left, "1000.00")
    assert client.post(f"/stays/{left}/checkout").status_code == 200  # left on the 16th
    check_in(db, client, tenant, "102", phone="9876543211")             # arrived on the 16th, still here
    fake_clock.set(datetime(2026, 11, 17, 6, 0, tzinfo=timezone.utc))

    assert rooms(register(client, mode="staying", date_from="2026-11-15")) == ["101"]
    assert sorted(rooms(register(client, mode="staying", date_from="2026-11-16"))) == ["101", "102"]
    assert rooms(register(client, mode="staying", date_from="2026-11-17")) == ["102"]
    assert rooms(register(client, status="checked_out")) == ["101"]


def test_cancelled_check_ins_only_when_asked(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant, "101")
    assert client.post(f"/stays/{stay_id}/cancel", json={"reason": "Wrong room"}).status_code == 200
    assert register(client) == []
    assert rooms(register(client, status="cancelled")) == ["101"]


@pytest.mark.parametrize("q,expected", [("ravi", ["101"]), ("Meera", ["102"]), ("43211", ["102"]), ("102", ["102"])])
def test_search_by_name_phone_or_room(db, client, tenant, manager, q, expected):
    login(db, client, manager)
    check_in(db, client, tenant, "101")
    check_in(db, client, tenant, "102", name="Meera Nair", phone="9876543211")
    assert rooms(register(client, q=q)) == expected


def test_receptionist_views_but_cannot_export(db, client, tenant):
    login(db, client, make_user(db, tenant, role_code="receptionist"))
    check_in(db, client, tenant, "101")
    assert len(register(client)) == 1
    res = client.get("/guest-register/export", params={"date_from": "2026-11-16", "date_to": "2026-11-16"})
    assert res.status_code == 403


def test_manager_exports_csv_in_local_time_and_it_is_audited(db, client, tenant, manager):
    login(db, client, manager)
    check_in(db, client, tenant, "101", email="ravi@example.com")
    res = client.get("/guest-register/export", params={"date_from": "2026-11-01", "date_to": "2026-11-30"})
    assert res.status_code == 200, res.text
    assert res.headers["content-type"].startswith("text/csv")
    assert 'filename="guest-register_2026-11-01_2026-11-30.csv"' in res.headers["content-disposition"]
    lines = res.content.decode("utf-8-sig").splitlines()
    assert lines[0].startswith("Bill no.,Room,Guest,Phone,Email,Address,Guests,Plan,Rate")
    assert lines[1].split(",")[1:5] == ["101", "Ravi Kumar", "+919876543210", "ravi@example.com"]
    assert "2026-11-16 13:30" in lines[1]  # check-in in the lodge's time, not UTC
    audit = db.query(AuditEvent).filter_by(action="guest_register.exported").one()
    assert audit.summary == "Guest register exported · 2026-11-01 to 2026-11-30 · 1 stays"


def test_export_never_writes_a_spreadsheet_formula(db, client, tenant, manager):
    login(db, client, manager)
    check_in(db, client, tenant, "101", name="=HYPERLINK(\"http://x\")")
    res = client.get("/guest-register/export", params={"date_from": "2026-11-16", "date_to": "2026-11-16"})
    assert "'=HYPERLINK" in res.content.decode("utf-8-sig")


@pytest.mark.parametrize("params,code", [
    ({}, "field_required"),
    ({"date_from": "2026-01-01", "date_to": "2027-01-10"}, "date_range_too_long"),
    ({"date_from": "2026-11-16", "date_to": "2026-11-15"}, "invalid_date_range"),
])
def test_export_date_rules(db, client, tenant, manager, params, code):
    login(db, client, manager)
    res = client.get("/guest-register/export", params=params)
    assert (res.status_code, res.json()["code"]) == (422, code)
