"""Guests (P6-1, DL-P05): phone normalisation, lookup by phone, creation at check-in.

Reuse is explicit (owner, 2026-11-16): the check-in screen looks guests up by phone and
sends guest_id to reuse one; without guest_id, check-in creates a new guest. A shared
family phone therefore never attaches the wrong name.
"""
import re

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.errors import NotFound, ValidationFailed
from app.core.principal import Principal
from app.core.request_context import RequestMeta
from app.models import Guest
from app.service import audit_service

INDIA_PREFIX = "+91"
_ALLOWED = re.compile(r"^\+?[\d\s\-().]+$")  # digits plus common separators, optional leading '+'
MIN_DIGITS, MAX_DIGITS = 7, 15               # E.164 allows at most 15 digits
LOOKUP_LIMIT = 20


def normalize_phone(raw: str) -> str:
    """India default (owner, 2026-11-16).

    Without '+': 10 digits, '0' + 10 digits, or '91' + 10 digits -> '+91XXXXXXXXXX'.
    With '+': '+' followed by the digits, as typed (e.g. '+44...').
    Anything else: the digits only. Must have 7-15 digits.
    """
    text = (raw or "").strip()
    if not text or not _ALLOWED.match(text):
        raise ValidationFailed("Enter a valid phone number.", code="invalid_phone")
    digits = re.sub(r"\D", "", text)
    if not MIN_DIGITS <= len(digits) <= MAX_DIGITS:
        raise ValidationFailed("Enter a valid phone number.", code="invalid_phone")

    if text.startswith("+"):
        return "+" + digits
    if len(digits) == 10:
        return INDIA_PREFIX + digits
    if len(digits) == 11 and digits.startswith("0"):
        return INDIA_PREFIX + digits[1:]
    if len(digits) == 12 and digits.startswith("91"):
        return "+" + digits
    return digits


def find_by_phone(db: Session, principal: Principal, phone: str) -> list[Guest]:
    """This tenant's guests with this phone (normalised), newest first."""
    return list(db.scalars(
        select(Guest)
        .where(Guest.tenant_id == principal.tenant_id, Guest.phone == normalize_phone(phone))
        .order_by(Guest.created_at.desc(), Guest.id.desc())
        .limit(LOOKUP_LIMIT)
    ))


def search(db: Session, principal: Principal, text: str) -> list[Guest]:
    """Guest search (Day 3): name contains the text, or phone contains its digits. Newest first."""
    text = (text or "").strip()
    if len(text) < 2:
        raise ValidationFailed("Type at least 2 characters.", code="search_too_short")
    conditions = [Guest.full_name.ilike(f"%{text}%")]
    digits = re.sub(r"\D", "", text)
    if len(digits) >= 3:
        conditions.append(Guest.phone.contains(digits))
    return list(db.scalars(
        select(Guest)
        .where(Guest.tenant_id == principal.tenant_id, or_(*conditions))
        .order_by(Guest.created_at.desc(), Guest.id.desc())
        .limit(LOOKUP_LIMIT)
    ))


def get_guest(db: Session, tenant_id: int, guest_id: int, lock: bool = False) -> Guest:
    """A guest of this tenant. Another tenant's guest is reported as not found."""
    query = select(Guest).where(Guest.tenant_id == tenant_id, Guest.id == guest_id)
    if lock:
        query = query.with_for_update()
    guest = db.scalars(query).first()
    if guest is None:
        raise NotFound("Guest not found.", code="guest_not_found")
    return guest


def create_guest(db: Session, tenant_id: int, *, full_name: str, phone: str,
                 email: str | None = None, address: str | None = None) -> Guest:
    """Adds and flushes only: check-in commits it (and audits it) together with the stay."""
    full_name = (full_name or "").strip()
    if not full_name:
        raise ValidationFailed("Guest name is required.", code="field_required", details={"field": "full_name"})
    guest = Guest(
        tenant_id=tenant_id, full_name=full_name, phone=normalize_phone(phone),
        email=(email or "").strip().lower() or None, address=(address or "").strip() or None,
    )
    db.add(guest)
    db.flush()
    return guest



def update_guest(db: Session, principal: Principal, guest_id: int, fields: dict, *,
                 meta: RequestMeta) -> Guest:
    """Correct a guest's details (owner, 2026-11-26). `fields` holds only what was sent.

    >>> EXPLANATION (review note; delete this block once agreed) >>>
    Only the fields SENT are touched
    - The route builds `fields` with exclude_unset, so a field that wasn't in the request
      isn't in `fields` at all, and its `if "x" in fields` block never runs. Changing only
      the phone never asks for the name.

    What each field allows when it IS sent
    - full_name: can't be emptied. "" or null -> 422 field_required.
    - phone:     can't be emptied; normalised exactly like at check-in (normalize_phone),
                 so "98765 43210" is saved as "+919876543210" and the guest is still found
                 by phone at the next check-in. Empty or invalid -> 422 invalid_phone.
    - email:     lowercased like in create_guest. null or "" removes it (stored as NULL).
    - address:   null or "" removes it (stored as NULL).

    Only real changes are saved
    - `changes` keeps a field only if its new value differs from the stored one. The edit
      dialog sends the whole form; an unchanged name is sent but isn't in `changes`, so
      the audit shows only what actually changed. No change at all -> return without
      writing and without an audit row.

    The guest is shared
    - A returning guest is reused at check-in (found by phone), so this ONE row belongs
      to every stay of this person, past ones included. Correcting a typo here fixes the
      name on all their bills. That is right for a typo; it is NOT the fix when the desk
      picked the wrong person at check-in (that needs changing the stay's guest instead).

    Locking: the guest row is locked (FOR UPDATE), so two people editing the same guest
    at once are applied one after the other, and each audit row shows the real "before".
    <<< EXPLANATION <<<
    """
    guest = get_guest(db, principal.tenant_id, guest_id, lock=True)

    clean = {}
    if "full_name" in fields:
        full_name = (fields["full_name"] or "").strip()
        if not full_name:
            raise ValidationFailed("Guest name is required.", code="field_required",
                                   details={"field": "full_name"})
        clean["full_name"] = full_name
    if "phone" in fields:
        clean["phone"] = normalize_phone(fields["phone"])
    if "email" in fields:
        clean["email"] = (fields["email"] or "").strip().lower() or None
    if "address" in fields:
        clean["address"] = (fields["address"] or "").strip() or None

    changes = {k: [getattr(guest, k), v] for k, v in clean.items() if getattr(guest, k) != v}
    if not changes:
        return guest
    for key, (_, new) in changes.items():
        setattr(guest, key, new)

    audit_service.record(
        db, action="guest.updated", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="guest", entity_id=guest.id, summary=f"Guest {guest.full_name} · Updated",
        changes=changes, meta=meta,
    )
    db.commit()
    return guest
