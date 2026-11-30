"""bookkeeping (accounts, payment methods, ledger), guest register index, new permissions

Bookkeeping Level 2 (docs/bookkeeping-design.md, owner 2026-11-28): accounts, lodge-defined
payment methods, ledger_entries. The ledger starts empty: money taken before this migration is
not copied in (owner, 2026-11-27).

Revision ID: 622b775e4c7d
Revises: 899adf432633
Create Date: 2026-11-27 23:03:49.473207

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '622b775e4c7d'
down_revision: Union[str, Sequence[str], None] = '899adf432633'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

NEW_PERMISSIONS = {
    "cashbook.view": "View the cashbook",
    "cashbook.record": "Add expenses and other cash entries",
    "cashbook.reverse": "Reverse a cashbook entry",
    "guest.update": "Update Guest Details",
    "register.export": "Export the guest register (CSV)",
}
NEW_ROLE_PERMISSIONS = (
    [(role, perm) for role in ("manager", "tenant_admin")
     for perm in ("cashbook.view", "cashbook.record", "cashbook.reverse", "register.export")]
    + [(role, "guest.update") for role in ("receptionist", "manager", "tenant_admin")]
)

# Every EXISTING lodge's starting books (design §3.3 / §4): the new-lodge accounts plus "Bank",
# and the two fixed methods it used until now. New lodges get theirs from
# cashbook_service.seed_books (no Bank, only "Cash").
SEED_ACCOUNTS = """
INSERT INTO accounts (tenant_id, name, kind, is_money, system_code)
SELECT t.id, v.name, v.kind, v.is_money, v.system_code
FROM tenants t CROSS JOIN (VALUES
    ('Guest receivables', 'asset',  false, 'guest_receivables'),
    ('Opening balance',   'equity', false, 'opening_balance_equity'),
    ('Cash over / short', 'expense', false, 'cash_over_short'),
    ('Cash drawer',       'asset',  true,  NULL),
    ('Bank',              'asset',  true,  NULL),
    ('Owner''s drawings', 'equity', false, NULL),
    ('Other income',      'income', false, NULL),
    ('Electricity',       'expense', false, NULL),
    ('Water',             'expense', false, NULL),
    ('Salaries',          'expense', false, NULL),
    ('Laundry',           'expense', false, NULL),
    ('Supplies',          'expense', false, NULL),
    ('Maintenance',       'expense', false, NULL),
    ('Food',              'expense', false, NULL),
    ('Rent',              'expense', false, NULL),
    ('Other expenses',    'expense', false, NULL)
) AS v(name, kind, is_money, system_code)
"""
SEED_METHODS = """
INSERT INTO payment_methods (tenant_id, name, account_id)
SELECT a.tenant_id, v.method, a.id
FROM accounts a JOIN (VALUES
    ('Cash', 'Cash drawer'), ('UPI', 'Bank')
) AS v(method, account) ON a.name = v.account AND a.system_code IS NULL
"""


def upgrade() -> None:
    """Upgrade schema."""
    # 1. Target of the ledger's tenant-safe link to folio rows: before the ledger table.
    op.create_unique_constraint('uq_folio_transactions_tenant_id_id', 'folio_transactions', ['tenant_id', 'id'])

    # 2. Accounts.
    op.create_table('accounts',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('kind', sa.String(), nullable=False),
    sa.Column('is_money', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('system_code', sa.String(), nullable=True),
    sa.Column('is_active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("kind IN ('asset', 'liability', 'equity', 'income', 'expense')", name='ck_account_kind'),
    sa.CheckConstraint('length(trim(name)) > 0', name='ck_account_name'),
    sa.CheckConstraint("NOT is_money OR kind = 'asset'", name='ck_account_money_is_asset'),
    sa.CheckConstraint("system_code IS NULL OR system_code IN ('guest_receivables', 'opening_balance_equity', 'cash_over_short')", name='ck_account_system_code'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], name=op.f('fk_accounts_tenant_id_tenants')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_accounts')),
    sa.UniqueConstraint('tenant_id', 'id', name='uq_accounts_tenant_id_id')
    )
    op.create_index('uq_account_name', 'accounts', ['tenant_id', sa.text('lower(name)')], unique=True)
    op.create_index('uq_account_system_code', 'accounts', ['tenant_id', 'system_code'], unique=True,
                    postgresql_where=sa.text('system_code IS NOT NULL'))

    # 3. Payment methods (each lands in one money account).
    op.create_table('payment_methods',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(), nullable=False),
    sa.Column('account_id', sa.Integer(), nullable=False),
    sa.Column('is_active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('length(trim(name)) > 0', name='ck_payment_method_name'),
    sa.ForeignKeyConstraint(['tenant_id', 'account_id'], ['accounts.tenant_id', 'accounts.id'], name='fk_payment_methods_account'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], name=op.f('fk_payment_methods_tenant_id_tenants')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_payment_methods')),
    sa.UniqueConstraint('tenant_id', 'id', name='uq_payment_methods_tenant_id_id')
    )
    op.create_index('uq_payment_method_name', 'payment_methods', ['tenant_id', sa.text('lower(name)')], unique=True)

    # 4. Folio rows point at the lodge's method. Old rows keep their method name and no id:
    #    the fixed-list rule goes, the id rule is NOT VALID (new rows only; old rows are append-only).
    op.add_column('folio_transactions', sa.Column('payment_method_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_folio_transactions_payment_method', 'folio_transactions', 'payment_methods',
                          ['tenant_id', 'payment_method_id'], ['tenant_id', 'id'])
    op.drop_constraint('ck_txn_payment_method', 'folio_transactions', type_='check')
    op.execute("ALTER TABLE folio_transactions ADD CONSTRAINT ck_txn_method_id_required "
               "CHECK (txn_type NOT IN ('payment', 'refund') OR payment_method_id IS NOT NULL) NOT VALID")

    # 5. Every existing lodge's starting accounts and methods.
    op.execute(SEED_ACCOUNTS)
    op.execute(SEED_METHODS)

    # 6. The ledger.
    op.create_table('ledger_entries',
    sa.Column('id', sa.BigInteger(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('entry_type', sa.String(), nullable=False),
    sa.Column('debit_account_id', sa.Integer(), nullable=False),
    sa.Column('credit_account_id', sa.Integer(), nullable=False),
    sa.Column('amount', sa.Numeric(precision=12, scale=2), nullable=False),
    sa.Column('occurred_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('business_date', sa.Date(), nullable=False),
    sa.Column('payment_method_id', sa.Integer(), nullable=True),
    sa.Column('folio_transaction_id', sa.BigInteger(), nullable=True),
    sa.Column('related_entry_id', sa.BigInteger(), nullable=True),
    sa.Column('description', sa.String(), nullable=True),
    sa.Column('reference', sa.String(), nullable=True),
    sa.Column('reason', sa.String(), nullable=True),
    sa.Column('created_by_user_id', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("entry_type IN ('guest_payment', 'guest_refund', 'expense', 'income', 'opening_balance', 'cash_out', 'transfer', 'adjustment', 'reversal')", name='ck_ledger_entry_type'),
    sa.CheckConstraint('amount > 0', name='ck_ledger_amount'),
    sa.CheckConstraint('debit_account_id <> credit_account_id', name='ck_ledger_accounts_differ'),
    sa.CheckConstraint("(entry_type IN ('guest_payment', 'guest_refund') AND folio_transaction_id IS NOT NULL AND payment_method_id IS NOT NULL) OR (entry_type IN ('expense', 'income', 'opening_balance', 'cash_out', 'transfer', 'adjustment') AND folio_transaction_id IS NULL AND payment_method_id IS NULL) OR entry_type = 'reversal'", name='ck_ledger_folio_link'),
    sa.CheckConstraint("(entry_type = 'reversal') = (related_entry_id IS NOT NULL)", name='ck_ledger_related'),
    sa.CheckConstraint('related_entry_id IS NULL OR related_entry_id < id', name='ck_ledger_related_earlier'),
    sa.CheckConstraint("entry_type <> 'reversal' OR (reason IS NOT NULL AND length(trim(reason)) > 0)", name='ck_ledger_reason_required'),
    sa.ForeignKeyConstraint(['created_by_user_id'], ['users.id'], name=op.f('fk_ledger_entries_created_by_user_id_users')),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], name=op.f('fk_ledger_entries_tenant_id_tenants')),
    sa.ForeignKeyConstraint(['tenant_id', 'debit_account_id'], ['accounts.tenant_id', 'accounts.id'], name='fk_ledger_entries_debit_account'),
    sa.ForeignKeyConstraint(['tenant_id', 'credit_account_id'], ['accounts.tenant_id', 'accounts.id'], name='fk_ledger_entries_credit_account'),
    sa.ForeignKeyConstraint(['tenant_id', 'payment_method_id'], ['payment_methods.tenant_id', 'payment_methods.id'], name='fk_ledger_entries_payment_method'),
    sa.ForeignKeyConstraint(['tenant_id', 'folio_transaction_id'], ['folio_transactions.tenant_id', 'folio_transactions.id'], name='fk_ledger_entries_folio_transaction'),
    sa.ForeignKeyConstraint(['tenant_id', 'related_entry_id'], ['ledger_entries.tenant_id', 'ledger_entries.id'], name='fk_ledger_entries_related'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_ledger_entries')),
    sa.UniqueConstraint('folio_transaction_id', name='uq_ledger_folio_transaction'),
    sa.UniqueConstraint('tenant_id', 'id', name='uq_ledger_entries_tenant_id_id')
    )
    op.create_index('ix_ledger_tenant_day', 'ledger_entries', ['tenant_id', 'business_date', 'id'], unique=False,
                    postgresql_include=['debit_account_id', 'credit_account_id', 'amount'])
    op.create_index('uq_one_ledger_reversal_per_entry', 'ledger_entries', ['related_entry_id'], unique=True,
                    postgresql_where=sa.text("entry_type = 'reversal'"))

    # 7. Append-only, like folio_transactions (the function already exists from the baseline).
    op.execute("CREATE TRIGGER trg_ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION forbid_update_delete()")
    op.execute("CREATE TRIGGER trg_ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete()")

    # 8. Guest register date filters (2026-11-28).
    op.create_index('ix_stays_tenant_check_in', 'stays', ['tenant_id', 'actual_check_in_at'], unique=False)

    # 9. New permissions and who gets them.
    permissions_t = sa.table("permissions", sa.column("code", sa.String), sa.column("description", sa.String))
    role_permissions_t = sa.table("role_permissions", sa.column("role_code", sa.String), sa.column("permission_code", sa.String))
    op.bulk_insert(permissions_t, [{"code": c, "description": d} for c, d in NEW_PERMISSIONS.items()])
    op.bulk_insert(role_permissions_t, [{"role_code": r, "permission_code": p} for r, p in NEW_ROLE_PERMISSIONS])


def downgrade() -> None:
    """Downgrade schema.

    Written with IF EXISTS throughout, so it also undoes the first version of this migration
    (cashbook_entries / cash_out_accounts, before 2026-11-28) on a database that ran that one.
    """
    # role_permissions rows go with their permission (ON DELETE CASCADE).
    codes = ", ".join(f"'{c}'" for c in NEW_PERMISSIONS)
    op.execute(f"DELETE FROM permissions WHERE code IN ({codes})")
    op.execute("DROP INDEX IF EXISTS ix_stays_tenant_check_in")

    # The ledger (its triggers and indexes go with it), and the first version's tables.
    op.execute("DROP TABLE IF EXISTS ledger_entries")
    op.execute("DROP TABLE IF EXISTS cashbook_entries")
    op.execute("DROP TABLE IF EXISTS cash_out_accounts")

    # Folio rows: back to the fixed method list. NOT VALID, because rows written with the lodge's
    # own method names (e.g. "GPay") would otherwise block it.
    op.execute("ALTER TABLE folio_transactions DROP CONSTRAINT IF EXISTS ck_txn_method_id_required")
    op.execute("ALTER TABLE folio_transactions DROP CONSTRAINT IF EXISTS fk_folio_transactions_payment_method")
    op.execute("ALTER TABLE folio_transactions DROP COLUMN IF EXISTS payment_method_id")
    op.execute("ALTER TABLE folio_transactions DROP CONSTRAINT IF EXISTS ck_txn_payment_method")
    op.execute("ALTER TABLE folio_transactions ADD CONSTRAINT ck_txn_payment_method CHECK "
               "(payment_method IS NULL OR payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')) NOT VALID")

    op.execute("DROP TABLE IF EXISTS payment_methods")
    op.execute("DROP TABLE IF EXISTS accounts")

    # Last: the ledger's foreign key used it.
    op.execute("ALTER TABLE folio_transactions DROP CONSTRAINT IF EXISTS uq_folio_transactions_tenant_id_id")
