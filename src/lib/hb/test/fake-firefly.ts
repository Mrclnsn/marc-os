import Fastify, { type FastifyInstance } from 'fastify';
import type { FfAccount, FfSplit } from '../firefly/types';

/**
 * In-memory stand-in for the parts of the Firefly III v1 API the backend uses.
 * Shapes follow Firefly 6.7.9 (JSON:API style: data[].id + attributes, meta.pagination).
 * Used by the tests and by the demo environment (never by the real app).
 * With `liveBalances`, asset balances are computed from the transactions, like Firefly does.
 */
export interface MockState {
  accounts: { id: string; attributes: FfAccount; balanceAt?: Record<string, string> }[];
  groups: { id: string; transactions: FfSplit[] }[];
  categories: string[];
  ruleGroups: { id: string; title: string }[];
  rules: { id: string; body: Record<string, unknown> }[];
  webhooks: { id: string; body: Record<string, unknown>; secret: string }[];
  budgets?: { id: string; attributes: Record<string, unknown>; limits: { id: string; start: string; end: string; amount: string }[] }[];
  triggered?: { id: string; start: string; end: string }[];
  puts: { path: string; body: Record<string, unknown> }[];
  token: string;
  /** Demo: compute asset balances from the transactions (including the opening-balance booking). */
  liveBalances?: boolean;
}

export function emptyState(): MockState {
  return { accounts: [], groups: [], categories: ['Giften', 'Boodschappen', 'Zorg'], ruleGroups: [], rules: [], webhooks: [], puts: [], token: 'test-token-0123456789abcdef' };
}

function page<T>(items: T[], q: { page?: string; limit?: string }) {
  const limit = Number(q.limit ?? 50);
  const p = Number(q.page ?? 1);
  const total_pages = Math.max(1, Math.ceil(items.length / limit));
  return { data: items.slice((p - 1) * limit, p * limit), meta: { pagination: { total: items.length, count: 0, per_page: limit, current_page: p, total_pages } } };
}

export async function startMockFirefly(state: MockState): Promise<{ app: FastifyInstance; url: string }> {
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.authorization !== `Bearer ${state.token}`) return reply.code(401).send({ message: 'Unauthenticated.' });
  });
  let nextId = 1000;

  const balanceOf = (a: MockState['accounts'][number], date?: string): string => {
    if (!state.liveBalances || a.attributes.type !== 'asset') return (date && a.balanceAt?.[date]) ?? a.attributes.current_balance;
    const until = date ?? '9999-12-31';
    let cents = 0;
    for (const g of state.groups)
      for (const t of g.transactions) {
        if (t.date.slice(0, 10) > until) continue;
        const amt = Math.round(Number(t.amount) * 100);
        if (t.destination_id === a.id) cents += amt;
        if (t.source_id === a.id) cents -= amt;
      }
    return (cents / 100).toFixed(2);
  };

  app.get('/api/v1/about', async () => ({ data: { version: '6.7.9', api_version: '6.7.9', php_version: '8.4', os: 'Linux' } }));

  app.get('/api/v1/accounts', async (req) => {
    const q = req.query as { type: string; date?: string; page?: string; limit?: string };
    const want = q.type === 'liabilities' ? ['liabilities', 'liability'] : [q.type];
    const items = state.accounts
      .filter((a) => q.type === 'all' || want.includes(a.attributes.type))
      .map((a) => ({ type: 'accounts', id: a.id, attributes: { ...a.attributes, current_balance: balanceOf(a, q.date) } }));
    return page(items, q);
  });

  app.get('/api/v1/accounts/:id', async (req, reply) => {
    const a = state.accounts.find((x) => x.id === (req.params as { id: string }).id);
    if (!a) return reply.code(404).send({ message: 'Resource not found' });
    const date = (req.query as { date?: string }).date;
    return { data: { type: 'accounts', id: a.id, attributes: { ...a.attributes, current_balance: balanceOf(a, date) } } };
  });

  app.put('/api/v1/accounts/:id', async (req, reply) => {
    const a = state.accounts.find((x) => x.id === (req.params as { id: string }).id);
    if (!a) return reply.code(404).send({ message: 'Resource not found' });
    const body = req.body as Record<string, unknown>;
    state.puts.push({ path: `/accounts/${a.id}`, body });
    if (state.liveBalances && typeof body.opening_balance === 'string') {
      const date = String(body.opening_balance_date ?? a.attributes.opening_balance_date ?? '').slice(0, 10);
      let g = state.groups.find((x) => x.transactions[0]!.type === 'opening balance' && x.transactions[0]!.destination_id === a.id);
      if (!g) {
        g = { id: String(nextId++), transactions: [split({ transaction_journal_id: String(nextId++), date, amount: '0', type: 'opening balance', description: `Beginsaldo voor "${a.attributes.name}"`, source_id: '1', source_name: `Initial balance for "${a.attributes.name}"`, source_type: 'Initial balance account', destination_id: a.id, destination_name: a.attributes.name, destination_type: 'Asset account' })] };
        state.groups.push(g);
      }
      g.transactions[0]!.amount = body.opening_balance;
      g.transactions[0]!.date = `${date}T00:00:00+02:00`;
      a.attributes.opening_balance = body.opening_balance;
      a.attributes.opening_balance_date = `${date}T00:00:00+02:00`;
      return { data: { type: 'accounts', id: a.id, attributes: { ...a.attributes, current_balance: balanceOf(a) } } };
    }
    if (typeof body.opening_balance === 'string') {
      // Like Firefly: the balance moves with the change in opening balance.
      const diff = Number(body.opening_balance) - Number(a.attributes.opening_balance ?? '0');
      const shift = (v: string) => (Number(v) + diff).toFixed(2);
      a.attributes.current_balance = shift(a.attributes.current_balance);
      for (const k of Object.keys(a.balanceAt ?? {})) a.balanceAt![k] = shift(a.balanceAt![k]!);
      a.attributes.opening_balance = body.opening_balance;
    }
    if (typeof body.opening_balance_date === 'string') a.attributes.opening_balance_date = `${body.opening_balance_date}T00:00:00+02:00`;
    return { data: { type: 'accounts', id: a.id, attributes: a.attributes } };
  });

  app.delete('/api/v1/accounts/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!state.accounts.some((x) => x.id === id)) return reply.code(404).send({ message: 'Resource not found' });
    state.accounts = state.accounts.filter((x) => x.id !== id);
    state.groups = state.groups.filter((g) => !g.transactions.some((t) => t.source_id === id || t.destination_id === id));
    return reply.code(204).send();
  });

  app.get('/api/v1/categories', async (req) =>
    page(state.categories.map((name, i) => ({ type: 'categories', id: String(i + 1), attributes: { name } })), req.query as object),
  );

  app.post('/api/v1/categories', async (req) => {
    const name = (req.body as { name: string }).name;
    state.categories.push(name);
    return { data: { type: 'categories', id: String(state.categories.length), attributes: { name } } };
  });

  app.get('/api/v1/transactions', async (req) => {
    const q = req.query as { start: string; end: string; type?: string; page?: string; limit?: string };
    const items = state.groups
      .filter((g) => g.transactions.some((t) => t.date.slice(0, 10) >= q.start && t.date.slice(0, 10) <= q.end))
      .filter((g) => !q.type || q.type === 'all' || g.transactions[0]!.type === q.type)
      .map((g) => ({ type: 'transactions', id: g.id, attributes: { group_title: null, transactions: g.transactions } }));
    return page(items, q);
  });

  app.get('/api/v1/accounts/:id/transactions', async (req) => {
    const id = (req.params as { id: string }).id;
    const q = req.query as { start: string; end: string; page?: string; limit?: string };
    const items = state.groups
      .filter((g) => g.transactions.some((t) => (t.source_id === id || t.destination_id === id) && t.date.slice(0, 10) >= (q.start ?? '0000') && t.date.slice(0, 10) <= (q.end ?? '9999')))
      .map((g) => ({ type: 'transactions', id: g.id, attributes: { group_title: null, transactions: g.transactions } }));
    return page(items, q);
  });

  app.post('/api/v1/accounts', async (req) => {
    const b = req.body as Record<string, unknown>;
    const id = String(nextId++);
    const attributes = {
      name: String(b.name), type: String(b.type ?? 'asset'), account_role: (b.account_role as string) ?? 'defaultAsset', liability_type: (b.liability_type as string) ?? null, iban: (b.iban as string) ?? null, active: true,
      current_balance: String(b.opening_balance ?? '0'), current_balance_date: null, currency_code: 'EUR', opening_balance: (b.opening_balance as string) ?? null,
      opening_balance_date: b.opening_balance_date ? `${b.opening_balance_date}T00:00:00+02:00` : null,
    } as FfAccount;
    const a = { id, attributes };
    state.accounts.push(a);
    if (state.liveBalances && b.opening_balance) {
      state.groups.push({ id: String(nextId++), transactions: [split({ transaction_journal_id: String(nextId++), date: `${b.opening_balance_date}T00:00:00+02:00`, amount: String(b.opening_balance), type: 'opening balance', description: `Beginsaldo voor "${attributes.name}"`, source_id: '1', source_name: 'Initial balance', source_type: 'Initial balance account', destination_id: id, destination_name: attributes.name, destination_type: 'Asset account' })] });
    }
    return { data: { type: 'accounts', id, attributes } };
  });

  app.post('/api/v1/transactions', async (req) => {
    const b = req.body as { transactions: Record<string, string>[] };
    const t = b.transactions[0]!;
    const named = (name: string | undefined, type: string) => {
      const existing = state.accounts.find((a) => a.attributes.name === name && a.attributes.type === type);
      if (existing) return existing.id;
      const id = String(nextId++);
      state.accounts.push({ id, attributes: { name: name ?? '(onbekend)', type, account_role: null, liability_type: null, iban: null, active: true, current_balance: '0', current_balance_date: null, currency_code: 'EUR' } as FfAccount });
      return id;
    };
    const nameOf = (id: string) => state.accounts.find((a) => a.id === id)?.attributes.name ?? null;
    const source_id = t.source_id ?? named(t.source_name, 'revenue');
    const destination_id = t.destination_id ?? named(t.destination_name, 'expense');
    const g = {
      id: String(nextId++),
      transactions: [
        split({
          transaction_journal_id: String(nextId++), type: t.type!, date: `${t.date}T00:00:00+02:00`, amount: t.amount!, description: t.description!,
          source_id, source_name: nameOf(source_id), source_iban: t.source_iban ?? null, destination_id, destination_name: nameOf(destination_id), destination_iban: t.destination_iban ?? null,
          notes: t.notes ?? null, tags: [], category_name: t.category_name ?? null,
        }),
      ],
    };
    state.groups.push(g);
    return { data: { type: 'transactions', id: g.id, attributes: { group_title: null, transactions: g.transactions } } };
  });

  app.get('/api/v1/transactions/:id', async (req, reply) => {
    const g = state.groups.find((x) => x.id === (req.params as { id: string }).id);
    if (!g) return reply.code(404).send({ message: 'Resource not found' });
    return { data: { type: 'transactions', id: g.id, attributes: { group_title: null, transactions: g.transactions } } };
  });

  app.put('/api/v1/transactions/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const body = req.body as { transactions: Partial<FfSplit>[] };
    state.puts.push({ path: `/transactions/${id}`, body: body as Record<string, unknown> });
    const g = state.groups.find((x) => x.id === id);
    if (!g) return reply.code(404).send({ message: 'Resource not found' });
    const nameOf = (aid: string | null | undefined) => state.accounts.find((a) => a.id === aid)?.attributes.name ?? null;
    // Like Firefly: with several splits in the request, journals that are not listed are removed and
    // splits without a journal id are created (a split of one transaction into parts).
    const replace = body.transactions.length > 1 || body.transactions.some((c) => !c.transaction_journal_id);
    const kept: FfSplit[] = [];
    for (const change of body.transactions) {
      let s = change.transaction_journal_id ? g.transactions.find((t) => t.transaction_journal_id === change.transaction_journal_id) : undefined;
      if (!s && !change.transaction_journal_id) {
        const base = g.transactions[0]!;
        s = { ...base, transaction_journal_id: String(nextId++), tags: [], notes: null };
        g.transactions.push(s);
      }
      if (!s) continue;
      kept.push(s);
      if (change.category_name !== undefined) s.category_name = change.category_name;
      if (change.tags !== undefined) s.tags = change.tags;
      if (change.notes !== undefined) s.notes = change.notes;
      if (change.amount !== undefined) s.amount = String(change.amount);
      if (change.description !== undefined) s.description = change.description;
      if (change.type !== undefined) s.type = change.type;
      if (change.destination_id !== undefined) {
        s.destination_id = change.destination_id;
        s.destination_name = nameOf(change.destination_id);
        s.destination_type = 'Asset account';
      }
    }
    if (replace) g.transactions = kept;
    return { data: { type: 'transactions', id: g.id, attributes: { group_title: null, transactions: g.transactions } } };
  });

  app.get('/api/v1/tags/:tag/transactions', async (req) => {
    const { tag } = req.params as { tag: string };
    const q = req.query as { start: string; end: string; page?: string; limit?: string };
    const items = state.groups
      .filter((g) => g.transactions.some((t) => t.tags.includes(tag) && t.date.slice(0, 10) >= q.start && t.date.slice(0, 10) <= q.end))
      .map((g) => ({ type: 'transactions', id: g.id, attributes: { group_title: null, transactions: g.transactions } }));
    return page(items, q);
  });

  app.get('/api/v1/rule-groups', async (req) =>
    page(state.ruleGroups.map((g) => ({ type: 'rule_groups', id: g.id, attributes: { title: g.title, active: true } })), req.query as object),
  );
  app.post('/api/v1/rule-groups', async (req) => {
    const id = String(nextId++);
    const title = (req.body as { title: string }).title;
    state.ruleGroups.push({ id, title });
    return { data: { type: 'rule_groups', id, attributes: { title, active: true } } };
  });
  app.get('/api/v1/rules', async (req) => page(state.rules.map((r) => ({ type: 'rules', id: r.id, attributes: r.body })), req.query as object));
  app.post('/api/v1/rules', async (req) => {
    const id = String(nextId++);
    state.rules.push({ id, body: req.body as Record<string, unknown> });
    return { data: { type: 'rules', id, attributes: req.body } };
  });

  app.put('/api/v1/rules/:id', async (req, reply) => {
    const r = state.rules.find((x) => x.id === (req.params as { id: string }).id);
    if (!r) return reply.code(404).send({ message: 'Resource not found' });
    r.body = { ...r.body, ...(req.body as Record<string, unknown>) };
    return { data: { type: 'rules', id: r.id, attributes: r.body } };
  });
  app.delete('/api/v1/rules/:id', async (req, reply) => {
    state.rules = state.rules.filter((x) => x.id !== (req.params as { id: string }).id);
    return reply.code(204).send();
  });
  app.post('/api/v1/rules/:id/trigger', async (req, reply) => {
    const q = req.query as { start: string; end: string };
    (state.triggered ??= []).push({ id: (req.params as { id: string }).id, start: q.start, end: q.end });
    return reply.code(204).send();
  });

  app.get('/api/v1/budgets', async (req) =>
    page((state.budgets ?? []).map((b) => ({ type: 'budgets', id: b.id, attributes: b.attributes })), req.query as object),
  );
  app.post('/api/v1/budgets', async (req) => {
    const id = String(nextId++);
    const attributes = { active: true, ...(req.body as Record<string, unknown>) };
    (state.budgets ??= []).push({ id, attributes, limits: [] });
    return { data: { type: 'budgets', id, attributes } };
  });
  app.put('/api/v1/budgets/:id', async (req, reply) => {
    const b = (state.budgets ?? []).find((x) => x.id === (req.params as { id: string }).id);
    if (!b) return reply.code(404).send({ message: 'Resource not found' });
    b.attributes = { ...b.attributes, ...(req.body as Record<string, unknown>) };
    return { data: { type: 'budgets', id: b.id, attributes: b.attributes } };
  });
  app.get('/api/v1/budgets/:id/limits', async (req) => {
    const b = (state.budgets ?? []).find((x) => x.id === (req.params as { id: string }).id);
    const q = req.query as { start: string; end: string; page?: string; limit?: string };
    const items = (b?.limits ?? []).filter((l) => l.start <= q.end && l.end >= q.start);
    return page(items.map((l) => ({ type: 'budget_limits', id: l.id, attributes: { start: l.start, end: l.end, amount: l.amount, budget_id: b!.id } })), q);
  });
  app.post('/api/v1/budgets/:id/limits', async (req) => {
    const b = (state.budgets ?? []).find((x) => x.id === (req.params as { id: string }).id)!;
    const body = req.body as { start: string; end: string; amount: string };
    const id = String(nextId++);
    b.limits.push({ id, start: body.start, end: body.end, amount: body.amount });
    return { data: { type: 'budget_limits', id, attributes: body } };
  });
  app.put('/api/v1/budgets/:id/limits/:lid', async (req) => {
    const b = (state.budgets ?? []).find((x) => x.id === (req.params as { id: string }).id)!;
    const l = b.limits.find((x) => x.id === (req.params as { lid: string }).lid)!;
    Object.assign(l, req.body as object);
    return { data: { type: 'budget_limits', id: l.id, attributes: l } };
  });

  app.get('/api/v1/webhooks', async (req) =>
    page(state.webhooks.map((w) => ({ type: 'webhooks', id: w.id, attributes: { ...w.body, secret: w.secret } })), req.query as object),
  );
  app.post('/api/v1/webhooks', async (req, reply) => {
    const body = req.body as Record<string, unknown>;
    // Firefly 6.7 rejects the old singular fields.
    if ('trigger' in body || 'response' in body || 'delivery' in body) return reply.code(422).send({ message: 'prohibited' });
    const id = String(nextId++);
    const secret = `secret-${id}`;
    state.webhooks.push({ id, body, secret });
    return { data: { type: 'webhooks', id, attributes: { ...body, secret } } };
  });
  app.delete('/api/v1/webhooks/:id', async (req, reply) => {
    state.webhooks = state.webhooks.filter((w) => w.id !== (req.params as { id: string }).id);
    return reply.code(204).send();
  });

  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, url };
}

export function split(p: Partial<FfSplit> & { transaction_journal_id: string; date: string; amount: string }): FfSplit {
  return {
    type: 'withdrawal',
    currency_code: 'EUR',
    description: 'test',
    source_id: '204',
    source_name: 'Rabo privé',
    source_iban: null,
    source_type: 'Asset account',
    destination_id: '900',
    destination_name: 'Winkel',
    destination_iban: null,
    destination_type: 'Expense account',
    category_id: null,
    category_name: null,
    tags: [],
    notes: null,
    ...p,
  };
}
