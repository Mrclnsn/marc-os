import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths, detectRecurring } from '../geld/recurring';
import type { FlatTx } from '../ledger/flatten';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;

const asset = (id: string, name: string, role = 'defaultAsset') => ({
  id,
  attributes: { name, type: 'asset', account_role: role, liability_type: null, iban: `NL00TEST000000${id}`, active: true, current_balance: '0', current_balance_date: null, currency_code: 'EUR', opening_balance: null, opening_balance_date: null },
});
let gid = 1;
const tx = (p: Parameters<typeof split>[0]) => ({ id: String(gid++), transactions: [split(p)] });

beforeAll(async () => {
  state = emptyState();
  state.liveBalances = true;
  state.categories.push('Abonnementen', 'Kleding', 'Wonen');
  state.accounts = [asset('204', 'Rabo privé'), asset('9', 'Knab spaar', 'savingAsset')];
  state.groups = [
    tx({ transaction_journal_id: '1', date: '2026-07-31T00:00:00+02:00', amount: '5000', type: 'opening balance', source_id: '1', source_name: 'Initial', source_type: 'Initial balance account', destination_id: '204', destination_name: 'Rabo privé', destination_type: 'Asset account' }),
    tx({ transaction_journal_id: '2', date: '2026-07-31T00:00:00+02:00', amount: '13718', type: 'opening balance', source_id: '1', source_name: 'Initial', source_type: 'Initial balance account', destination_id: '9', destination_name: 'Knab spaar', destination_type: 'Asset account' }),
    // A monthly subscription, four times.
    ...['2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'].map((d, i) => tx({ transaction_journal_id: String(10 + i), date: `${d}T00:00:00+02:00`, amount: '12.99', destination_name: 'Netflix', destination_id: '901', category_name: 'Abonnementen', description: 'Netflix' })),
    tx({ transaction_journal_id: '20', date: '2026-11-04T00:00:00+02:00', amount: '120', destination_name: 'Zalando', destination_id: '902', category_name: 'Kleding', description: 'Zalando kleding' }),
    tx({ transaction_journal_id: '21', date: '2026-11-12T00:00:00+02:00', amount: '80', type: 'deposit', source_name: 'Werkgever BV', source_id: '903', destination_id: '204', destination_name: 'Rabo privé', description: 'Vergoeding kleding' }),
    tx({ transaction_journal_id: '22', date: '2026-11-05T00:00:00+02:00', amount: '50', destination_name: 'Geldautomaat Assen', destination_id: '904', description: 'Geldautomaat Assen' }),
    tx({ transaction_journal_id: '23', date: '2026-11-06T00:00:00+02:00', amount: '100', destination_name: 'Albert Heijn', destination_id: '905', description: 'AH' }),
  ];
  state.budgets = [{ id: '50', attributes: { name: 'Abonnementen', active: true, auto_budget_type: 'reset', auto_budget_amount: '30' }, limits: [{ id: '51', start: '2026-11-01', end: '2026-11-30', amount: '30' }] }];
  h = await harness(state, new Date('2026-11-14T10:00:00Z'), { LEDGER_START: '2026-08-01' });
});
afterAll(() => h.close());

describe('vaste lasten', () => {
  it('finds a payment with a similar amount at a fixed rhythm, three times or more', () => {
    const t = (date: string, cents: number, cp = 'Ziggo'): FlatTx => ({ groupId: 1, journalId: 1, date, type: 'withdrawal', description: cp, account: 'R', accountId: '1', toAccount: null, toAccountId: null, counterparty: cp, counterpartyIban: null, cents: -cents, category: 'Wonen', budget: null, tags: [], notes: null });
    const found = detectRecurring([t('2026-01-28', 5500), t('2026-02-27', 5500), t('2026-03-29', 5650), t('2026-04-28', 5650), t('2026-02-10', 2000, 'Bol'), t('2026-05-02', 3100, 'Bol')]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: 'Ziggo', interval: 'maand', count: 4, category: 'Wonen', nextDate: '2026-05-28' });
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('proposes them, and a confirmed charge counts in the budget forecast', async () => {
    const r = (await h.get('/api/recurring')).json();
    const nf = r.items.find((x: { name: string }) => x.name === 'Netflix');
    expect(nf).toMatchObject({ status: 'voorstel', interval: 'maand', amountCents: 1299 });
    expect((await h.send('PUT', `/api/recurring/${encodeURIComponent(nf.key)}`, { status: 'bevestigd' })).json()).toEqual({ ok: true });
    expect((await h.get('/api/recurring?refresh=0')).json().monthlyCents).toBe(1299);
    // Paid on the 3rd: the forecast is what is paid, not extrapolated (12,99 / 14 × 30).
    const b = (await h.get('/api/budgets?month=2026-11')).json();
    expect(b.budgets[0]).toMatchObject({ name: 'Abonnementen', spentCents: 1299, forecastCents: 1299, expected: [] });
  });
});

describe('spaardoelen', () => {
  it('reserves part of a savings account and refuses more than is free', async () => {
    expect((await h.send('POST', '/api/goals', { name: 'Vakantie', accountId: '9', target: 2000, reserved: 2000 })).statusCode).toBe(200);
    expect((await h.send('POST', '/api/goals', { name: 'Buffer', accountId: '9', target: 10000, reserved: 10000, endDate: '2027-11-14' })).statusCode).toBe(200);
    const no = await h.send('POST', '/api/goals', { name: 'Auto', accountId: '9', target: 3000, reserved: 3000 });
    expect(no.statusCode).toBe(409);
    expect(no.json().error).toMatch(/1\.718,00/);
    const r = (await h.get('/api/goals')).json();
    expect(r.accounts.find((a: { id: string }) => a.id === '9')).toMatchObject({ balanceCents: 1_371_800, reservedCents: 1_200_000, freeCents: 171_800 });
    const auto = await h.send('POST', '/api/goals', { name: 'Auto', accountId: '9', target: 3000, reserved: 0, endDate: '2027-11-14' });
    const id = auto.json().id;
    const g = (await h.get('/api/goals')).json().goals.find((x: { id: number }) => x.id === id);
    expect(g).toMatchObject({ perMonthCents: 25_000, monthsLeft: 12, pct: 0 });
  });
});

describe('terug te vragen', () => {
  it('keeps the expense in the budget and nets the refund against it', async () => {
    const c = await h.send('POST', '/api/claims', { groupId: 7, journalId: 20, party: 'Werkgever', amount: 80 });
    expect(c.statusCode).toBe(200);
    let list = (await h.get('/api/claims')).json();
    expect(list.openCents).toBe(8000);
    expect(list.claims[0].candidates[0]).toMatchObject({ journalId: 21, cents: 8000 });
    expect((await h.send('POST', `/api/claims/${c.json().id}/payments`, { groupId: 8, journalId: 21 })).json()).toEqual({ ok: true });
    list = (await h.get('/api/claims')).json();
    expect(list.claims[0]).toMatchObject({ receivedCents: 8000, openCents: 0, closed: true });
    // The refund got the category of the expense: per saldo € 40 kleding.
    const dep = state.groups.find((g) => g.id === '8')!.transactions[0]!;
    expect(dep.category_name).toBe('Kleding');
    expect((await h.send('POST', '/api/claims', { groupId: 7, journalId: 20, party: 'Werkgever', amount: 50 })).statusCode).toBe(409);
  });
});

describe('kas en tegoeden', () => {
  it('turns an ATM withdrawal into a transfer to Kas and books the difference after counting', async () => {
    let v = (await h.get('/api/cash')).json();
    expect(v.account).toBeNull();
    expect(v.atm[0]).toMatchObject({ journalId: 22 });
    await h.send('POST', '/api/cash', { start: 0 });
    expect((await h.send('POST', '/api/cash/from-atm', { groupId: 9, journalId: 22 })).json()).toEqual({ ok: true });
    v = (await h.get('/api/cash')).json();
    expect(v.account.balanceCents).toBe(5000);
    expect((await h.send('POST', '/api/cash/expense', { amount: 12.5, description: 'Markt', category: 'Boodschappen', date: '2026-11-13' })).statusCode).toBe(200);
    expect((await h.get('/api/cash')).json().account.balanceCents).toBe(3750);
    expect((await h.send('POST', '/api/cash/count', { counted: 35 })).json()).toEqual({ differenceCents: -250 });
    expect((await h.get('/api/cash')).json().account.balanceCents).toBe(3500);
    expect((await h.get('/api/transactions/9/log')).json().log[0]).toMatchObject({ field: 'soort', old: 'uitgave' });
  });

  it('keeps a gift card with balance and expiry, never a pin, and does not overspend it', async () => {
    expect((await h.send('POST', '/api/credits', { issuer: 'Bol', balance: 50, last4: '1234567812345678' })).statusCode).toBe(400);
    const c = await h.send('POST', '/api/credits', { issuer: 'Bol', balance: 50, expires: '2026-12-13', last4: '5678' });
    const id = c.json().accountId;
    expect((await h.send('POST', `/api/credits/${id}/spend`, { amount: 20, description: 'Boek' })).statusCode).toBe(200);
    const list = (await h.get('/api/credits')).json().credits;
    expect(list[0]).toMatchObject({ issuer: 'Bol', balanceCents: 3000, last4: '5678', daysLeft: 29 });
    expect((await h.send('POST', `/api/credits/${id}/spend`, { amount: 40, description: 'Te veel' })).statusCode).toBe(409);
    // Not in box 3, and an alert 30 days before it expires.
    await h.send('POST', '/api/alerts/check');
    const alerts = (await h.get('/api/alerts')).json();
    expect(JSON.stringify(alerts)).toMatch(/Tegoed Bol verloopt over 29 dagen/);
  });
});

describe('splitsen en vermogen', () => {
  it('splits a transaction into parts that add up, with a log', async () => {
    const bad = await h.send('POST', '/api/transactions/10/split', { parts: [{ amount: 60, category: 'Boodschappen' }, { amount: 30, category: 'Kleding' }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/90,00.*100,00/);
    expect((await h.send('POST', '/api/transactions/10/split', { parts: [{ amount: 70, category: 'Boodschappen' }, { amount: 30, category: 'Kleding', description: 'Sokken' }] })).json()).toEqual({ journals: 2 });
    const g = state.groups.find((x) => x.id === '10')!;
    expect(g.transactions.map((t) => [t.amount, t.category_name])).toEqual([['70.00', 'Boodschappen'], ['30.00', 'Kleding']]);
    expect((await h.get('/api/transactions/10/log')).json().log[0]).toMatchObject({ field: 'gesplitst' });
  });

  it('adds up possessions and debts to the net worth, also over time', async () => {
    await h.send('POST', '/api/vermogen/extra', { naam: 'Woning', soort: 'woning', bedrag: 350000, datum: '2026-01-01' });
    await h.send('POST', '/api/vermogen/schulden', { naam: 'Hypotheek', soort: 'mortgage', saldo: 280000, rente: 3.5, datum: '2026-07-31' });
    state.accounts.find((a) => a.attributes.name === 'Hypotheek')!.attributes.current_balance = '-280000';
    const v = (await h.get('/api/vermogen?months=4')).json();
    expect(v.schulden.find((s: { naam: string }) => s.naam === 'Hypotheek')).toMatchObject({ soort: 'Hypotheek', cents: 28_000_000 });
    expect(v.nettoCents).toBe(v.bezittingenCents - v.schuldenCents);
    expect(v.reeks.length).toBeGreaterThanOrEqual(3);
    expect(v.reeks.at(-1).datum).toBe('2026-11-14');
  });

  it('remembers the level (overzicht or volledig beheer)', async () => {
    expect((await h.get('/api/settings/level')).json()).toEqual({ level: 'volledig' });
    await h.send('PUT', '/api/settings/level', { level: 'overzicht' });
    expect((await h.get('/api/settings/level')).json()).toEqual({ level: 'overzicht' });
  });
});
