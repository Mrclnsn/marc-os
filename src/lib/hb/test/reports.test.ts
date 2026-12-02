import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;

beforeAll(async () => {
  state = emptyState();
  const acc = (id: string, name: string, bal: string, at: Record<string, string>) => ({ id, attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: null, active: true, current_balance: bal, current_balance_date: null, currency_code: 'EUR' }, balanceAt: at });
  state.accounts = [acc('204', 'Rabo privé', '3500.00', { '2026-09-30': '1000.00' }), acc('9', 'Knab privé', '2000.00', { '2026-09-30': '0.00' })];
  const g = (id: number, p: Parameters<typeof split>[0]) => ({ id: String(id), transactions: [split(p)] });
  state.groups = [
    g(1, { transaction_journal_id: '11', date: '2026-10-02T00:00:00+02:00', amount: '5500', type: 'deposit', source_name: 'Marc Lonsain Consultancy', destination_name: 'Rabo privé', destination_id: '204', category_name: 'Inkomen' }),
    g(2, { transaction_journal_id: '12', date: '2026-10-03T00:00:00+02:00', amount: '2000', type: 'transfer', source_name: 'Rabo privé', source_id: '204', destination_name: 'Knab privé', destination_id: '9' }),
    g(3, { transaction_journal_id: '13', date: '2026-10-05T00:00:00+02:00', amount: '100', destination_name: 'Albert Heijn', category_name: 'Boodschappen' }),
    g(4, { transaction_journal_id: '14', date: '2026-10-06T00:00:00+02:00', amount: '10', type: 'deposit', source_name: 'Albert Heijn', destination_name: 'Rabo privé', destination_id: '204', category_name: 'Boodschappen' }),
    g(5, { transaction_journal_id: '15', date: '2026-10-07T00:00:00+02:00', amount: '30', destination_name: 'Onbekend', category_name: null }),
  ];
  h = await harness(state, new Date('2026-10-08T10:00:00Z'));
});
afterAll(() => h.close());

describe('overview report', () => {
  it('computes net worth, income, spending per category and balances through the month', async () => {
    const r = (await h.get('/api/reports/overview')).json();
    expect(r).toMatchObject({ month: '2026-10', day: 8, days: 31 });
    expect(r.netWorth).toMatchObject({ cents: 550000, accounts: 2 });
    expect(r.income).toEqual({ cents: 550000, topSource: { name: 'Marc Lonsain Consultancy', cents: 550000 } });
    expect(r.spent.cents).toBe(12000); // 100 + 30 − 10 refund
    expect(r.categories).toEqual([
      { category: 'Boodschappen', cents: 9000 },
      { category: null, cents: 3000 },
    ]);
    const rabo = r.balances.find((b: { name: string }) => b.name === 'Rabo privé');
    expect(rabo.points[0]).toEqual({ date: '2026-10-01', cents: 100000 });
    expect(rabo.points.find((p: { date: string }) => p.date === '2026-10-03').cents).toBe(100000 + 550000 - 200000);
    expect(rabo.points.at(-1)).toEqual({ date: '2026-10-08', cents: 100000 + 550000 - 200000 - 10000 + 1000 - 3000 });
    const knab = r.balances.find((b: { name: string }) => b.name === 'Knab privé');
    expect(knab.points.at(-1).cents).toBe(200000);
    expect(r.months).toEqual([{ month: '2026-10', incomeCents: 550000, spentCents: 12000 }]);
  });
});
