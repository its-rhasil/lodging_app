"""Bookkeeping, Level 2 (docs/bookkeeping-design.md, owner 2026-11-28): accounts, payment
methods and the ledger. The Cashbook page is a view of the ledger's money accounts.

>>> EXPLANATION (review note; delete this block once agreed) >>>
Three tables
- Account: every account the lodge's books use, with an accounting KIND:
    asset      Cash drawer, SBI current (is_money), Guest receivables (system)
    liability  (Level 3: GST payable, advance deposits)
    equity     Opening balance (system), Owner's drawings
    income     Other income (Level 3: room revenue)
    expense    Electricity, Salaries, Laundry, ...
  is_money marks the asset accounts where real money sits (drawer, bank, wallet): only
  those appear in the Cashbook and can receive payment methods. system_code marks the two
  accounts the app posts to itself (Guest receivables, Opening balance): they can't be
  renamed or deactivated.
- PaymentMethod: how a guest pays, named by the lodge (Cash, GPay, NEFT), each landing in
  one money account. GPay and NEFT can both land in "SBI current".
- LedgerEntry: one money event = ONE row naming TWO accounts and one amount:
    debit_account   the account that goes up   (where the money went / what it was for)
    credit_account  the account it came from
  e.g. electricity bill from the drawer: debit Electricity, credit Cash drawer.
  Debits always equal credits (one of each, same amount): double-entry bookkeeping in its
  simplest form, so Level 3 (P&L, balance sheet) needs no redesign.

Why entry_type exists if the accounts say what happened
- It says WHY (guest payment, expense, cash out, transfer ...), which the screens and the
  rules need: the service checks per type which kinds of account may be used (the database
  can't see an account's kind through a foreign key). The accounts say WHAT moved.

Same guarantees as before
- Append-only (trigger in ddl.py); corrections are 'reversal' rows that swap the accounts.
- business_date = the lodge's calendar day, stored when written.
- Every link is a composite (tenant_id, x) foreign key: same lodge only.
- Guest money points at its folio row (unique: never entered twice).

Performance (ix_ledger_tenant_day)
- (tenant_id, business_date, id) INCLUDE (debit_account_id, credit_account_id, amount): the
  day view reads one narrow slice; opening balances are two grouped sums answered from the
  index alone. ~50 entries a day per lodge stays fast for years.
<<< EXPLANATION <<<
"""
from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, Column, Date, DateTime, ForeignKey, ForeignKeyConstraint, Index,
    Integer, Numeric, String, UniqueConstraint, text,
)
from sqlalchemy.sql import func

from app.database import Base
from app.models.folio import _sql_list

ACCOUNT_KINDS = ("asset", "liability", "equity", "income", "expense")
# code -> (default name, kind). The app posts to these itself.
SYSTEM_ACCOUNTS = {
    "guest_receivables": ("Guest receivables", "asset"),
    "opening_balance_equity": ("Opening balance", "equity"),
    # The other side of a count correction (owner, 2026-11-29): money missing from / found in an
    # account when it was counted.
    "cash_over_short": ("Cash over / short", "expense"),
}

# "opening_balance" is shown as "Starting balance", "cash_out" as "Owner withdrawal" and
# "adjustment" as "Count correction" (owner, 2026-11-29); the stored codes stay.
ENTRY_TYPES = ("guest_payment", "guest_refund", "expense", "income", "opening_balance", "cash_out",
               "transfer", "adjustment", "reversal")
# Written by the folio; entered by hand on the Cashbook page.
FOLIO_TYPES = ("guest_payment", "guest_refund")
MANUAL_TYPES = ("expense", "income", "opening_balance", "cash_out", "transfer", "adjustment")


class Account(Base):
    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_accounts_tenant_id_id"),
        CheckConstraint(f"kind IN ({_sql_list(ACCOUNT_KINDS)})", name="ck_account_kind"),
        CheckConstraint("length(trim(name)) > 0", name="ck_account_name"),
        # Only assets can hold money (drawer, bank).
        CheckConstraint("NOT is_money OR kind = 'asset'", name="ck_account_money_is_asset"),
        CheckConstraint(
            f"system_code IS NULL OR system_code IN ({_sql_list(tuple(SYSTEM_ACCOUNTS))})",
            name="ck_account_system_code",
        ),
        Index("uq_account_system_code", "tenant_id", "system_code", unique=True,
              postgresql_where=text("system_code IS NOT NULL")),
    )

    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False)
    name = Column(String, nullable=False)
    kind = Column(String, nullable=False)
    is_money = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    system_code = Column(String)  # NULL for the lodge's own accounts
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


Index("uq_account_name", Account.tenant_id, func.lower(Account.name), unique=True)


class PaymentMethod(Base):
    __tablename__ = "payment_methods"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_payment_methods_tenant_id_id"),
        ForeignKeyConstraint(
            ["tenant_id", "account_id"], ["accounts.tenant_id", "accounts.id"],
            name="fk_payment_methods_account",
        ),
        CheckConstraint("length(trim(name)) > 0", name="ck_payment_method_name"),
    )

    id = Column(Integer, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False)
    name = Column(String, nullable=False)
    account_id = Column(Integer, nullable=False)  # a money account (checked by the service)
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


Index("uq_payment_method_name", PaymentMethod.tenant_id, func.lower(PaymentMethod.name), unique=True)


class LedgerEntry(Base):
    __tablename__ = "ledger_entries"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_ledger_entries_tenant_id_id"),
        ForeignKeyConstraint(
            ["tenant_id", "debit_account_id"], ["accounts.tenant_id", "accounts.id"],
            name="fk_ledger_entries_debit_account",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "credit_account_id"], ["accounts.tenant_id", "accounts.id"],
            name="fk_ledger_entries_credit_account",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "payment_method_id"], ["payment_methods.tenant_id", "payment_methods.id"],
            name="fk_ledger_entries_payment_method",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "folio_transaction_id"],
            ["folio_transactions.tenant_id", "folio_transactions.id"],
            name="fk_ledger_entries_folio_transaction",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "related_entry_id"], ["ledger_entries.tenant_id", "ledger_entries.id"],
            name="fk_ledger_entries_related",
        ),
        UniqueConstraint("folio_transaction_id", name="uq_ledger_folio_transaction"),
        CheckConstraint(f"entry_type IN ({_sql_list(ENTRY_TYPES)})", name="ck_ledger_entry_type"),
        CheckConstraint("amount > 0", name="ck_ledger_amount"),
        CheckConstraint("debit_account_id <> credit_account_id", name="ck_ledger_accounts_differ"),
        # Guest money always points at its folio row and its method; hand entries never do.
        # A reversal does only when it mirrors a folio reversal.
        CheckConstraint(
            f"(entry_type IN ({_sql_list(FOLIO_TYPES)})"
            " AND folio_transaction_id IS NOT NULL AND payment_method_id IS NOT NULL)"
            f" OR (entry_type IN ({_sql_list(MANUAL_TYPES)})"
            " AND folio_transaction_id IS NULL AND payment_method_id IS NULL)"
            " OR entry_type = 'reversal'",
            name="ck_ledger_folio_link",
        ),
        CheckConstraint("(entry_type = 'reversal') = (related_entry_id IS NOT NULL)", name="ck_ledger_related"),
        CheckConstraint("related_entry_id IS NULL OR related_entry_id < id", name="ck_ledger_related_earlier"),
        CheckConstraint(
            "entry_type <> 'reversal' OR (reason IS NOT NULL AND length(trim(reason)) > 0)",
            name="ck_ledger_reason_required",
        ),
        Index(
            "uq_one_ledger_reversal_per_entry", "related_entry_id",
            unique=True, postgresql_where=text("entry_type = 'reversal'"),
        ),
        Index(
            "ix_ledger_tenant_day", "tenant_id", "business_date", "id",
            postgresql_include=["debit_account_id", "credit_account_id", "amount"],
        ),
    )

    id = Column(BigInteger, primary_key=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False)
    entry_type = Column(String, nullable=False)
    debit_account_id = Column(Integer, nullable=False)   # goes up: where the money went / what for
    credit_account_id = Column(Integer, nullable=False)  # where it came from
    amount = Column(Numeric(12, 2), nullable=False)
    # When the money moved, and the lodge's calendar day of that moment.
    occurred_at = Column(DateTime(timezone=True), nullable=False)
    business_date = Column(Date, nullable=False)
    payment_method_id = Column(Integer)      # guest money (and its reversals): how it came
    folio_transaction_id = Column(BigInteger)  # guest money: its folio row
    related_entry_id = Column(BigInteger)    # reversals: the entry cancelled
    description = Column(String)   # e.g. "Room 101 · Ravi Kumar" or "November bill"
    reference = Column(String)     # bill number, UPI id, ...
    reason = Column(String)
    created_by_user_id = Column(Integer, ForeignKey("users.id"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
