"""Guests: lookup by phone (check-in reuse, P6-1), search by name/phone (guest.view),
and correcting a guest's details (guest.update, owner 2026-11-26)."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.deps import require_permission
from app.core.errors import ValidationFailed
from app.core.principal import Principal
from app.core.request_context import RequestMeta, get_request_meta
from app.database import get_db
from app.schemas.guest import GuestOut, GuestUpdate
from app.service import guest_service

router = APIRouter(prefix="/guests", tags=["guests"])
can_view = require_permission("guest.view")
can_update = require_permission("guest.update")


@router.get("", response_model=list[GuestOut])
def find_guests(phone: str | None = Query(None, min_length=1, max_length=25),
                q: str | None = Query(None, max_length=100),
                principal: Principal = Depends(can_view), db: Session = Depends(get_db)):
    """?phone= exact match after normalisation (check-in reuse); ?q= name or partial phone."""
    if (phone is None) == (q is None):
        raise ValidationFailed("Send either phone or q.", code="invalid_query")
    if phone is not None:
        return guest_service.find_by_phone(db, principal, phone)
    return guest_service.search(db, principal, q)



@router.patch("/{guest_id}", response_model=GuestOut)
def update_guest_details(guest_id: int, payload: GuestUpdate,
                         principal: Principal = Depends(can_update), db: Session = Depends(get_db),
                         meta: RequestMeta = Depends(get_request_meta)):
    # exclude_unset: only the fields the client sent (see guest_service.update_guest).
    return guest_service.update_guest(db, principal, guest_id, payload.model_dump(exclude_unset=True),
                                      meta=meta)
