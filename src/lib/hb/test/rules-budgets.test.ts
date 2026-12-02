import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;

beforeAll(async () => {
  state = emptyState();
  state.categories = ['Boodschappen', 'Vervoer', 'Abonnementen'];
  const g = (id: number, p: Parameters<typeof split>[0]) => ({ id: String(id), transactions: [split(p)] });
  state.groups = [
    g(1, { transaction_journal_id: '11', date: '2026-10-02T00:00:00+02:00', amount: '40', destination_name: 'Albert Heijn 1427', description: 'Betaalautomaat', category_name: 'Boodschappen' }),
    g(2, { transaction_journal_id: '12', date: '2026-10-05T00:00:00+02:00', amount: '60', destination_name: 'Albert Heijn 2210', description: 'Betaalautomaat', category_name: 'Boodschappen' }),
    g(3, { transaction_journal_id: '13', date: '2026-10-06T00:00:00+02:00', amount: '64.10', destination_name: 'Tinq Beilen', description: 'Tankstation', category_name: null }),
    g(4, { transaction_journal_id: '14', date: '2026-10-07T00:00:00+02:00', amount: '11.99', destination_name: 'Spotify', description: 'Incasso', category_name: 'Abonnementen', budget_name: 'Abonnementen' }),
    g(5, { transaction_journal_id: '15', date: '2026-10-08T00:00:00+02:00', amount: '10', type: 'deposit', source_name: 'Albert Heijn 1427', destination_name: 'Rabo privé', description: 'Retour', category_name: 'Boodschappen' }),
  ];
  state.ruleGroups = [{ id: '1', title: 'Huishoudboekje-app' }];
  state.rules = [
    { id: '50', body: { title: 'AH → Boodschappen', rule_group_id: '1', trigger: 'store-journal', active: true, strict: true, stop_processing: false, triggers: [{ type: 'destination_account_contains', value: 'albert heijn' }], actions: [{ type: 'set_category', value: 'Boodschappen' }] } },
    { id: '51', body: { title: 'Firefly-only', rule_group_id: '1', trigger: 'store-journal', active: true, strict: true, stop_processing: false, triggers: [{ type: 'external_id_is', value: 'x' }], actions: [{ type: 'set_category', value: 'Vervoer' }] } },
  ];
  state.budgets = [
    { id: '7', attributes: { name: 'Boodschappen', active: true, auto_budget_type: 'reset', auto_budget_amount: '600.00', auto_budget_period: 'monthly' }, limits: [{ id: '70', start: '2026-10-01', end: '2026-10-31', amount: '600.00' }] },
    { id: '8', attributes: { name: 'Abonnementen', active: true, auto_budget_type: null, auto_budget_amount: null, auto_budget_period: null }, limits: [] },
  ];
  h = await harness(state, new Date('2026-10-10T10:00:00Z'));
});
afterAll(() => h.close());

describe('rules', () => {
  it('lists rules with hits this month, or null when the app cannot evaluate them', async () => {
    const r = (await h.get('/api/rules')).json();
    expect(r.rules.find((x: { id: string }) => x.id === '50')).toMatchObject({ title: 'AH → Boodschappen', hitsThisMonth: 2, strict: true });
    expect(r.rules.find((x: { id: string }) => x.id === '51').hitsThisMonth).toBeNull();
    expect(r.appGroupId).toBe('1');
  });

  it('tests an unsaved rule against the book, with the changes it would make', async () => {
    const t = (await h.send('POST', '/api/rules/test', { triggers: [{ type: 'description_contains', value: 'tankstation' }], actions: [{ type: 'set_category', value: 'Vervoer' }] })).json();
    expect(t).toMatchObject({ count: 1, changes: 1, evaluable: true });
    expect(t.examples[0]).toMatchObject({ counterparty: 'Tinq Beilen', newCategory: 'Vervoer' });
    const any = (await h.send('POST', '/api/rules/test', { strict: false, triggers: [{ type: 'description_contains', value: 'tankstation' }, { type: 'destination_account_is', value: 'Spotify' }], actions: [] })).json();
    expect(any.count).toBe(2);
  });

  it('creates, updates, switches off, applies and deletes a rule in Firefly', async () => {
    const body = { title: 'Tank → Vervoer', triggers: [{ type: 'description_contains', value: 'tankstation' }], actions: [{ type: 'set_category', value: 'Vervoer' }] };
    const c = await h.send('POST', '/api/rules', body);
    expect(c.statusCode).toBe(200);
    const id = c.json().id;
    expect(state.rules.find((r) => r.id === id)!.body).toMatchObject({ rule_group_id: '1', strict: true, active: true, triggers: [{ type: 'description_contains', value: 'tankstation', prohibited: false }] });
    expect((await h.send('PUT', `/api/rules/${id}`, { ...body, strict: false, stopProcessing: true })).statusCode).toBe(200);
    expect(state.rules.find((r) => r.id === id)!.body).toMatchObject({ strict: false, stop_processing: true });
    expect((await h.send('PATCH', `/api/rules/${id}`, { active: false })).statusCode).toBe(200);
    expect(state.rules.find((r) => r.id === id)!.body.active).toBe(false);
    expect((await h.send('POST', `/api/rules/${id}/apply`, { start: '2026-10-01', end: '2026-10-31' })).statusCode).toBe(200);
    expect(state.triggered).toEqual([{ id, start: '2026-10-01', end: '2026-10-31' }]);
    expect((await h.send('POST', `/api/rules/${id}/apply`, { start: '2026-10-31', end: '2026-10-01' })).statusCode).toBe(400);
    expect((await h.send('DELETE', `/api/rules/${id}`)).statusCode).toBe(200);
    expect(state.rules.some((r) => r.id === id)).toBe(false);
    expect((await h.send('POST', '/api/rules', { title: 'x', triggers: [], actions: [] })).statusCode).toBe(400);
  });
});

describe('budgets', () => {
  it('shows spent (by budget, else by category, minus refunds), remaining and forecast', async () => {
    const b = (await h.get('/api/budgets?month=2026-10')).json();
    expect(b).toMatchObject({ month: '2026-10', day: 10, days: 31 });
    const bood = b.budgets.find((x: { name: string }) => x.name === 'Boodschappen');
    expect(bood).toMatchObject({ limitCents: 60000, spentCents: 9000, remainingCents: 51000, pct: 15, forecastCents: 27900, fixed: false });
    const abo = b.budgets.find((x: { name: string }) => x.name === 'Abonnementen');
    expect(abo).toMatchObject({ limitCents: null, spentCents: 1199, pct: null });
  });

  it('creates a budget with a monthly auto-budget and changes the amount from this month on', async () => {
    const c = await h.send('POST', '/api/budgets', { name: 'Vervoer', amount: 350, fixed: false });
    expect(c.statusCode).toBe(200);
    const id = c.json().id;
    expect(state.budgets!.find((x) => x.id === id)!.attributes).toMatchObject({ auto_budget_type: 'reset', auto_budget_amount: '350.00', auto_budget_period: 'monthly' });
    expect((await h.send('PUT', `/api/budgets/${id}`, { amount: 400, fixed: true })).statusCode).toBe(200);
    expect(state.budgets!.find((x) => x.id === id)!.limits).toEqual([expect.objectContaining({ start: '2026-10-01', end: '2026-10-31', amount: '400.00' })]);
    const v = (await h.get('/api/budgets?month=2026-10')).json().budgets.find((x: { id: string }) => x.id === id);
    expect(v).toMatchObject({ limitCents: 40000, fixed: true, spentCents: 0 });
    // A fixed budget's forecast is what is spent so far.
    expect((await h.send('PUT', '/api/budgets/7', { fixed: true })).statusCode).toBe(200);
    const bood = (await h.get('/api/budgets?month=2026-10')).json().budgets.find((x: { id: string }) => x.id === '7');
    expect(bood.forecastCents).toBe(9000);
  });
});
