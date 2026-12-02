import { describe, expect, it } from 'vitest';
import { presence } from '../accounts/periods';
import { IB_TAGS } from '../constants';
import { calculate } from '../ib/calculate';
import type { Collected } from '../ib/collect';
import { parseInputs } from '../ib/inputs';
import { paramsFor } from '../ib/params';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

const acc = (id: string, name: string, iban: string, active = true) => ({
  id,
  attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban, active, current_balance: '100.00', current_balance_date: null, currency_code: 'EUR', opening_balance: null, opening_balance_date: null },
});

describe('account opening and closing dates', () => {
  it('decides per year whether an account existed, and on 1 January', () => {
    expect(presence(undefined, 2025)).toBe('heel-jaar');
    expect(presence({ openedOn: '2026-07-03', closedOn: null }, 2025)).toBe('niet');
    expect(presence({ openedOn: '2026-07-03', closedOn: null }, 2026)).toBe('geopend');
    expect(presence({ openedOn: '2026-01-01', closedOn: null }, 2026)).toBe('heel-jaar');
    expect(presence({ openedOn: null, closedOn: '2025-06-30' }, 2025)).toBe('opgeheven');
    expect(presence({ openedOn: null, closedOn: '2024-12-31' }, 2025)).toBe('niet');
    expect(presence({ openedOn: '2025-03-01', closedOn: '2025-09-01' }, 2025)).toBe('kort');
  });

  it('leaves accounts out of the stukken and box 3 for years before they were opened', async () => {
    const state = emptyState();
    state.accounts = [acc('204', 'Rabo privé', 'NL01RABO0123456789'), acc('18', 'ABN privé', 'NL03ABNA0123456789'), acc('30', 'Oude spaar', 'NL04INGB0123456789', false)];
    const h = await harness(state, new Date('2026-10-20T10:00:00Z'));
    try {
      const keys = async (y: number) => (await h.get(`/api/ib/${y}/required`)).json().slots.map((s: { key: string }) => s.key).filter((k: string) => k.startsWith('bank:'));
      expect(await keys(2025)).toEqual(['bank:NL01RABO0123456789', 'bank:NL03ABNA0123456789']);

      expect((await h.send('PUT', '/api/accounts/18/period', { openedOn: '2026-07-03', iban: 'NL03 ABNA 0123 4567 89', name: 'ABN privé' })).statusCode).toBe(200);
      expect((await h.send('PUT', '/api/accounts/30/period', { closedOn: '2025-08-31', name: 'Oude spaar' })).statusCode).toBe(200);
      expect((await h.send('PUT', '/api/accounts/30/period', { openedOn: '2025-09-01', closedOn: '2025-08-31' })).statusCode).toBe(400);
      expect(await keys(2025)).toEqual(['bank:NL01RABO0123456789', 'bank:NL04INGB0123456789']);

      const y26 = (await h.get('/api/ib/2026/required')).json().slots.find((s: { key: string }) => s.key === 'bank:NL03ABNA0123456789');
      expect(y26).toMatchObject({ need: 'aanbevolen' });
      expect(y26.why).toContain('Geopend op 3-7-2026');

      const pre = (await h.get('/api/ib/2026/prefill')).json();
      expect(pre.banks.find((b: { id: string }) => b.id === '18')).toMatchObject({ nietInBox3: true, saldo: null });
      expect(pre.banks.some((b: { id: string }) => b.id === '30')).toBe(false);

      const periods = (await h.get('/api/accounts/periods')).json().periods;
      expect(periods.find((p: { accountId: string }) => p.accountId === '18')).toMatchObject({ iban: 'NL03ABNA0123456789', openedOn: '2026-07-03' });
      // Both dates empty removes the period.
      await h.send('PUT', '/api/accounts/18/period', { openedOn: null, closedOn: null });
      expect((await h.get('/api/accounts/periods')).json().periods.some((p: { accountId: string }) => p.accountId === '18')).toBe(false);
    } finally {
      await h.close();
    }
  });
});

describe('history gaps follow the opening date', () => {
  const data = (periods: Collected['periods']): Collected => ({
    year: 2025,
    ledgerStart: '2026-10-01',
    coverage: null,
    coverageComplete: false,
    tagged: Object.fromEntries(IB_TAGS.map((t) => [t, []])) as unknown as Collected['tagged'],
    balances: null,
    peildatum: '2025-01-01',
    manualAssets: [],
    openReviewInYear: { uncategorized: 0, ib_candidate: 0 },
    documents: { total: 0, perField: {}, namesPerField: {}, missingFromLastYear: [] },
    missingDocuments: [],
    history: {
      import: { year: 2025, imported_at: '', source: 'x', period_from: '2025-01-01', period_to: '2025-12-31', candidates: 0, accounts: [{ name: 'Knab privé', iban: 'NL02KNAB0123456789', from: '2025-10-04', to: '2025-12-31', count: 10 }] },
      open: 0,
      confirmed: 0,
      rejected: 0,
    } as Collected['history'],
    previousYearIncome: null,
    accountKinds: {},
    valuations: {},
    periods,
    zorg: { declaraties: [], bank: {}, factuurNodig: 0, zonderBewijs: 0 },
    via: [],
    accountGaps: null,
    anbi: { loaded: false, notFound: [] },
    previousGifts: [],
  });
  const gaps = (d: Collected) => calculate(paramsFor(2025), parseInputs({}), d).checklist.filter((c) => c.tekst.startsWith('Historie: Knab'));

  it('asks for the opening date when it is unknown, and is quiet when the account opened then', () => {
    expect(gaps(data([]))[0]).toMatchObject({ status: 'let-op' });
    expect(gaps(data([]))[0]!.tekst).toContain('openingsdatum');
    const opened = gaps(data([{ accountId: '9', iban: 'NL02KNAB0123456789', name: 'Knab privé', openedOn: '2025-10-01', closedOn: null }]));
    expect(opened[0]).toMatchObject({ status: 'ok' });
    const older = gaps(data([{ accountId: '9', iban: 'NL02KNAB0123456789', name: 'Knab privé', openedOn: '2019-01-01', closedOn: null }]));
    expect(older[0]).toMatchObject({ status: 'let-op' });
  });
});
