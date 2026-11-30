"""Bookkeeping requests and responses: accounts, payment methods, cashbook entries and the day
(docs/bookkeeping-design.md, owner 2026-11-28).

>>> EXPLANATION (review note; delete this block once agreed) >>>
Accounts and methods
- AccountIn: name, kind (asset/liability/equity/income/expense) and is_money (only for an
  asset where real money sits: drawer, bank). The kind can't be changed later.
- AccountUpdate: rename and/or (de)activate. System accounts refuse both (service).
- MethodIn / MethodUpdate: a name and the money account it lands in.

EntryIn: what the Cashbook page sends for a hand entry. Two account fields:
- money_account_id: always a money account. Expense: paid FROM. Income / opening balance:
  INTO. Cash out / transfer: FROM.
- other_account_id: expense -> an expense account; income -> an income account;
  cash_out -> an equity account (e.g. Owner's drawings); transfer -> another money account;
  opening_balance -> not used (the app uses the system "Opening balance" account).
The service turns these into the entry's debit and credit accounts.

CashbookDayOut: one calendar day, per money account (opening, in, out, closing), the two
sides (money_in = entries whose debit is a money account, money_out = credit is one; a
transfer appears on both), lodge totals, and spent / moved_out / refunds. All money is
Decimal, added up on the server.
<<< EXPLANATION <<<
"""
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field

from app.schemas.folio import Amount

AccountKind = Literal["asset", "liability", "equity", "income", "expense"]
ManualEntryType = Literal["expense", "income", "opening_balance", "cash_out", "transfer"]


# --- accounts ------------------------------------------------------------------

class AccountIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    kind: AccountKind
    is_money: bool = False


class AccountUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    is_active: bool | None = None


class AccountOut(BaseModel):
    id: int
    name: str
    kind: str
    is_money: bool
    system_code: str | None
    is_active: bool
    has_starting_balance: bool  # money accounts: a live (not reversed) starting balance exists
    created_at: datetime


# --- payment methods -----------------------------------------------------------

class MethodIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    account_id: int


class MethodUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    account_id: int | None = None
    is_active: bool | None = None


class MethodOut(BaseModel):
    id: int
    name: str
    account_id: int
    account_name: str
    is_active: bool
    created_at: datetime


# --- entries ---------------------------------------------------------------------

class EntryIn(BaseModel):
    entry_type: ManualEntryType
    amount: Decimal = Amount
    money_account_id: int
    other_account_id: int | None = None
    description: str | None = Field(default=None, max_length=200)
    reference: str | None = Field(default=None, max_length=100)
    occurred_at: AwareDatetime | None = None


class CorrectionIn(BaseModel):
    """Count correction (owner, 2026-11-29): what was actually COUNTED in a money account."""
    money_account_id: int
    counted_amount: Decimal = Field(ge=0, max_digits=10, decimal_places=2)  # an empty drawer is 0
    description: str | None = Field(default=None, max_length=200)
    occurred_at: AwareDatetime | None = None


class ReverseEntryIn(BaseModel):
    reason: str = Field(min_length=1, max_length=500)


class EntryOut(BaseModel):
    id: int
    entry_type: str
    amount: Decimal
    occurred_at: datetime
    business_date: date
    debit_account_id: int
    debit_account_name: str
    credit_account_id: int
    credit_account_name: str
    payment_method_name: str | None  # guest money: how it came
    description: str | None
    reference: str | None
    related_entry_id: int | None
    reversed_entry_type: str | None  # reversals only: the type of the entry it cancels
    reason: str | None
    stay_id: int | None  # guest money only: the stay to open
    created_by_name: str | None
    is_reversed: bool


class AccountDay(BaseModel):
    account_id: int
    name: str
    is_active: bool
    opening: Decimal
    money_in: Decimal
    money_out: Decimal
    corrections: Decimal  # + / - from reversals of earlier days and count corrections
    closing: Decimal      # opening + money_in - money_out + corrections


class CashbookDayOut(BaseModel):
    date: date
    opening_balance: Decimal
    total_in: Decimal          # real money in (no reversals, no same-day reversed entries)
    total_out: Decimal         # real money out (same)
    total_corrections: Decimal
    closing_balance: Decimal   # opening + in - out + corrections
    accounts: list[AccountDay]
    money_in: list[EntryOut]   # into a money account (struck through if reversed)
    money_out: list[EntryOut]  # out of a money account
    corrections: list[EntryOut]  # reversals and count corrections made this day
    spent: Decimal       # expenses (owner withdrawals, transfers and corrections are not spending)
    moved_out: Decimal   # owner withdrawals
    refunds: Decimal     # guest refunds
