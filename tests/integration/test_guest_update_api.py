"""Correcting a guest's details after check-in: PATCH /guests/{id} (owner, 2026-11-26)."""
import pytest

from app.models import AuditEvent, Guest
from tests.factories import log_in, make_guest, make_tenant, make_user


@pytest.fixture
def tenant(db):
    return make_tenant(db)


@pytest.fixture
def guest(db, tenant):
    g = make_guest(db, tenant, phone="+919876543210")
    g.full_name, g.email, g.address = "Ravi Kumr", "ravi@example.com", "Kochi"
    db.flush()
    return g


def login(db, client, user):
    log_in(client, db, user)
    db.commit()


def patch(client, guest, **body):
    return client.patch(f"/guests/{guest.id}", json=body)


def test_receptionist_corrects_only_what_was_sent(db, client, tenant, guest):
    login(db, client, make_user(db, tenant, role_code="receptionist"))
    res = patch(client, guest, full_name="  Ravi Kumar ")
    assert res.status_code == 200, res.json()
    assert res.json()["full_name"] == "Ravi Kumar"
    assert res.json()["phone"] == "+919876543210"  # not sent, unchanged
    audit = db.query(AuditEvent).filter_by(action="guest.updated").one()
    assert audit.changes == {"full_name": ["Ravi Kumr", "Ravi Kumar"]}
    assert audit.summary == "Guest Ravi Kumar · Updated"


def test_phone_is_normalised_like_at_check_in(db, client, tenant, guest):
    login(db, client, make_user(db, tenant))
    res = patch(client, guest, phone="098765-43211")
    assert res.status_code == 200, res.json()
    assert res.json()["phone"] == "+919876543211"


@pytest.mark.parametrize("body,code", [({"full_name": ""}, "field_required"),
                                       ({"full_name": None}, "field_required"),
                                       ({"phone": ""}, "invalid_phone"),
                                       ({"phone": None}, "invalid_phone")])
def test_name_and_phone_cannot_be_emptied(db, client, tenant, guest, body, code):
    login(db, client, make_user(db, tenant))
    res = patch(client, guest, **body)
    assert res.status_code == 422
    assert res.json()["code"] == code


def test_email_and_address_can_be_removed_and_email_is_lowercased(db, client, tenant, guest):
    login(db, client, make_user(db, tenant))
    assert patch(client, guest, email="Ravi.K@Example.COM").json()["email"] == "ravi.k@example.com"
    res = patch(client, guest, email=None, address="")
    assert (res.json()["email"], res.json()["address"]) == (None, None)


def test_invalid_email_and_too_long_name_are_rejected(db, client, tenant, guest):
    login(db, client, make_user(db, tenant))
    assert patch(client, guest, email="not-an-email").status_code == 422
    assert patch(client, guest, full_name="x" * 101).status_code == 422


def test_no_change_writes_no_audit_row(db, client, tenant, guest):
    login(db, client, make_user(db, tenant))
    assert patch(client, guest, full_name="Ravi Kumr").status_code == 200
    assert patch(client, guest).status_code == 200
    assert db.query(AuditEvent).filter_by(action="guest.updated").count() == 0


def test_another_tenants_guest_is_not_found(db, client, tenant, guest):
    other = make_tenant(db)
    login(db, client, make_user(db, other, role_code="tenant_admin"))
    assert patch(client, guest, full_name="Hacked").status_code == 404
    db.refresh(guest)
    assert db.get(Guest, guest.id).full_name == "Ravi Kumr"
