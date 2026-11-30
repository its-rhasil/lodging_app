"""Bookkeeping Level 2 (docs/bookkeeping-design.md): accounts, payment methods, the ledger and the
Cashbook day. The fake clock starts at Mon 2026-11-16 08:00 UTC = 13:30 in India.
"""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.models import Account, AuditEvent, FolioTransaction, LedgerEntry, PaymentMethod
from app.service import tenant_service
from tests.factories import (
    account_id, add_bank, daily_plan, log_in, make_room, make_room_type, make_tenant, make_user, method_id,
)

DAY = "2026-11-16"


@pytest.fixture
def tenant(db):
    return make_tenant(db)


@pytest.fixture
def manager(db, tenant):
    return make_user(db, tenant, role_code="manager")


def login(db, client, user):
    log_in(client, db, user)
    db.commit()


def check_in(db, client, tenant):
    room = make_room(db, tenant, number="101",
                     room_type=make_room_type(db, tenant, capacity=2, daily_price="1000.00"))
    db.commit()
    res = client.post("/stays", json={
        "room_id": room.id, "stay_plan_id": daily_plan(db, tenant).id, "occupancy": 1,
        "guest": {"full_name": "Ravi Kumar", "phone": "9876543210"},
    })
    assert res.status_code == 201, res.json()
    return res.json()["id"]


def pay(client, stay_id, amount, method="Cash", key=None):
    return client.post(f"/stays/{stay_id}/folio/payments", json={
        "amount": amount, "payment_method_id": method_id(client, method),
        "idempotency_key": key or str(uuid.uuid4())})


def day(client, date=DAY):
    res = client.get("/cashbook", params={"date": date})
    assert res.status_code == 200, res.json()
    return res.json()


def balances(book):
    return {a["name"]: a["closing"] for a in book["accounts"]}


def acct(db, tenant, name):
    return account_id(db, tenant, name)


def add(client, **body):
    return client.post("/cashbook/entries", json=body)


# --- guest money (automatic, from the folio) -------------------------------------------

def test_payments_land_in_their_methods_account(db, client, tenant, manager):
    add_bank(db, tenant, "SBI current", ("GPay", "NEFT"))
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    assert pay(client, stay_id, "400.00", "GPay").status_code == 201
    assert pay(client, stay_id, "600.00", "NEFT").status_code == 201

    book = day(client)
    assert balances(book) == {"Cash drawer": "0.00", "SBI current": "1000.00"}  # one bank, two methods
    gpay = book["money_in"][0]
    assert (gpay["entry_type"], gpay["debit_account_name"], gpay["credit_account_name"]) == \
        ("guest_payment", "SBI current", "Guest receivables")
    assert (gpay["payment_method_name"], gpay["description"], gpay["stay_id"]) == \
        ("GPay", "Room 101 · Ravi Kumar", stay_id)
    folio_row = db.query(FolioTransaction).filter_by(txn_type="payment").first()
    assert (folio_row.payment_method, folio_row.payment_method_id) == ("GPay", method_id(client, "GPay"))


def test_double_submitted_payment_is_entered_once(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    key = str(uuid.uuid4())
    assert pay(client, stay_id, "400.00", key=key).status_code == 201
    assert pay(client, stay_id, "400.00", key=key).status_code == 200  # the repeat
    assert len(day(client)["money_in"]) == 1


def test_refund_leaves_the_methods_account(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    pay(client, stay_id, "1500.00")
    res = client.post(f"/stays/{stay_id}/folio/refunds",
                      json={"amount": "500.00", "payment_method_id": method_id(client), "reason": "Overpaid"})
    assert res.status_code == 201, res.json()
    book = day(client)
    assert book["money_out"][0]["entry_type"] == "guest_refund"
    assert (balances(book)["Cash drawer"], book["refunds"]) == ("1000.00", "500.00")


def test_reversing_a_payment_on_the_folio_reverses_its_entry(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    pay(client, stay_id, "400.00")
    payment = db.query(FolioTransaction).filter_by(txn_type="payment").one()
    res = client.post(f"/stays/{stay_id}/folio/transactions/{payment.id}/reverse", json={"reason": "Wrong stay"})
    assert res.status_code == 201, res.json()

    book = day(client)
    [original] = book["money_in"]
    [reversal] = book["corrections"]
    assert book["money_out"] == []
    assert original["is_reversed"] is True
    assert (reversal["debit_account_name"], reversal["credit_account_name"]) == ("Guest receivables", "Cash drawer")
    assert (reversal["related_entry_id"], reversal["reason"], reversal["stay_id"]) == \
        (original["id"], "Wrong stay", stay_id)
    # Same day: the payment and its reversal cancel out; no money in, no money out.
    assert (book["total_in"], book["total_out"], book["total_corrections"], book["closing_balance"]) == \
        ("0.00", "0.00", "0.00", "0.00")


def test_reversing_a_room_charge_does_not_touch_the_ledger(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    charge = db.query(FolioTransaction).filter_by(txn_type="room_charge").one()
    res = client.post(f"/stays/{stay_id}/folio/transactions/{charge.id}/reverse", json={"reason": "Test"})
    assert res.status_code == 201, res.json()
    assert db.query(LedgerEntry).count() == 0


def test_payment_from_before_the_ledger_can_still_be_reversed(db, client, tenant, manager):
    # The cashbook starts empty (owner, 2026-11-27): an older payment has no ledger entry.
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    folio_id = db.query(FolioTransaction).filter_by(txn_type="room_charge").one().folio_id
    old = FolioTransaction(tenant_id=tenant.id, folio_id=folio_id, txn_type="payment", direction="credit",
                           amount="400.00", payment_method="Cash",
                           payment_method_id=method_id(client), created_by_user_id=manager.id)
    db.add(old)
    db.commit()
    res = client.post(f"/stays/{stay_id}/folio/transactions/{old.id}/reverse", json={"reason": "Old mistake"})
    assert res.status_code == 201, res.json()
    assert db.query(LedgerEntry).count() == 0


def test_guest_money_cannot_be_reversed_from_the_cashbook(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    pay(client, stay_id, "400.00")
    entry_id = day(client)["money_in"][0]["id"]
    res = client.post(f"/cashbook/entries/{entry_id}/reverse", json={"reason": "x"})
    assert (res.status_code, res.json()["code"]) == (409, "reverse_on_folio")


def test_deactivated_method_takes_no_new_payment(db, client, tenant, manager):
    login(db, client, manager)
    stay_id = check_in(db, client, tenant)
    cash = method_id(client)
    assert client.patch(f"/payment-methods/{cash}", json={"is_active": False}).status_code == 200
    res = pay(client, stay_id, "100.00")
    assert (res.status_code, res.json()["code"]) == (422, "payment_method_inactive")


# --- hand entries ----------------------------------------------------------------------

def test_expense_is_paid_from_a_money_account(db, client, tenant, manager):
    login(db, client, manager)
    res = add(client, entry_type="expense", amount="250.00", money_account_id=acct(db, tenant, "Cash drawer"),
              other_account_id=acct(db, tenant, "Electricity"), description="November bill", reference="EB-42")
    assert res.status_code == 201, res.json()
    entry = res.json()
    assert (entry["debit_account_name"], entry["credit_account_name"]) == ("Electricity", "Cash drawer")

    book = day(client)
    assert (book["spent"], book["moved_out"], book["closing_balance"]) == ("250.00", "0.00", "-250.00")
    audit = db.query(AuditEvent).filter_by(action="cashbook.entry_added").one()
    assert audit.summary == "Cashbook · Expense 250.00 · Cash drawer → Electricity"


@pytest.mark.parametrize("entry_type,other,code", [
    ("expense", None, "field_required"),
    ("expense", "Other income", "wrong_account_kind"),     # not an expense account
    ("income", "Electricity", "wrong_account_kind"),
    ("cash_out", "Opening balance", "wrong_account_kind"),  # the system equity account
    ("transfer", "Guest receivables", "wrong_account_kind"),  # an asset, but not money
    ("transfer", "Cash drawer", "same_account"),
])
def test_hand_entries_check_the_second_account(db, client, tenant, manager, entry_type, other, code):
    login(db, client, manager)
    res = add(client, entry_type=entry_type, amount="10.00", money_account_id=acct(db, tenant, "Cash drawer"),
              other_account_id=acct(db, tenant, other) if other else None)
    assert res.status_code == 422, res.json()
    assert res.json()["code"] == code


def test_the_money_account_must_hold_money(db, client, tenant, manager):
    login(db, client, manager)
    res = add(client, entry_type="opening_balance", amount="10.00", money_account_id=acct(db, tenant, "Electricity"))
    assert (res.status_code, res.json()["code"]) == (422, "not_a_money_account")


def test_cash_out_lowers_the_drawer_but_is_not_spending(db, client, tenant, manager):
    login(db, client, manager)
    drawer = acct(db, tenant, "Cash drawer")
    add(client, entry_type="opening_balance", amount="30000.00", money_account_id=drawer)
    add(client, entry_type="expense", amount="2000.00", money_account_id=drawer,
        other_account_id=acct(db, tenant, "Supplies"))
    res = add(client, entry_type="cash_out", amount="25000.00", money_account_id=drawer,
              other_account_id=acct(db, tenant, "Owner's drawings"))
    assert res.status_code == 201, res.json()
    book = day(client)
    assert balances(book)["Cash drawer"] == "3000.00"
    assert (book["spent"], book["moved_out"]) == ("2000.00", "25000.00")


def test_transfer_moves_money_between_the_lodges_accounts(db, client, tenant, manager):
    bank = add_bank(db, tenant, "SBI current", ())
    login(db, client, manager)
    drawer = acct(db, tenant, "Cash drawer")
    add(client, entry_type="opening_balance", amount="5000.00", money_account_id=drawer)
    res = add(client, entry_type="transfer", amount="4000.00", money_account_id=drawer, other_account_id=bank)
    assert res.status_code == 201, res.json()
    book = day(client)
    assert balances(book) == {"Cash drawer": "1000.00", "SBI current": "4000.00"}
    assert book["closing_balance"] == "5000.00"  # the lodge's total didn't change
    assert (book["spent"], book["moved_out"]) == ("0.00", "0.00")
    assert [e["entry_type"] for e in book["money_in"]].count("transfer") == 1   # into SBI
    assert [e["entry_type"] for e in book["money_out"]].count("transfer") == 1  # out of the drawer


def test_opening_balance_carries_over_per_account(db, client, tenant, manager, fake_clock):
    bank = add_bank(db, tenant, "SBI current", ())
    login(db, client, manager)
    drawer = acct(db, tenant, "Cash drawer")
    add(client, entry_type="opening_balance", amount="5000.00", money_account_id=drawer)
    add(client, entry_type="income", amount="300.00", money_account_id=bank,
        other_account_id=acct(db, tenant, "Other income"))
    add(client, entry_type="expense", amount="200.00", money_account_id=drawer,
        other_account_id=acct(db, tenant, "Food"))

    fake_clock.advance(days=1)
    book = day(client, "2026-11-17")
    assert book["money_in"] == [] and book["money_out"] == []
    assert {a["name"]: a["opening"] for a in book["accounts"]} == {"Cash drawer": "4800.00", "SBI current": "300.00"}
    assert book["opening_balance"] == "5100.00"


def test_the_day_is_the_lodges_calendar_day(db, client, tenant, manager, fake_clock):
    # 20:00 UTC on the 16th is 01:30 on the 17th in India (the tenant's default timezone).
    login(db, client, manager)
    fake_clock.set(datetime(2026, 11, 16, 20, 0, tzinfo=timezone.utc))
    entry = add(client, entry_type="opening_balance", amount="100.00",
                money_account_id=acct(db, tenant, "Cash drawer")).json()
    assert entry["business_date"] == "2026-11-17"
    assert day(client, "2026-11-16")["money_in"] == []
    assert client.get("/cashbook").json()["date"] == "2026-11-17"


def test_backdated_entry_lands_on_its_own_day(db, client, tenant, manager, fake_clock):
    login(db, client, manager)
    yesterday = (fake_clock.now() - timedelta(days=1)).isoformat()
    res = add(client, entry_type="expense", amount="80.00", money_account_id=acct(db, tenant, "Cash drawer"),
              other_account_id=acct(db, tenant, "Laundry"), occurred_at=yesterday)
    assert res.status_code == 201, res.json()
    assert len(day(client, "2026-11-15")["money_out"]) == 1
    assert day(client)["opening_balance"] == "-80.00"


@pytest.mark.parametrize("delta,code", [(timedelta(hours=1), "time_in_future"),
                                        (timedelta(days=-31), "time_too_old")])
def test_entry_time_limits(db, client, tenant, manager, fake_clock, delta, code):
    login(db, client, manager)
    res = add(client, entry_type="opening_balance", amount="10.00", money_account_id=acct(db, tenant, "Cash drawer"),
              occurred_at=(fake_clock.now() + delta).isoformat())
    assert (res.status_code, res.json()["code"]) == (422, code)


# --- reversing a hand entry ------------------------------------------------------------

def test_reverse_a_hand_entry_once_with_a_reason(db, client, tenant, manager):
    login(db, client, manager)
    entry_id = add(client, entry_type="expense", amount="250.00", money_account_id=acct(db, tenant, "Cash drawer"),
                   other_account_id=acct(db, tenant, "Supplies")).json()["id"]
    res = client.post(f"/cashbook/entries/{entry_id}/reverse", json={"reason": "Entered twice"})
    assert res.status_code == 201, res.json()
    reversal = res.json()
    assert (reversal["debit_account_name"], reversal["credit_account_name"]) == ("Cash drawer", "Supplies")
    assert reversal["reversed_entry_type"] == "expense"

    book = day(client)
    assert book["money_out"][0]["is_reversed"] is True
    assert [e["id"] for e in book["corrections"]] == [reversal["id"]]
    assert (book["total_in"], book["total_out"], book["closing_balance"], book["spent"]) == \
        ("0.00", "0.00", "0.00", "0.00")

    again = client.post(f"/cashbook/entries/{entry_id}/reverse", json={"reason": "again"})
    assert (again.status_code, again.json()["code"]) == (409, "already_reversed")
    of_reversal = client.post(f"/cashbook/entries/{reversal['id']}/reverse", json={"reason": "x"})
    assert (of_reversal.status_code, of_reversal.json()["code"]) == (422, "cannot_reverse_reversal")
    blank = client.post(f"/cashbook/entries/{entry_id}/reverse", json={"reason": "   "})
    assert blank.status_code == 422


def test_reversing_an_earlier_days_entry_is_a_correction_today(db, client, tenant, manager, fake_clock):
    login(db, client, manager)
    entry_id = add(client, entry_type="expense", amount="250.00", money_account_id=acct(db, tenant, "Cash drawer"),
                   other_account_id=acct(db, tenant, "Supplies")).json()["id"]
    fake_clock.advance(days=1)
    client.post(f"/cashbook/entries/{entry_id}/reverse", json={"reason": "Never paid"})

    yesterday = day(client, DAY)  # closed: unchanged, the expense still counts there
    assert (yesterday["total_out"], yesterday["closing_balance"], yesterday["spent"]) == ("250.00", "-250.00", "250.00")
    today = day(client, "2026-11-17")
    assert (today["opening_balance"], today["total_in"], today["total_out"]) == ("-250.00", "0.00", "0.00")
    assert (today["total_corrections"], today["closing_balance"], today["spent"]) == ("250.00", "0.00", "0.00")
    assert today["accounts"][0]["corrections"] == "250.00"


# --- starting balance: once per money account (owner, 2026-11-29) --------------------------

def test_starting_balance_once_per_account(db, client, tenant, manager):
    bank = add_bank(db, tenant, "SBI current", ())
    login(db, client, manager)
    drawer = acct(db, tenant, "Cash drawer")
    first = add(client, entry_type="opening_balance", amount="5000.00", money_account_id=drawer)
    assert first.status_code == 201
    again = add(client, entry_type="opening_balance", amount="100.00", money_account_id=drawer)
    assert (again.status_code, again.json()["code"]) == (409, "starting_balance_exists")
    assert add(client, entry_type="opening_balance", amount="900.00", money_account_id=bank).status_code == 201

    flags = {a["name"]: a["has_starting_balance"] for a in client.get("/accounts").json() if a["is_money"]}
    assert flags == {"Cash drawer": True, "SBI current": True}

    # A wrong one is reversed, then a new one is allowed.
    client.post(f"/cashbook/entries/{first.json()['id']}/reverse", json={"reason": "Miscounted"})
    assert add(client, entry_type="opening_balance", amount="4800.00", money_account_id=drawer).status_code == 201


# --- count corrections (owner, 2026-11-29) ------------------------------------------------

def test_counting_less_than_the_books_corrects_the_drawer(db, client, tenant, manager):
    login(db, client, manager)
    drawer = acct(db, tenant, "Cash drawer")
    add(client, entry_type="opening_balance", amount="5000.00", money_account_id=drawer)
    res = client.post("/cashbook/corrections", json={"money_account_id": drawer, "counted_amount": "4800.00",
                                                     "description": "Evening count"})
    assert res.status_code == 201, res.json()
    entry = res.json()
    assert (entry["entry_type"], entry["amount"]) == ("adjustment", "200.00")
    assert (entry["debit_account_name"], entry["credit_account_name"]) == ("Cash over / short", "Cash drawer")
    assert entry["description"] == "Counted 4800.00, the books said 5000.00 · Evening count"

    book = day(client)
    assert balances(book)["Cash drawer"] == "4800.00"
    assert (book["total_out"], book["total_corrections"], book["spent"]) == ("0.00", "-200.00", "0.00")
    assert db.query(AuditEvent).filter_by(action="cashbook.balance_corrected").count() == 1


def test_counting_more_than_the_books_and_counting_the_same(db, client, tenant, manager):
    login(db, client, manager)
    drawer = acct(db, tenant, "Cash drawer")
    more = client.post("/cashbook/corrections", json={"money_account_id": drawer, "counted_amount": "150.00"})
    assert (more.json()["debit_account_name"], more.json()["amount"]) == ("Cash drawer", "150.00")
    same = client.post("/cashbook/corrections", json={"money_account_id": drawer, "counted_amount": "150.00"})
    assert (same.status_code, same.json()["code"]) == (422, "nothing_to_correct")


def test_a_correction_needs_a_money_account(db, client, tenant, manager):
    login(db, client, manager)
    res = client.post("/cashbook/corrections",
                      json={"money_account_id": acct(db, tenant, "Food"), "counted_amount": "10.00"})
    assert (res.status_code, res.json()["code"]) == (422, "not_a_money_account")


# --- accounts and methods --------------------------------------------------------------

def test_accounts_add_rename_and_rules(db, client, tenant, manager):
    login(db, client, manager)
    res = client.post("/accounts", json={"name": "HDFC savings", "kind": "asset", "is_money": True})
    assert res.status_code == 201, res.json()
    hdfc = res.json()["id"]
    assert client.patch(f"/accounts/{hdfc}", json={"name": "HDFC"}).json()["name"] == "HDFC"

    dup = client.post("/accounts", json={"name": "hdfc", "kind": "expense"})
    assert (dup.status_code, dup.json()["code"]) == (409, "account_name_taken")
    not_asset = client.post("/accounts", json={"name": "Wallet", "kind": "expense", "is_money": True})
    assert (not_asset.status_code, not_asset.json()["code"]) == (422, "money_must_be_asset")
    system = client.patch(f"/accounts/{acct(db, tenant, 'Guest receivables')}", json={"name": "Debtors"})
    assert (system.status_code, system.json()["code"]) == (409, "system_account")


def test_a_money_account_with_active_methods_cannot_be_deactivated(db, client, tenant, manager):
    login(db, client, manager)
    res = client.patch(f"/accounts/{acct(db, tenant, 'Cash drawer')}", json={"is_active": False})
    assert (res.status_code, res.json()["code"]) == (409, "account_in_use")
    assert res.json()["details"] == {"payment_methods": ["Cash"]}


def test_methods_land_in_a_money_account_and_can_move(db, client, tenant, manager):
    bank = add_bank(db, tenant, "SBI current", ())
    login(db, client, manager)
    res = client.post("/payment-methods", json={"name": "GPay", "account_id": bank})
    assert res.status_code == 201, res.json()
    assert res.json()["account_name"] == "SBI current"
    wrong = client.post("/payment-methods", json={"name": "Coupon", "account_id": acct(db, tenant, "Food")})
    assert (wrong.status_code, wrong.json()["code"]) == (422, "not_a_money_account")

    stay_id = check_in(db, client, tenant)
    pay(client, stay_id, "100.00", "GPay")
    client.patch(f"/payment-methods/{res.json()['id']}", json={"account_id": acct(db, tenant, "Cash drawer")})
    pay(client, stay_id, "50.00", "GPay")
    # The first payment stays in SBI; only the later one goes to the drawer.
    assert balances(day(client)) == {"Cash drawer": "50.00", "SBI current": "100.00"}


def test_receptionist_sees_methods_but_not_the_cashbook(db, client, tenant):
    login(db, client, make_user(db, tenant, role_code="receptionist"))
    assert [m["name"] for m in client.get("/payment-methods").json()] == ["Cash"]
    assert client.get("/cashbook").status_code == 403
    assert client.post("/accounts", json={"name": "X", "kind": "expense"}).status_code == 403
    assert client.post("/payment-methods", json={"name": "X", "account_id": 1}).status_code == 403


def test_a_new_lodge_starts_with_its_books(db):
    tenant, _ = tenant_service.create_tenant(
        db, name="New Lodge", contact_email="new@example.com", contact_phone="9000000000", address=None,
        admin_email="new-admin@example.com", admin_name="Admin", admin_password="password123")
    accounts = {a.name: (a.kind, a.is_money, a.system_code) for a in db.query(Account).filter_by(tenant_id=tenant.id)}
    assert accounts["Cash drawer"] == ("asset", True, None)
    assert accounts["Guest receivables"] == ("asset", False, "guest_receivables")
    assert accounts["Opening balance"] == ("equity", False, "opening_balance_equity")
    assert accounts["Cash over / short"] == ("expense", False, "cash_over_short")
    assert accounts["Electricity"][0] == "expense"
    [cash] = db.query(PaymentMethod).filter_by(tenant_id=tenant.id).all()
    assert cash.name == "Cash"


def test_ledger_rows_are_append_only(db, client, tenant, manager):
    login(db, client, manager)
    add(client, entry_type="opening_balance", amount="10.00", money_account_id=acct(db, tenant, "Cash drawer"))
    with pytest.raises(DBAPIError, match="append-only"):
        with db.begin_nested():
            db.execute(text("UPDATE ledger_entries SET amount = 1"))
