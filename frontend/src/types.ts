// Shapes returned by the API (see app/schemas). Money and prices arrive as strings ("1000.00").

export type Me = {
  id: number;
  tenant_id: number;
  name: string;
  email: string;
  role_code: string;
  permissions: string[];
};

export type Settings = {
  timezone: string;
  currency: string;
  billing_mode: string;
  max_backdate_minutes: number;
  updated_at: string;
};

export type StayPlan = {
  id: number;
  name: string;
  period_hours: number;
  grace_minutes: number;
  is_daily: boolean;
  is_active: boolean;
  sort_order: number;
};

export type Rate = { stay_plan_id: number; occupancy: number; price: string };

export type RoomType = {
  id: number;
  name: string;
  description: string | null;
  capacity: number;
  is_active: boolean;
  rates: Rate[];
};

export type Room = {
  id: number;
  room_number: string;
  room_type_id: number;
  room_type_name: string;
  operational_status: string;
  status: string;
  active_stay_id: number | null;
  is_active: boolean;
};

export type StayCard = {
  stay_id: number;
  guest_name: string;
  guest_phone: string;
  stay_plan_name: string;
  actual_check_in_at: string;
  expected_checkout_at: string | null;
  agreed_price: string;
  balance: string;
  next_charge_at: string;
};

export type RoomCard = {
  room_id: number;
  room_number: string;
  room_type_name: string;
  status: "available" | "cleaning" | "maintenance" | "occupied";
  stay: StayCard | null;
};

export type Dashboard = {
  summary: {
    total_rooms: number;
    available: number;
    occupied: number;
    cleaning: number;
    maintenance: number;
    pending_balances_count: number;
    pending_balances_total: string;
  };
  rooms: RoomCard[];
};

export type Offer = {
  stay_plan_id: number;
  name: string;
  period_hours: number;
  grace_minutes: number;
  is_daily: boolean;
  listed_price: string;
};

export type Guest = {
  id: number;
  full_name: string;
  phone: string;
  email: string | null;
  address: string | null;
  created_at: string;
};

export type Transaction = {
  id: number;
  txn_type: "room_charge" | "charge" | "payment" | "refund" | "waiver" | "reversal";
  direction: "debit" | "credit";
  amount: string;
  description: string | null;
  period_no: number | null;
  period_start_at: string | null;
  payment_method: string | null; // the method's name when it was taken
  payment_method_id: number | null;
  reference: string | null;
  related_txn_id: number | null;
  reason: string | null;
  created_by_user_id: number | null;
  created_at: string;
  is_reversed: boolean;
  waivable_amount: string | null;
};

export type Folio = {
  id: number;
  stay_id: number;
  status: "open" | "closed";
  balance: string;
  transactions: Transaction[];
};

export type Stay = {
  id: number;
  status: "active" | "checked_out" | "cancelled";
  room_id: number;
  room_number: string;
  guest: Guest;
  stay_plan_id: number;
  stay_plan_name: string;
  occupancy: number;
  period_hours: number;
  grace_minutes: number;
  actual_check_in_at: string;
  expected_checkout_at: string | null;
  actual_checkout_at: string | null;
  listed_price: string;
  agreed_price: string;
  discount_percent: string;
  folio: { id: number; status: string; balance: string };
};

export type StayDetail = Omit<Stay, "folio"> & { folio: Folio };

export type StaySummary = {
  id: number;
  status: string;
  room_id: number;
  room_number: string;
  guest_id: number;
  guest_name: string;
  guest_phone: string;
  stay_plan_name: string;
  occupancy: number;
  actual_check_in_at: string;
  expected_checkout_at: string | null;
  actual_checkout_at: string | null;
  agreed_price: string;
  folio_id: number;
  folio_status: string;
  balance: string;
  forced_checkout_reason: string | null;
};

export type User = {
  id: number;
  email: string;
  name: string;
  role_code: string;
  is_active: boolean;
  created_at: string;
};

export type Override = { permission_code: string; effect: "grant" | "deny"; reason: string | null };

export type UserDetail = User & { overrides: Override[]; permissions: string[] };

export type PermissionInfo = { code: string; description: string; roles: string[] };

export type AuditEvent = {
  id: number;
  created_at: string;
  actor_type: string;
  actor_user_id: number | null;
  actor_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string | null;
  changes: Record<string, unknown> | null;
  reason: string | null;
};

// Guest register row (owner, 2026-11-28).
export type RegisterRow = {
  stay_id: number;
  bill_number: string | null;
  status: "active" | "checked_out" | "cancelled";
  room_number: string;
  guest_name: string;
  guest_phone: string;
  guest_email: string | null;
  guest_address: string | null;
  occupancy: number;
  plan_name: string;
  period_hours: number;
  rate: string;
  listed_rate: string;
  check_in_at: string;
  expected_checkout_at: string | null;
  checkout_at: string | null;
  room_periods: number;
  charged: string;
  paid: string;
  balance: string;
};

// --- Bookkeeping (docs/bookkeeping-design.md, owner 2026-11-28) ---------------------------

export type AccountKind = "asset" | "liability" | "equity" | "income" | "expense";

// An account of the lodge's books. is_money: a place real money sits (drawer, bank).
export type Account = {
  id: number;
  name: string;
  kind: AccountKind;
  is_money: boolean;
  system_code: string | null; // the app posts to it itself: can't be renamed or deactivated
  is_active: boolean;
  has_starting_balance: boolean; // money accounts: its one starting balance is already entered
  created_at: string;
};

// How a guest pays (named by the lodge), landing in one money account.
export type PaymentMethod = { id: number; name: string; account_id: number; account_name: string; is_active: boolean };

export type EntryType =
  | "guest_payment" | "guest_refund" | "expense" | "income" | "opening_balance" | "cash_out" | "transfer"
  | "adjustment" | "reversal";

// One ledger entry: money moved from the credit account to the debit account.
export type LedgerEntry = {
  id: number;
  entry_type: EntryType;
  amount: string;
  occurred_at: string;
  business_date: string;
  debit_account_id: number;
  debit_account_name: string;
  credit_account_id: number;
  credit_account_name: string;
  payment_method_name: string | null;
  description: string | null;
  reference: string | null;
  related_entry_id: number | null;
  reversed_entry_type: EntryType | null;
  reason: string | null;
  stay_id: number | null;
  created_by_name: string | null;
  is_reversed: boolean;
};

export type CashbookDay = {
  date: string;
  opening_balance: string;
  total_in: string;          // real money in: no reversals, no entries reversed the same day
  total_out: string;
  total_corrections: string; // reversals of earlier days + count corrections
  closing_balance: string;   // opening + in - out + corrections
  accounts: {
    account_id: number; name: string; is_active: boolean;
    opening: string; money_in: string; money_out: string; corrections: string; closing: string;
  }[];
  money_in: LedgerEntry[];    // into a money account (struck through if reversed)
  money_out: LedgerEntry[];   // out of a money account (a transfer is in both)
  corrections: LedgerEntry[]; // reversals and count corrections made this day
  spent: string;
  moved_out: string;          // owner withdrawals
  refunds: string;
};
