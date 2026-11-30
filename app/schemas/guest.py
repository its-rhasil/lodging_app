from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class GuestIn(BaseModel):
    """A new guest, sent with a check-in when no existing guest_id is reused."""
    full_name: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=1, max_length=25)  # normalised by guest_service.normalize_phone
    email: EmailStr | None = None
    address: str | None = Field(default=None, max_length=300)


class GuestOut(BaseModel):
    id: int
    full_name: str
    phone: str
    email: str | None
    address: str | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class GuestUpdate(BaseModel):
    """Correct a guest's details (owner, 2026-11-26). Send only what changes.

    Same limits as GuestIn. null for email/address removes it; full_name and phone can't be
    emptied (guest_service.update_guest refuses with 422).
    """
    full_name: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=25)  # normalised by guest_service.normalize_phone
    email: EmailStr | None = None
    address: str | None = Field(default=None, max_length=300)
