"""Guest register (owner, 2026-11-28).

>>> EXPLANATION (review note; delete this block once agreed) >>>
- GET /guest-register         stay.view (receptionist included: the night desk can show it)
- GET /guest-register/export  register.export (manager + admin): a CSV file download
Same filters on both: mode (check_in | staying), date_from, date_to (YYYY-MM-DD, the lodge's
days), status (all | active | checked_out | cancelled), q (name, phone or room). The page
view adds limit / offset; the export needs both dates. See app/service/register_service.py.
<<< EXPLANATION <<<
"""
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.core.clock import get_now
from app.core.deps import require_permission
from app.core.principal import Principal
from app.core.request_context import RequestMeta, get_request_meta
from app.database import get_db
from app.schemas.register import RegisterRow
from app.service import register_service

router = APIRouter(prefix="/guest-register", tags=["guest register"])
Mode = Literal["check_in", "staying"]
Status = Literal["all", "active", "checked_out", "cancelled"]


@router.get("", response_model=list[RegisterRow])
def view_register(mode: Mode = "check_in", date_from: date | None = None, date_to: date | None = None,
                  status: Status = "all", q: str | None = Query(None, max_length=100),
                  limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
                  principal: Principal = Depends(require_permission("stay.view")),
                  db: Session = Depends(get_db), now: datetime = Depends(get_now)):
    return register_service.register(db, principal, mode=mode, date_from=date_from, date_to=date_to,
                                     status=status, q=q, limit=limit, offset=offset, now=now)


@router.get("/export")
def export_register(mode: Mode = "check_in", date_from: date | None = None, date_to: date | None = None,
                    status: Status = "all", q: str | None = Query(None, max_length=100),
                    principal: Principal = Depends(require_permission("register.export")),
                    db: Session = Depends(get_db), now: datetime = Depends(get_now),
                    meta: RequestMeta = Depends(get_request_meta)):
    filename, content = register_service.export(db, principal, mode=mode, date_from=date_from, date_to=date_to,
                                                status=status, q=q, now=now, meta=meta)
    return Response(content=content, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})
