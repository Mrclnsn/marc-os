import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;

beforeAll(async () => {
  state = emptyState();
  const acc = (id: string, name: string, bal: string, at: Record<string, string>, ob: string | null) => ({
    id,
    attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: `NL00TEST000000${id}`, active: true, current_balance: bal, current_balance_date: null, currency_code: 'EUR', opening_balance: ob, opening_balance_date: ob ? '2026-09-30T00:00:00+02:00' : null },
    balanceAt: at,
  });
  state.accounts = [acc('204', 'Rabo privé', '4400.00', { '2026-10-31': '4400.00', '2026-10-05': '4500.00' }, '1000.00'), acc('9', 'Knab privé', '2000.00', { '2026-10-31': '2000.00' }, null)];
  const g = (id: number, p: Parameters<typeof split>[0]) => ({ id: String(id), transactions: [split(p)] });
  state.groups = [
    g(1, { transaction_journal_id: '10', date: '2026-09-30T00:00:00+02:00', amount: '1000', type: 'opening balance', source_name: 'Initial balance for "Rabo privé"', source_id: '800', source_type: 'Initial balance account', destination_name: 'Rabo privé', destination_id: '204', destination_type: 'Asset account' }),
    g(2, { transaction_journal_id: '11', date: '2026-10-02T00:00:00+02:00', amount: '5500', type: 'deposit', source_name: 'Werkgever', destination_name: 'Rabo privé', destination_id: '204', category_name: 'Inkomen' }),
    g(3, { transaction_journal_id: '12', date: '2026-10-03T00:00:00+02:00', amount: '2000', type: 'transfer', source_name: 'Rabo privé', source_id: '204', destination_name: 'Knab privé', destination_id: '9' }),
    g(4, { transaction_journal_id: '13', date: '2026-10-05T00:00:00+02:00', amount: '100', destination_name: 'Albert Heijn', category_name: 'Boodschappen' }),
  ];
  h = await harness(state, new Date('2026-10-08T10:00:00Z'));
});
afterAll(() => h.close());

describe('accounts', () => {
  it('lists own accounts with balance, opening balance and last transaction', async () => {
    const r = (await h.get('/api/accounts')).json();
    expect(r.totalCents).toBe(640000);
    const rabo = r.accounts.find((a: { id: string }) => a.id === '204');
    expect(rabo).toMatchObject({ name: 'Rabo privé', kind: 'asset', balanceCents: 440000, openingCents: 100000, openingDate: '2026-09-30', lastTransaction: '2026-10-05' });
    const knab = r.accounts.find((a: { id: string }) => a.id === '9');
    expect(knab).toMatchObject({ openingCents: null, openingDate: null, lastTransaction: '2026-10-03' });
  });

  it('lists the transactions of one account with a running balance, including the opening balance', async () => {
    const r = (await h.get('/api/accounts/204/transactions?start=2026-09-01&end=2026-10-31')).json();
    expect(r.items.map((t: { journalId: number; delta: number; balanceAfter: number }) => [t.journalId, t.delta, t.balanceAfter])).toEqual([
      [13, -10000, 440000],
      [12, -200000, 450000],
      [11, 550000, 650000],
      [10, 100000, 100000],
    ]);
    expect(r.items.at(-1)).toMatchObject({ type: 'opening balance', counterparty: 'Beginsaldo' });
    expect(r).toMatchObject({ start: '2026-09-30', startCents: 0, endCents: 440000, inCents: 550000, outCents: -210000 });
  });

  it('sets the opening balance directly and refuses a date on or after the first transaction', async () => {
    const bad = await h.send('PUT', '/api/accounts/9/opening-balance', { date: '2026-10-03', amountCents: 5000 });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/2026-10-03/);
    const ok = await h.send('PUT', '/api/accounts/9/opening-balance', { date: '2026-09-30', amountCents: 12345 });
    expect(ok.json()).toMatchObject({ previousCents: null, openingCents: 12345, openingDate: '2026-09-30' });
    expect(state.puts.at(-1)).toEqual({ path: '/accounts/9', body: { name: 'Knab privé', opening_balance: '123.45', opening_balance_date: '2026-09-30' } });
  });

  it('derives the opening balance from the balance the bank shows on a day', async () => {
    // App says 4500.00 on 5 October, the bank says 4512.34: the opening balance moves by +12.34.
    const r = (await h.send('PUT', '/api/accounts/204/opening-balance', { date: '2026-09-30', bankCents: 451234, bankDate: '2026-10-05' })).json();
    expect(r).toMatchObject({ previousCents: 100000, openingCents: 101234, basis: { bankCents: 451234, appCents: 450000 } });
    const after = (await h.get('/api/accounts')).json().accounts.find((a: { id: string }) => a.id === '204');
    expect(after.balanceCents).toBe(441234);
  });
});
