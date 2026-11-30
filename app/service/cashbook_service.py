"""Bookkeeping, Level 2 (docs/bookkeeping-design.md, owner 2026-11-28): accounts, payment methods,
the ledger, and the Cashbook day (a view of the money accounts).

>>> EXPLANATION (review note; delete this block once agreed) >>>
Starting books (seed_books)
- Every new lodge gets the two system accounts (Guest receivables, Opening balance), a
  "Cash drawer" money account, Owner's drawings, Other income, nine expense accounts and one
  payment method "Cash" -> Cash drawer. create_tenant calls it in the same commit. Existing
  lodges get the same (plus "Bank" and their old methods) from the migration.

How each entry type turns into debit / credit (design §6)
    guest_payment    debit: the method's money account   credit: Guest receivables
    guest_refund     debit: Guest receivables             credit: the method's money account
    expense          debit: an expense account            credit: a money account (paid from)
    income           debit: a money account (into)        credit: an income account
    opening_balance  debit: a money account (into)        credit: Opening balance (system)
    cash_out         debit: an equity account (Owner's drawings)  credit: a money account
    transfer         debit: the other money account (to)  credit: a money account (from)
    reversal         the original's two accounts, swapped
- The kind of account each type may use is checked here (_counter_account): the database
  can't see an account's kind through a foreign key.
- Guest money is written by folio_service in the SAME transaction as the folio row (these
  functions only add + flush; the folio function commits once). Hand entries: one entry +
  one audit row, one commit.

Accounts and methods
- Names unique per lodge ignoring case (uq_account_name / uq_payment_method_name -> 409).
- Never deleted, only deactivated. System accounts can't be renamed or deactivated. A money
  account an active method still lands in can't be deactivated (account_in_use), and a
  method can only land in an active money account.
- A method's account can change: only future payments go to the new one, because each
  ledger entry stores its own accounts.

The day (day_view)
- Query 1: the day's entries with both accounts, the method, who, the stay and whether
  reversed. Query 2+3: opening balance per account = debits - credits before the day.
- money_in = entries whose DEBIT account is a money account, money_out = whose CREDIT
  account is one. A transfer is on both sides (out of one account, into another) and
  cancels out in the lodge total.
- spent = net movement of expense accounts; moved_out = net movement of equity accounts
  except Opening balance (cash outs); refunds = guest refunds net of their reversals.
  Reversals net out automatically, because a reversal swaps the same two accounts.
<<< EXPLANATION <<<
"""
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, case, cast, func, literal, or_, select
from sqlalchemy.orm import aliased

from app.core.errors import Conflict, NotFound, ValidationFailed
from app.models import Account, Folio, FolioTransaction, LedgerEntry, PaymentMethod, TenantSettings, User
from app.models.cashbook import FOLIO_TYPES, SYSTEM_ACCOUNTS
from app.service import audit_service
from app.service.stay_service import CENT, CLOCK_TOLERANCE, MAX_BACKDATE

ZERO = Decimal("0.00")
LABELS = {
    "guest_payment": "Guest payment", "guest_refund": "Guest refund", "expense": "Expense",
    "income": "Income", "opening_balance": "Starting balance", "cash_out": "Owner withdrawal",
    "transfer": "Transfer", "adjustment": "Count correction", "reversal": "Reversal",
}
# Entries that correct the books rather than move money: shown apart from money in / out.
CORRECTION_TYPES = ("reversal", "adjustment")
EXPENSE_ACCOUNTS = ("Electricity", "Water", "Salaries", "Laundry", "Supplies", "Maintenance", "Food", "Rent",
                    "Other expenses")
# (name, kind, is_money) of a new lodge's own accounts, next to the two system accounts.
STARTING_ACCOUNTS = (
    ("Cash drawer", "asset", True),
    ("Owner's drawings", "equity", False),
    ("Other income", "income", False),
    *((name, "expense", False) for name in EXPENSE_ACCOUNTS),
)


# --- starting books ----------------------------------------------------------

def seed_books(db, tenant_id: int) -> None:
    """A new lodge's accounts and its "Cash" method. Adds + flushes only (the caller commits)."""
    for code, (name, kind) in SYSTEM_ACCOUNTS.items():
        db.add(Account(tenant_id=tenant_id, name=name, kind=kind, system_code=code))
    accounts = {}
    for name, kind, is_money in STARTING_ACCOUNTS:
        accounts[name] = Account(tenant_id=tenant_id, name=name, kind=kind, is_money=is_money)
        db.add(accounts[name])
    db.flush()
    db.add(PaymentMethod(tenant_id=tenant_id, name="Cash", account_id=accounts["Cash drawer"].id))
    db.flush()


# --- dates -------------------------------------------------------------------

def business_date(db, tenant_id: int, moment: datetime) -> date:
    """The lodge's calendar date of `moment` (tenant timezone).

    PostgreSQL does the conversion (timezone(zone, moment)), like tenant_service checks
    timezones against pg_timezone_names: no timezone package needed in Python.
    """
    local = func.timezone(TenantSettings.timezone, literal(moment, DateTime(timezone=True)))
    return db.scalar(select(cast(local, Date)).where(TenantSettings.tenant_id == tenant_id))


def _resolve_time(occurred_at: datetime | None, now: datetime) -> datetime:
    """When a hand entry happened: the time given, else now."""
    if occurred_at is None:
        return now
    if occurred_at > now + CLOCK_TOLERANCE:
        raise ValidationFailed("The time can't be in the future.", code="time_in_future",
                               details={"field": "occurred_at"})
    if now - occurred_at > MAX_BACKDATE:
        raise ValidationFailed("That is more than 30 days ago.", code="time_too_old",
                               details={"field": "occurred_at"})
    return min(occurred_at, now)


def _clean_name(name: str | None) -> str:
    name = (name or "").strip()
    if not name:
        raise ValidationFailed("Name is required.", code="field_required", details={"field": "name"})
    return name


# --- accounts ----------------------------------------------------------------

def _get_account(db, tenant_id: int, account_id: int, *, lock: bool = False) -> Account:
    """An account of this lodge. Another lodge's account is reported as not found."""
    query = select(Account).where(Account.tenant_id == tenant_id, Account.id == account_id)
    if lock:
        query = query.with_for_update()
    account = db.scalars(query).first()
    if account is None:
        raise NotFound("Account not found.", code="account_not_found")
    return account


def system_account(db, tenant_id: int, code: str) -> Account:
    return db.scalars(select(Account).where(Account.tenant_id == tenant_id, Account.system_code == code)).one()


def _money_account(db, tenant_id: int, account_id: int, field: str) -> Account:
    """An active money account (drawer, bank) of this lodge."""
    account = _get_account(db, tenant_id, account_id)
    if not account.is_money:
        raise ValidationFailed("Choose a money account (cash drawer or bank).", code="not_a_money_account",
                               details={"field": field})
    if not account.is_active:
        raise ValidationFailed("This account is deactivated.", code="account_inactive", details={"field": field})
    return account


def _live_starting_balances(db, tenant_id: int, account_ids=None):
    """Starting balances that weren't reversed: one per money account at most (owner, 2026-11-29)."""
    reversed_ids = select(LedgerEntry.related_entry_id).where(
        LedgerEntry.tenant_id == tenant_id, LedgerEntry.entry_type == "reversal")
    query = select(LedgerEntry.debit_account_id).where(
        LedgerEntry.tenant_id == tenant_id, LedgerEntry.entry_type == "opening_balance",
        LedgerEntry.id.not_in(reversed_ids))
    if account_ids is not None:
        query = query.where(LedgerEntry.debit_account_id.in_(account_ids))
    return set(db.scalars(query))


def _account_out(account: Account, has_starting_balance: bool) -> dict:
    return {"id": account.id, "name": account.name, "kind": account.kind, "is_money": account.is_money,
            "system_code": account.system_code, "is_active": account.is_active,
            "has_starting_balance": has_starting_balance, "created_at": account.created_at}


def list_accounts(db, principal) -> list[dict]:
    accounts = list(db.scalars(
        select(Account).where(Account.tenant_id == principal.tenant_id)
        .order_by(Account.is_active.desc(), Account.kind, func.lower(Account.name))
    ))
    started = _live_starting_balances(db, principal.tenant_id)
    return [_account_out(a, a.id in started) for a in accounts]


def create_account(db, principal, *, name: str, kind: str, is_money: bool, meta) -> dict:
    name = _clean_name(name)
    if is_money and kind != "asset":
        raise ValidationFailed("Only an asset account can hold money.", code="money_must_be_asset",
                               details={"field": "is_money"})
    account = Account(tenant_id=principal.tenant_id, name=name, kind=kind, is_money=is_money)
    db.add(account)
    db.flush()  # a taken name fails here: uq_account_name -> 409
    audit_service.record(
        db, action="account.created", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="account", entity_id=account.id, summary=f"Account: {name} ({kind}) · Created",
        changes={"name": [None, name], "kind": [None, kind], "is_money": [None, is_money]}, meta=meta,
    )
    db.commit()
    return _account_out(account, False)


def update_account(db, principal, account_id: int, fields: dict, *, meta) -> dict:
    """Rename and/or (de)activate. `fields` holds only what was sent (exclude_unset)."""
    account = _get_account(db, principal.tenant_id, account_id, lock=True)
    clean = {}
    if fields.get("name") is not None:
        clean["name"] = _clean_name(fields["name"])
    if fields.get("is_active") is not None:
        clean["is_active"] = fields["is_active"]
    changes = {k: [getattr(account, k), v] for k, v in clean.items() if getattr(account, k) != v}
    started = account.id in _live_starting_balances(db, principal.tenant_id, [account.id])
    if not changes:
        return _account_out(account, started)
    if account.system_code:
        raise Conflict("The app uses this account itself: it can't be renamed or deactivated.",
                       code="system_account")
    if changes.get("is_active", [None, True])[1] is False and account.is_money:
        in_use = list(db.scalars(select(PaymentMethod.name).where(
            PaymentMethod.tenant_id == principal.tenant_id, PaymentMethod.account_id == account.id,
            PaymentMethod.is_active.is_(True))))
        if in_use:
            raise Conflict(f"Payment methods still land here: {', '.join(in_use)}. Move or deactivate them first.",
                           code="account_in_use", details={"payment_methods": in_use})
    for key, (_, new) in changes.items():
        setattr(account, key, new)
    db.flush()  # uq_account_name on a rename
    audit_service.record(
        db, action="account.updated", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="account", entity_id=account.id, summary=f"Account: {account.name} · Updated",
        changes=changes, meta=meta,
    )
    db.commit()
    return _account_out(account, started)


# --- payment methods -----------------------------------------------------------

def _get_method(db, tenant_id: int, method_id: int, *, lock: bool = False) -> PaymentMethod:
    query = select(PaymentMethod).where(PaymentMethod.tenant_id == tenant_id, PaymentMethod.id == method_id)
    if lock:
        query = query.with_for_update()
    method = db.scalars(query).first()
    if method is None:
        raise NotFound("Payment method not found.", code="payment_method_not_found")
    return method


def method_for_payment(db, tenant_id: int, method_id: int) -> PaymentMethod:
    """The method a guest pays (or is refunded) with. Whether it's active is checked by the
    caller, so a repeated (idempotent) payment still matches after a deactivation."""
    return _get_method(db, tenant_id, method_id)


def _method_out(db, method: PaymentMethod) -> dict:
    account_name = db.scalar(select(Account.name).where(Account.id == method.account_id))
    return {"id": method.id, "name": method.name, "account_id": method.account_id,
            "account_name": account_name, "is_active": method.is_active, "created_at": method.created_at}


def list_methods(db, principal) -> list[dict]:
    rows = db.execute(
        select(PaymentMethod, Account.name)
        .join(Account, Account.id == PaymentMethod.account_id)
        .where(PaymentMethod.tenant_id == principal.tenant_id)
        .order_by(PaymentMethod.is_active.desc(), func.lower(PaymentMethod.name))
    ).all()
    return [{"id": m.id, "name": m.name, "account_id": m.account_id, "account_name": account_name,
             "is_active": m.is_active, "created_at": m.created_at} for m, account_name in rows]


def create_method(db, principal, *, name: str, account_id: int, meta) -> dict:
    name = _clean_name(name)
    account = _money_account(db, principal.tenant_id, account_id, "account_id")
    method = PaymentMethod(tenant_id=principal.tenant_id, name=name, account_id=account.id)
    db.add(method)
    db.flush()  # uq_payment_method_name -> 409
    audit_service.record(
        db, action="payment_method.created", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="payment_method", entity_id=method.id,
        summary=f"Payment method: {name} → {account.name} · Created",
        changes={"name": [None, name], "account_id": [None, account.id]}, meta=meta,
    )
    db.commit()
    return _method_out(db, method)


def update_method(db, principal, method_id: int, fields: dict, *, meta) -> dict:
    """Rename, move to another money account, (de)activate. Only what was sent."""
    method = _get_method(db, principal.tenant_id, method_id, lock=True)
    clean = {}
    if fields.get("name") is not None:
        clean["name"] = _clean_name(fields["name"])
    if fields.get("account_id") is not None:
        clean["account_id"] = _money_account(db, principal.tenant_id, fields["account_id"], "account_id").id
    if fields.get("is_active") is not None:
        clean["is_active"] = fields["is_active"]
    changes = {k: [getattr(method, k), v] for k, v in clean.items() if getattr(method, k) != v}
    if not changes:
        return _method_out(db, method)
    if changes.get("is_active", [None, False])[1] is True and "account_id" not in clean:
        _money_account(db, principal.tenant_id, method.account_id, "is_active")  # its account must be active
    for key, (_, new) in changes.items():
        setattr(method, key, new)
    db.flush()  # uq_payment_method_name on a rename
    audit_service.record(
        db, action="payment_method.updated", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="payment_method", entity_id=method.id, summary=f"Payment method: {method.name} · Updated",
        changes=changes, meta=meta,
    )
    db.commit()
    return _method_out(db, method)


# --- writing entries -----------------------------------------------------------

def _add(db, *, tenant_id: int, occurred_at: datetime, **fields) -> LedgerEntry:
    entry = LedgerEntry(
        tenant_id=tenant_id, occurred_at=occurred_at,
        business_date=business_date(db, tenant_id, occurred_at), **fields,
    )
    db.add(entry)
    db.flush()
    return entry


def _reverse(db, entry: LedgerEntry, *, reason: str, now: datetime, created_by_user_id: int | None,
             folio_transaction_id: int | None = None) -> LedgerEntry:
    """A new entry with the same two accounts swapped. Dated now, not on the entry's day."""
    return _add(
        db, tenant_id=entry.tenant_id, occurred_at=now, entry_type="reversal",
        debit_account_id=entry.credit_account_id, credit_account_id=entry.debit_account_id,
        amount=entry.amount, payment_method_id=entry.payment_method_id, description=entry.description,
        related_entry_id=entry.id, reason=reason, folio_transaction_id=folio_transaction_id,
        created_by_user_id=created_by_user_id,
    )


def record_folio_money(db, txn: FolioTransaction, method: PaymentMethod, *, description: str,
                       now: datetime) -> LedgerEntry:
    """A folio payment (into the method's account) or refund (out of it). Before the folio's commit."""
    receivables = system_account(db, txn.tenant_id, "guest_receivables").id
    if txn.txn_type == "payment":
        entry_type, debit, credit = "guest_payment", method.account_id, receivables
    else:
        entry_type, debit, credit = "guest_refund", receivables, method.account_id
    return _add(
        db, tenant_id=txn.tenant_id, occurred_at=now, entry_type=entry_type,
        debit_account_id=debit, credit_account_id=credit, amount=txn.amount,
        payment_method_id=method.id, description=description, reference=txn.reference,
        folio_transaction_id=txn.id, created_by_user_id=txn.created_by_user_id,
    )


def record_folio_reversal(db, original: FolioTransaction, reversal: FolioTransaction, *,
                          now: datetime) -> LedgerEntry | None:
    """The folio reversed a payment or refund: cancel its ledger entry too (same transaction).

    The cashbook starts empty (owner, 2026-11-27): a payment taken before it has no entry;
    reversing it on the bill still works and the ledger is left alone (returns None).
    """
    entry = db.scalars(
        select(LedgerEntry).where(
            LedgerEntry.tenant_id == original.tenant_id,
            LedgerEntry.folio_transaction_id == original.id,
        )
    ).first()
    if entry is None:
        return None
    return _reverse(db, entry, reason=reversal.reason, now=now,
                    created_by_user_id=reversal.created_by_user_id, folio_transaction_id=reversal.id)


# What the second account of each hand entry must be: (kind, must be a money account, message).
_COUNTER = {
    "expense": ("expense", False, "Choose an expense account."),
    "income": ("income", False, "Choose an income account."),
    "cash_out": ("equity", False, "Choose where the money went (e.g. Owner's drawings)."),
    "transfer": ("asset", True, "Choose the money account it went to."),
}


def _counter_account(db, tenant_id: int, entry_type: str, account_id: int | None, money: Account) -> Account:
    kind, must_be_money, message = _COUNTER[entry_type]
    if account_id is None:
        raise ValidationFailed(message, code="field_required", details={"field": "other_account_id"})
    account = _get_account(db, tenant_id, account_id)
    if account.kind != kind or account.is_money != must_be_money or account.system_code:
        raise ValidationFailed(message, code="wrong_account_kind", details={"field": "other_account_id"})
    if not account.is_active:
        raise ValidationFailed("This account is deactivated.", code="account_inactive",
                               details={"field": "other_account_id"})
    if account.id == money.id:
        raise ValidationFailed("From and to are the same account.", code="same_account",
                               details={"field": "other_account_id"})
    return account


def add_entry(db, principal, *, entry_type, amount, money_account_id, other_account_id, description,
              reference, occurred_at, now, meta) -> dict:
    """A hand entry from the Cashbook page (expense, income, opening balance, cash out, transfer)."""
    tenant_id = principal.tenant_id
    money = _money_account(db, tenant_id, money_account_id, "money_account_id")
    if entry_type == "opening_balance":
        # >>> EXPLANATION (review note; delete this block once agreed) >>>
        # Starting balance: ONCE per money account (owner, 2026-11-29). It records the money
        # already in the account when the lodge started using the cashbook (the day-one drawer
        # count, the bank balance). A second one is refused; a wrong one is fixed by reversing
        # it (then a new one is allowed). Later differences between the app and the real money
        # are count corrections, not new starting balances.
        # The account row is locked first, so two people entering one at the same moment can't
        # both pass the check.
        # <<< EXPLANATION <<<
        _get_account(db, tenant_id, money.id, lock=True)
        if _live_starting_balances(db, tenant_id, [money.id]):
            raise Conflict(f"{money.name} already has its starting balance. To fix it, reverse it first; "
                           "for a difference found when counting, use Correct balance.",
                           code="starting_balance_exists", details={"field": "money_account_id"})
        debit, credit = money, system_account(db, tenant_id, "opening_balance_equity")
    else:
        other = _counter_account(db, tenant_id, entry_type, other_account_id, money)
        # Money leaves `money` for an expense, a cash out or a transfer; it comes in for income.
        debit, credit = (money, other) if entry_type == "income" else (other, money)
    when = _resolve_time(occurred_at, now)

    entry = _add(
        db, tenant_id=tenant_id, occurred_at=when, entry_type=entry_type,
        debit_account_id=debit.id, credit_account_id=credit.id, amount=amount,
        description=(description or "").strip() or None, reference=(reference or "").strip() or None,
        created_by_user_id=principal.user_id,
    )
    audit_service.record(
        db, action="cashbook.entry_added", actor=principal.actor, tenant_id=tenant_id,
        entity_type="ledger_entry", entity_id=entry.id,
        summary=f"Cashbook · {LABELS[entry_type]} {amount} · {credit.name} → {debit.name}",
        changes={"amount": [None, str(amount)], "occurred_at": [None, when.isoformat()]}, meta=meta,
    )
    db.commit()
    return _one(db, tenant_id, entry.id)


def _balance_at(db, tenant_id: int, account_id: int, moment: datetime) -> Decimal:
    """What the books say is in an account at `moment`: debits - credits of everything up to then."""
    signed = case((LedgerEntry.debit_account_id == account_id, LedgerEntry.amount), else_=-LedgerEntry.amount)
    total = db.scalar(select(func.coalesce(func.sum(signed), 0)).where(
        LedgerEntry.tenant_id == tenant_id, LedgerEntry.occurred_at <= moment,
        or_(LedgerEntry.debit_account_id == account_id, LedgerEntry.credit_account_id == account_id)))
    return Decimal(total).quantize(CENT)


def correct_balance(db, principal, *, money_account_id, counted_amount, description, occurred_at, now,
                    meta) -> dict:
    """Count correction (owner, 2026-11-29): bring an account in line with what was counted.

    >>> EXPLANATION (review note; delete this block once agreed) >>>
    - The desk counts the drawer (or checks the bank) and enters the amount actually there.
      The server works out what the books say was in that account at that moment and writes
      ONE entry for the difference against the system account "Cash over / short":
        counted more than the books   money account up    (debit money, credit Cash over / short)
        counted less than the books   money account down  (debit Cash over / short, credit money)
    - Nothing to correct (the same amount) -> 422 nothing_to_correct.
    - The description records both numbers ("Counted 4800.00, the books said 5000.00"), plus
      any note. It can be reversed like any hand entry, with a reason.
    - The account row is locked while the books are added up, so two corrections at the same
      moment can't both use the same old balance.
    - On the Cashbook it shows under Corrections, never as money in / out or as spending.
    <<< EXPLANATION <<<
    """
    tenant_id = principal.tenant_id
    money = _money_account(db, tenant_id, money_account_id, "money_account_id")
    _get_account(db, tenant_id, money.id, lock=True)
    when = _resolve_time(occurred_at, now)
    books = _balance_at(db, tenant_id, money.id, when)
    difference = counted_amount - books
    if difference == 0:
        raise ValidationFailed(f"The books already say {books} for {money.name}: nothing to correct.",
                               code="nothing_to_correct", details={"field": "counted_amount"})
    over_short = system_account(db, tenant_id, "cash_over_short")
    debit, credit = (money, over_short) if difference > 0 else (over_short, money)
    note = (description or "").strip()
    text = f"Counted {counted_amount}, the books said {books}" + (f" · {note}" if note else "")

    entry = _add(
        db, tenant_id=tenant_id, occurred_at=when, entry_type="adjustment",
        debit_account_id=debit.id, credit_account_id=credit.id, amount=abs(difference),
        description=text, created_by_user_id=principal.user_id,
    )
    audit_service.record(
        db, action="cashbook.balance_corrected", actor=principal.actor, tenant_id=tenant_id,
        entity_type="ledger_entry", entity_id=entry.id,
        summary=f"Cashbook · Count correction {money.name} · {text}",
        changes={"books": [None, str(books)], "counted": [None, str(counted_amount)],
                 "difference": [None, str(difference)]}, meta=meta,
    )
    db.commit()
    return _one(db, tenant_id, entry.id)


def reverse_entry(db, principal, entry_id: int, *, reason: str, now: datetime, meta) -> dict:
    """Cancel a hand entry. Guest money is reversed on the guest's bill instead."""
    reason = (reason or "").strip()
    if not reason:
        raise ValidationFailed("A reason is required.", code="reason_required")
    entry = db.scalars(
        select(LedgerEntry)
        .where(LedgerEntry.tenant_id == principal.tenant_id, LedgerEntry.id == entry_id)
        .with_for_update()
    ).first()
    if entry is None:
        raise NotFound("Entry not found.", code="entry_not_found")
    if entry.entry_type == "reversal":
        raise ValidationFailed("A reversal can't be reversed.", code="cannot_reverse_reversal")
    if entry.entry_type in FOLIO_TYPES:
        raise Conflict("Guest money is reversed on the guest's bill (Reverse on the stay page).",
                       code="reverse_on_folio")
    already = db.scalar(select(LedgerEntry.id).where(
        LedgerEntry.tenant_id == principal.tenant_id,
        LedgerEntry.entry_type == "reversal",
        LedgerEntry.related_entry_id == entry.id,
    ))
    if already is not None:
        raise Conflict("This entry was already reversed.", code="already_reversed")

    reversal = _reverse(db, entry, reason=reason, now=now, created_by_user_id=principal.user_id)
    audit_service.record(
        db, action="cashbook.entry_reversed", actor=principal.actor, tenant_id=principal.tenant_id,
        entity_type="ledger_entry", entity_id=reversal.id,
        summary=f"Cashbook · Reversed {LABELS[entry.entry_type]} {entry.amount} (entry {entry.id})",
        changes={"reversed_entry_id": [None, entry.id], "amount": [None, str(entry.amount)]},
        reason=reason, meta=meta,
    )
    db.commit()
    return _one(db, principal.tenant_id, reversal.id)


# --- reading -----------------------------------------------------------------

def _rows(db, tenant_id: int, *conditions) -> list[tuple[dict, Account, Account]]:
    """(entry as a dict, debit account, credit account), oldest first."""
    debit, credit = aliased(Account), aliased(Account)
    reversal = aliased(LedgerEntry)  # the entry that cancels this one, if any
    original = aliased(LedgerEntry)  # for a reversal: the entry it cancels
    query = (
        select(LedgerEntry, debit, credit, PaymentMethod.name, User.name, Folio.stay_id, reversal.id,
               reversal.business_date, original.entry_type, original.business_date)
        .join(debit, debit.id == LedgerEntry.debit_account_id)
        .join(credit, credit.id == LedgerEntry.credit_account_id)
        .outerjoin(PaymentMethod, PaymentMethod.id == LedgerEntry.payment_method_id)
        .outerjoin(User, User.id == LedgerEntry.created_by_user_id)
        .outerjoin(FolioTransaction, FolioTransaction.id == LedgerEntry.folio_transaction_id)
        .outerjoin(Folio, Folio.id == FolioTransaction.folio_id)
        .outerjoin(reversal, (reversal.related_entry_id == LedgerEntry.id) & (reversal.entry_type == "reversal"))
        .outerjoin(original, original.id == LedgerEntry.related_entry_id)
        .where(LedgerEntry.tenant_id == tenant_id, *conditions)
        .order_by(LedgerEntry.occurred_at, LedgerEntry.id)
    )
    out = []
    for (e, d, c, method_name, user_name, stay_id, reversed_by, reversed_on, original_type,
         original_date) in db.execute(query):
        out.append(({
            "id": e.id, "entry_type": e.entry_type, "amount": e.amount, "occurred_at": e.occurred_at,
            "business_date": e.business_date,
            "debit_account_id": d.id, "debit_account_name": d.name,
            "credit_account_id": c.id, "credit_account_name": c.name,
            "payment_method_name": method_name, "description": e.description, "reference": e.reference,
            "related_entry_id": e.related_entry_id, "reversed_entry_type": original_type,
            "reason": e.reason, "stay_id": stay_id, "created_by_name": user_name,
            "is_reversed": reversed_by is not None,
            # Used by day_view only (not part of the API): when this entry was reversed, and for a
            # reversal, the day of the entry it cancels.
            "_reversed_on": reversed_on, "_original_date": original_date,
        }, d, c))
    return out


def _one(db, tenant_id: int, entry_id: int) -> dict:
    return _rows(db, tenant_id, LedgerEntry.id == entry_id)[0][0]


def _opening_by_account(db, tenant_id: int, day: date) -> dict[int, Decimal]:
    """account_id -> debits - credits of every entry before `day` (from the index alone)."""
    before = (LedgerEntry.tenant_id == tenant_id, LedgerEntry.business_date < day)
    result: dict[int, Decimal] = {}
    for account_id, total in db.execute(select(LedgerEntry.debit_account_id, func.sum(LedgerEntry.amount))
                                        .where(*before).group_by(LedgerEntry.debit_account_id)):
        result[account_id] = result.get(account_id, ZERO) + Decimal(total)
    for account_id, total in db.execute(select(LedgerEntry.credit_account_id, func.sum(LedgerEntry.amount))
                                        .where(*before).group_by(LedgerEntry.credit_account_id)):
        result[account_id] = result.get(account_id, ZERO) - Decimal(total)
    return {k: v.quantize(CENT) for k, v in result.items()}


def day_view(db, principal, day: date | None, *, now: datetime) -> dict:
    """One calendar day of the cashbook (today in the lodge's timezone if `day` is left out).

    >>> EXPLANATION (review note; delete this block once agreed) >>>
    Reversals and count corrections no longer inflate money in / out (owner, 2026-11-29).
    Every entry of the day is one of:
    - a MONEY entry (payment, refund, expense, income, starting balance, owner withdrawal,
      transfer). It counts in money in / out, EXCEPT when it was reversed the SAME day: then it
      and its reversal cancel out and neither counts (both stay listed, struck through).
      An entry reversed on a LATER day still counts on its own day: that day is closed and its
      closing balance must not change.
    - a CORRECTION: a count correction, or the reversal of an entry from an EARLIER day. It is
      listed under Corrections and adds or takes away there (+ into a money account, - out).
      A reversal of a same-day entry is listed too but counts nowhere (see above).
    closing = opening + money in - money out + corrections. That always equals the books
    (opening of the next day), because each same-day pair nets to zero.
    spent / moved_out / refunds count money entries only, so a correction is never "spending".
    <<< EXPLANATION <<<
    """
    tenant_id = principal.tenant_id
    if day is None:
        day = business_date(db, tenant_id, now)
    rows = _rows(db, tenant_id, LedgerEntry.business_date == day)
    opening = _opening_by_account(db, tenant_id, day)
    money_accounts = list(db.scalars(
        select(Account).where(Account.tenant_id == tenant_id, Account.is_money.is_(True))
        .order_by(Account.is_active.desc(), func.lower(Account.name))
    ))

    def counts(row) -> bool:
        """Does this row move today's figures? (see the rules above)"""
        if row["entry_type"] == "reversal":
            return row["_original_date"] != day
        return not (row["is_reversed"] and row["_reversed_on"] == day)

    main = [(r, d, c) for r, d, c in rows if r["entry_type"] not in CORRECTION_TYPES]
    fixes = [(r, d, c) for r, d, c in rows if r["entry_type"] in CORRECTION_TYPES]

    def total(selection, test) -> Decimal:
        return sum((r["amount"] for r, d, c in selection if counts(r) and test(d, c)), ZERO)

    accounts = []
    for a in money_accounts:
        m_in = total(main, lambda d, c: d.id == a.id)
        m_out = total(main, lambda d, c: c.id == a.id)
        m_fix = total(fixes, lambda d, c: d.id == a.id) - total(fixes, lambda d, c: c.id == a.id)
        m_open = opening.get(a.id, ZERO)
        if not a.is_active and m_open == 0 and m_in == 0 and m_out == 0 and m_fix == 0:
            continue  # a closed account with nothing in it: leave it off the screen
        accounts.append({"account_id": a.id, "name": a.name, "is_active": a.is_active, "opening": m_open,
                         "money_in": m_in, "money_out": m_out, "corrections": m_fix,
                         "closing": m_open + m_in - m_out + m_fix})

    opening_total = sum((a["opening"] for a in accounts), ZERO)
    total_in = total(main, lambda d, c: d.is_money)
    total_out = total(main, lambda d, c: c.is_money)
    corrections = total(fixes, lambda d, c: d.is_money) - total(fixes, lambda d, c: c.is_money)
    return {
        "date": day, "opening_balance": opening_total, "total_in": total_in, "total_out": total_out,
        "total_corrections": corrections, "closing_balance": opening_total + total_in - total_out + corrections,
        "accounts": accounts,
        "money_in": [r for r, d, _ in main if d.is_money],
        "money_out": [r for r, _, c in main if c.is_money],
        "corrections": [r for r, d, c in fixes if d.is_money or c.is_money],
        "spent": total(main, lambda d, c: d.kind == "expense") - total(main, lambda d, c: c.kind == "expense"),
        "moved_out": total(main, lambda d, c: d.kind == "equity" and d.system_code is None),
        "refunds": total(main, lambda d, c: True and False) + sum(
            (r["amount"] for r, _, _ in main if r["entry_type"] == "guest_refund" and counts(r)), ZERO),
    }
