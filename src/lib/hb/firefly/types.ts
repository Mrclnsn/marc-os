/** Subset of the Firefly III v1 API types that the backend uses (Firefly 6.7.x). */

export interface FfSingle<T> {
  data: { type: string; id: string; attributes: T };
}

export interface FfList<T> {
  data: { type: string; id: string; attributes: T }[];
  meta: { pagination?: { total: number; count: number; per_page: number; current_page: number; total_pages: number } };
}

export type TransactionType = 'withdrawal' | 'deposit' | 'transfer' | 'opening balance' | 'reconciliation' | string;

export interface FfSplit {
  transaction_journal_id: string;
  type: TransactionType;
  date: string;
  amount: string;
  currency_code: string;
  description: string;
  source_id: string | null;
  source_name: string | null;
  source_iban: string | null;
  source_type: string | null;
  destination_id: string | null;
  destination_name: string | null;
  destination_iban: string | null;
  destination_type: string | null;
  category_id: string | null;
  category_name: string | null;
  budget_id?: string | null;
  budget_name?: string | null;
  tags: string[];
  notes: string | null;
}

export interface FfTransactionGroup {
  group_title: string | null;
  transactions: FfSplit[];
}

export interface FfAccount {
  name: string;
  type: 'asset' | 'expense' | 'revenue' | 'liability' | 'liabilities' | string;
  account_role: string | null;
  liability_type: 'loan' | 'debt' | 'mortgage' | null | string;
  iban: string | null;
  active: boolean;
  current_balance: string;
  current_balance_date: string | null;
  currency_code: string;
  include_net_worth?: boolean;
  notes?: string | null;
  opening_balance?: string | null;
  opening_balance_date?: string | null;
}

export interface FfRuleGroup {
  title: string;
  active: boolean;
}

export interface FfRule {
  title: string;
  description?: string | null;
  order?: number;
  rule_group_id: string;
  trigger: 'store-journal' | 'update-journal' | 'manual-activation';
  active: boolean;
  strict: boolean;
  stop_processing: boolean;
  triggers: { type: string; value: string; prohibited?: boolean; active?: boolean; stop_processing?: boolean }[];
  actions: { type: string; value: string | null; active?: boolean; stop_processing?: boolean }[];
}

export interface FfWebhook {
  title: string;
  active: boolean;
  secret: string;
  url: string;
  triggers: string[];
  responses: string[];
  deliveries: string[];
}

/** Body that Firefly POSTs to a webhook URL. */
export interface FfWebhookMessage {
  uuid: string;
  user_id: number;
  user_group_id?: number;
  trigger: string; // STORE_TRANSACTION | UPDATE_TRANSACTION | DESTROY_TRANSACTION | ...
  response: string; // TRANSACTIONS | ...
  url: string;
  version: string;
  content: {
    id?: number | string;
    group_title?: string | null;
    transactions?: FfSplit[];
  };
}

export interface FfBudget {
  name: string;
  active: boolean;
  order?: number;
  auto_budget_type: 'reset' | 'rollover' | 'adjusted' | null | string;
  auto_budget_amount: string | null;
  auto_budget_period: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'half_year' | 'yearly' | null | string;
  notes?: string | null;
}

export interface FfBudgetLimit {
  start: string;
  end: string;
  amount: string;
  budget_id: string;
  currency_code?: string;
}
