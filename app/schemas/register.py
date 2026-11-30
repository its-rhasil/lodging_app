"""Guest register row (owner, 2026-11-28). See app/service/register_service.py."""
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel


class RegisterRow(BaseModel):
    stay_id: int
    bill_number: str | None  # given at checkout once bill numbering exists (later)
    status: str
    room_number: str
    guest_name: str
    guest_phone: str
    guest_email: str | None
    guest_address: str | None
    occupancy: int
    plan_name: str
    period_hours: int
    rate: Decimal          # agreed price per period
    listed_rate: Decimal   # rate-table price per period (higher = a discount was given)
    check_in_at: datetime
    expected_checkout_at: datetime | None
    checkout_at: datetime | None
    room_periods: int      # days / blocks charged (reversed ones not counted)
    charged: Decimal       # room charges + charges - waivers
    paid: Decimal          # payments - refunds
    balance: Decimal
