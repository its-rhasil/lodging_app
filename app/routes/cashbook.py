"""Bookkeeping (docs/bookkeeping-design.md, owner 2026-11-28): accounts, payment methods, the
Cashbook day, hand entries and reversals.

>>> EXPLANATION (review note; delete this block once agreed) >>>
Three routers in this file (each is in app.main.ROUTERS):
- /accounts         GET cashbook.view; POST, PATCH cashbook.record (manager + admin)
- /payment-methods  GET folio.view (the desk picks a method on every payment);
                    POST, PATCH cashbook.record
- /cashbook         GET ?date= cashbook.view; POST /entries cashbook.record;
                    POST /corrections cashbook.record (count correction, 2026-11-29);
                    POST /entries/{id}/reverse cashbook.reverse
Guest payments and refunds have no endpoint here: the folio endpoints write them
(/stays/{id}/folio/payments, /refunds, /reverse).
The query parameter is called "date" in the URL; in Python it is `day`, so it doesn't
hide the `date` type.
<<< EXPLANATION <<<
"""
from datetime import date, datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.clock import get_now
from app.core.deps import require_permission
from app.core.principal import Principal
from app.core.request_context import RequestMeta, get_request_meta
from app.database import get_db
from app.schemas.cashbook import (
    AccountIn, AccountOut, AccountUpdate, CashbookDayOut, CorrectionIn, EntryIn, EntryOut, MethodIn, MethodOut,
    MethodUpdate, ReverseEntryIn,
)
from app.service import cashbook_service

router = APIRouter(prefix="/cashbook", tags=["cashbook"])
accounts_router = APIRouter(prefix="/accounts", tags=["cashbook"])
methods_router = APIRouter(prefix="/payment-methods", tags=["cashbook"])
can_view = require_permission("cashbook.view")
can_record = require_permission("cashbook.record")


# --- the cashbook day and hand entries ------------------------------------------

@router.get("", response_model=CashbookDayOut)
def view_day(day: date | None = Query(None, alias="date"), principal: Principal = Depends(can_view),
             db: Session = Depends(get_db), now: datetime = Depends(get_now)):
    return cashbook_service.day_view(db, principal, day, now=now)


@router.post("/entries", response_model=EntryOut, status_code=201)
def add_entry(payload: EntryIn, principal: Principal = Depends(can_record),
              db: Session = Depends(get_db), now: datetime = Depends(get_now),
              meta: RequestMeta = Depends(get_request_meta)):
    return cashbook_service.add_entry(db, principal, now=now, meta=meta, **payload.model_dump())


@router.post("/corrections", response_model=EntryOut, status_code=201)
def correct_balance(payload: CorrectionIn, principal: Principal = Depends(can_record),
                    db: Session = Depends(get_db), now: datetime = Depends(get_now),
                    meta: RequestMeta = Depends(get_request_meta)):
    """Count correction: the amount actually counted in a money account (owner, 2026-11-29)."""
    return cashbook_service.correct_balance(db, principal, now=now, meta=meta, **payload.model_dump())


@router.post("/entries/{entry_id}/reverse", response_model=EntryOut, status_code=201)
def reverse_entry(entry_id: int, payload: ReverseEntryIn,
                  principal: Principal = Depends(require_permission("cashbook.reverse")),
                  db: Session = Depends(get_db), now: datetime = Depends(get_now),
                  meta: RequestMeta = Depends(get_request_meta)):
    return cashbook_service.reverse_entry(db, principal, entry_id, now=now, meta=meta, **payload.model_dump())


# --- accounts --------------------------------------------------------------------

@accounts_router.get("", response_model=list[AccountOut])
def list_accounts(principal: Principal = Depends(can_view), db: Session = Depends(get_db)):
    return cashbook_service.list_accounts(db, principal)


@accounts_router.post("", response_model=AccountOut, status_code=201)
def create_account(payload: AccountIn, principal: Principal = Depends(can_record),
                   db: Session = Depends(get_db), meta: RequestMeta = Depends(get_request_meta)):
    return cashbook_service.create_account(db, principal, meta=meta, **payload.model_dump())


@accounts_router.patch("/{account_id}", response_model=AccountOut)
def update_account(account_id: int, payload: AccountUpdate, principal: Principal = Depends(can_record),
                   db: Session = Depends(get_db), meta: RequestMeta = Depends(get_request_meta)):
    return cashbook_service.update_account(db, principal, account_id, payload.model_dump(exclude_unset=True),
                                           meta=meta)


# --- payment methods ---------------------------------------------------------------

@methods_router.get("", response_model=list[MethodOut])
def list_methods(principal: Principal = Depends(require_permission("folio.view")),
                 db: Session = Depends(get_db)):
    return cashbook_service.list_methods(db, principal)


@methods_router.post("", response_model=MethodOut, status_code=201)
def create_method(payload: MethodIn, principal: Principal = Depends(can_record),
                  db: Session = Depends(get_db), meta: RequestMeta = Depends(get_request_meta)):
    return cashbook_service.create_method(db, principal, meta=meta, **payload.model_dump())


@methods_router.patch("/{method_id}", response_model=MethodOut)
def update_method(method_id: int, payload: MethodUpdate, principal: Principal = Depends(can_record),
                  db: Session = Depends(get_db), meta: RequestMeta = Depends(get_request_meta)):
    return cashbook_service.update_method(db, principal, method_id, payload.model_dump(exclude_unset=True),
                                          meta=meta)
