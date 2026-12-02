import type {
  FfAccount,
  FfBudget,
  FfBudgetLimit,
  FfList,
  FfRule,
  FfRuleGroup,
  FfSingle,
  FfTransactionGroup,
  FfWebhook,
} from './types';

export class FireflyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = 'FireflyError';
  }
}

export interface FireflyClientOptions {
  baseUrl: string; // e.g. http://app:8080 (without /api/v1)
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

type Query = Record<string, string | number | undefined>;

/**
 * Thin typed client for the Firefly III REST API (v1). The backend is the only
 * component that holds the token; the browser never talks to Firefly directly.
 */
export class FireflyClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: FireflyClientOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '') + '/api/v1';
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  private async request<T>(method: string, path: string, query?: Query, body?: unknown): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    if (!this.opts.token) throw new FireflyError('Firefly is nog niet gekoppeld (FIREFLY_TOKEN ontbreekt in .env).', 503, '');
    const res = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.opts.token}`,
        Accept: 'application/vnd.api+json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'manual',
    }).catch((err: unknown) => {
      throw new FireflyError(`Firefly is niet bereikbaar (${String((err as Error)?.message ?? err)}).`, 503, '');
    });
    const text = await res.text();
    if (!res.ok) {
      // Never include the token; the body is Firefly's error message.
      throw new FireflyError(`Firefly ${method} ${path} failed with ${res.status}`, res.status, text.slice(0, 2000));
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Fetches every page of a list endpoint. */
  async listAll<T>(path: string, query: Query = {}): Promise<{ id: string; attributes: T }[]> {
    const out: { id: string; attributes: T }[] = [];
    for (let page = 1; ; page++) {
      const res = await this.request<FfList<T>>('GET', path, { limit: 100, ...query, page });
      out.push(...res.data.map((d) => ({ id: d.id, attributes: d.attributes })));
      const total = res.meta.pagination?.total_pages ?? 1;
      if (page >= total || res.data.length === 0) break;
    }
    return out;
  }

  about() {
    return this.request<{ data: { version: string; api_version: string; php_version: string; os: string } }>('GET', '/about');
  }

  // --- accounts --------------------------------------------------------------

  listAccounts(type: 'asset' | 'liabilities' | 'expense' | 'revenue' | 'all', date?: string) {
    return this.listAll<FfAccount>('/accounts', { type, date });
  }

  /** Account with its balance at the end of `date` (YYYY-MM-DD). */
  async getAccount(id: string | number, date?: string) {
    const res = await this.request<FfSingle<FfAccount>>('GET', `/accounts/${id}`, { date });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  /** Partial update of an account (Firefly keeps fields that are not sent). */
  async updateAccount(id: string | number, body: Record<string, unknown>) {
    const res = await this.request<FfSingle<FfAccount>>('PUT', `/accounts/${id}`, {}, body);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async createAccount(body: Record<string, unknown>) {
    const res = await this.request<FfSingle<FfAccount>>('POST', '/accounts', {}, body);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  /** Aantal boekingen van een rekening (zonder start en eind geeft Firefly alles; buiten 1970 tot 2038 weigert hij datums). */
  async countAccountTransactions(id: string | number): Promise<number> {
    const res = await this.request<FfList<unknown>>('GET', `/accounts/${id}/transactions`, { limit: 1 });
    return res.meta.pagination?.total ?? 0;
  }

  /** Verwijdert een rekening; Firefly verwijdert de boekingen van die rekening mee. */
  async deleteAccount(id: string | number) {
    await this.request('DELETE', `/accounts/${id}`);
  }

  /** Wist definitief alles wat in Firefly al verwijderd was. Niet terug te draaien. */
  async purgeDeleted() {
    await this.request('DELETE', '/data/purge');
  }

  /** Transactions of one account between two dates (inclusive). */
  listAccountTransactions(id: string | number, start: string, end: string) {
    return this.listAll<FfTransactionGroup>(`/accounts/${id}/transactions`, { start, end });
  }

  // --- transactions ----------------------------------------------------------

  /** One new transaction (one split). Firefly finds or creates the expense/revenue account by name. */
  async createTransaction(split: Record<string, unknown>, opts: { applyRules?: boolean } = {}) {
    const res = await this.request<FfSingle<FfTransactionGroup>>('POST', '/transactions', {}, {
      error_if_duplicate_hash: false,
      apply_rules: opts.applyRules ?? true,
      fire_webhooks: true,
      transactions: [split],
    });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async getTransactionGroup(groupId: string | number) {
    const res = await this.request<FfSingle<FfTransactionGroup>>('GET', `/transactions/${groupId}`);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  listTransactions(start: string, end: string, type: 'all' | 'withdrawal' | 'deposit' | 'transfer' = 'all') {
    return this.listAll<FfTransactionGroup>('/transactions', { start, end, type });
  }

  listTagTransactions(tag: string, start: string, end: string) {
    return this.listAll<FfTransactionGroup>(`/tags/${encodeURIComponent(tag)}/transactions`, { start, end });
  }

  /**
   * Sets category and tags on one split (journal) of a group. Tags replace the existing list,
   * so callers pass the merged list. Other splits are left alone.
   */
  async updateSplit(
    groupId: string | number,
    journalId: string | number,
    change: { category_name?: string | null; tags?: string[]; notes?: string | null; budget_name?: string | null },
  ) {
    const res = await this.request<FfSingle<FfTransactionGroup>>('PUT', `/transactions/${groupId}`, {}, {
      apply_rules: false,
      fire_webhooks: true,
      transactions: [{ transaction_journal_id: String(journalId), ...change }],
    });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  /** Any change on one split (type, destination, amount, …); Firefly keeps what is not sent. */
  async updateSplitRaw(groupId: string | number, journalId: string | number, change: Record<string, unknown>) {
    const res = await this.request<FfSingle<FfTransactionGroup>>('PUT', `/transactions/${groupId}`, {}, {
      apply_rules: false,
      fire_webhooks: true,
      transactions: [{ transaction_journal_id: String(journalId), ...change }],
    });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  /**
   * Replaces the splits of a group: listed journals are updated, splits without a journal id are
   * created, and journals that are not listed are removed (Firefly's group update).
   */
  async updateGroupSplits(groupId: string | number, groupTitle: string, splits: Record<string, unknown>[]) {
    const res = await this.request<FfSingle<FfTransactionGroup>>('PUT', `/transactions/${groupId}`, {}, {
      apply_rules: false,
      fire_webhooks: true,
      group_title: groupTitle,
      transactions: splits,
    });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  listCategories() {
    return this.listAll<{ name: string }>('/categories');
  }

  async createCategory(name: string) {
    await this.request('POST', '/categories', {}, { name });
  }

  // --- rules -----------------------------------------------------------------

  listRuleGroups() {
    return this.listAll<FfRuleGroup>('/rule-groups');
  }

  async createRuleGroup(title: string, description: string) {
    const res = await this.request<FfSingle<FfRuleGroup>>('POST', '/rule-groups', {}, { title, description, active: true });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  listRules() {
    return this.listAll<FfRule>('/rules');
  }

  async createRule(rule: Omit<FfRule, 'active' | 'strict' | 'stop_processing'> & { description?: string }) {
    const res = await this.request<FfSingle<FfRule>>('POST', '/rules', {}, { active: true, strict: true, stop_processing: false, ...rule });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async updateRule(id: string | number, rule: Partial<FfRule> & { description?: string }) {
    const res = await this.request<FfSingle<FfRule>>('PUT', `/rules/${id}`, {}, rule);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async deleteRule(id: string | number) {
    await this.request('DELETE', `/rules/${id}`);
  }

  /** Runs a stored rule on existing transactions in a period (Firefly applies the actions). */
  async triggerRule(id: string | number, start: string, end: string) {
    await this.request('POST', `/rules/${id}/trigger`, { start, end });
  }

  // --- budgets ---------------------------------------------------------------

  listBudgets() {
    return this.listAll<FfBudget>('/budgets');
  }

  listBudgetLimits(budgetId: string | number, start: string, end: string) {
    return this.listAll<FfBudgetLimit>(`/budgets/${budgetId}/limits`, { start, end });
  }

  async createBudget(b: Partial<FfBudget> & { name: string }) {
    const res = await this.request<FfSingle<FfBudget>>('POST', '/budgets', {}, b);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async updateBudget(id: string | number, b: Partial<FfBudget>) {
    const res = await this.request<FfSingle<FfBudget>>('PUT', `/budgets/${id}`, {}, b);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async createBudgetLimit(budgetId: string | number, l: { start: string; end: string; amount: string }) {
    await this.request('POST', `/budgets/${budgetId}/limits`, {}, { ...l, budget_id: String(budgetId) });
  }

  async updateBudgetLimit(budgetId: string | number, limitId: string | number, l: { start: string; end: string; amount: string }) {
    await this.request('PUT', `/budgets/${budgetId}/limits/${limitId}`, {}, l);
  }

  // --- webhooks --------------------------------------------------------------

  listWebhooks() {
    return this.listAll<FfWebhook>('/webhooks');
  }

  async createWebhook(w: { title: string; url: string; triggers: string[]; responses: string[]; deliveries: string[] }) {
    const res = await this.request<FfSingle<FfWebhook>>('POST', '/webhooks', {}, { active: true, ...w });
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async getWebhook(id: string | number) {
    const res = await this.request<FfSingle<FfWebhook>>('GET', `/webhooks/${id}`);
    return { id: res.data.id, attributes: res.data.attributes };
  }

  async deleteWebhook(id: string | number) {
    await this.request('DELETE', `/webhooks/${id}`);
  }
}
