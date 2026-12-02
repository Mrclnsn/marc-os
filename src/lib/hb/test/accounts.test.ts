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

describe('account removal', () => {
  it('shows what goes along, asks for the exact name and removes the account with its bookings', async () => {
    state.accounts.push({
      id: '77',
      attributes: { name: 'Oude spaar', type: 'asset', account_role: 'savingAsset', liability_type: null, iban: null, active: true, current_balance: '50.00', current_balance_date: null, currency_code: 'EUR', opening_balance: null, opening_balance_date: null },
      balanceAt: {},
    } as MockState['accounts'][number]);
    state.groups.push({ id: '90', transactions: [split({ transaction_journal_id: '91', date: '2026-10-04T00:00:00+02:00', amount: '50', type: 'deposit', source_name: 'Rente', destination_name: 'Oude spaar', destination_id: '77' })] });
    await h.ctx.db.prepare("INSERT INTO account_kind (account_id, kind) VALUES ('77', 'spaar')").run();

    expect((await h.get('/api/accounts/77/remove')).json()).toEqual({ name: 'Oude spaar', transactions: 1, bankLinks: [] });
    expect((await h.send('DELETE', '/api/accounts/77', { name: 'oude' })).statusCode).toBe(400);
    expect(state.accounts.some((a) => a.id === '77')).toBe(true);
    const ok = await h.send('DELETE', '/api/accounts/77', { name: 'Oude spaar' });
    expect(ok.json()).toEqual({ ok: true, transactions: 1 });
    expect(state.accounts.some((a) => a.id === '77')).toBe(false);
    expect(state.groups.some((g) => g.id === '90')).toBe(false);
    expect((await h.get('/api/accounts/77/remove')).statusCode).toBe(404);
    expect(await h.ctx.db.prepare("SELECT 1 FROM account_kind WHERE account_id = '77'").get()).toBeUndefined();
  });
});

describe('account deactivation', () => {
  it('pauses the bank link of the account and resumes it when the account is active again', async () => {
    const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(h.dir, 'importer');
    mkdirSync(dir, { recursive: true });
    h.ctx.config.IMPORTER_CONFIG_DIR = dir;
    writeFileSync(join(dir, 'knab.json'), JSON.stringify({ flow: 'eb', accounts: { 'uid-k': 9 } }));
    await h.ctx.db.prepare("INSERT INTO bank_connection (bank, account_ids, method, config_file) VALUES ('Knab', '[\"9\"]', 'psd2', 'knab.json')").run();

    const off = (await h.send('PUT', '/api/accounts/9/active', { active: false })).json();
    expect(off).toMatchObject({ ok: true, active: false, paused: 1 });
    expect(state.puts.at(-1)).toEqual({ path: '/accounts/9', body: { name: 'Knab privé', active: false } });
    expect(existsSync(join(dir, 'knab.json'))).toBe(false);
    expect(existsSync(join(dir, 'knab.json.gepauzeerd'))).toBe(true);

    const on = (await h.send('PUT', '/api/accounts/9/active', { active: true })).json();
    expect(on).toMatchObject({ ok: true, active: true, resumed: 1 });
    expect(existsSync(join(dir, 'knab.json'))).toBe(true);
  });
});

describe('opening balance after transactions', () => {
  it('finds it and moves it before the first transaction, keeping the balance of today', async () => {
    // Linked with a recent "vanaf": opening balance 8.07 (the bank's balance) on 6 October, but the
    // daily import added 4 and 5 October as well.
    state.accounts.push({
      id: '88',
      attributes: { name: 'ING nieuw', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL08INGB0000000088', active: true, current_balance: '1008.07', current_balance_date: null, currency_code: 'EUR', opening_balance: '8.07', opening_balance_date: '2026-10-06T00:00:00+02:00' },
      balanceAt: {},
    } as MockState['accounts'][number]);
    state.groups.push(
      { id: '95', transactions: [split({ transaction_journal_id: '95', date: '2026-10-06T00:00:00+02:00', amount: '8.07', type: 'opening balance', source_name: 'Initial balance', source_id: '800', source_type: 'Initial balance account', destination_name: 'ING nieuw', destination_id: '88', destination_type: 'Asset account' })] },
      { id: '96', transactions: [split({ transaction_journal_id: '96', date: '2026-10-04T00:00:00+02:00', amount: '1500', type: 'deposit', source_name: 'Werkgever', destination_name: 'ING nieuw', destination_id: '88' })] },
      { id: '97', transactions: [split({ transaction_journal_id: '97', date: '2026-10-06T00:00:00+02:00', amount: '500', source_name: 'ING nieuw', source_id: '88', destination_name: 'Huur' })] },
      { id: '98', transactions: [split({ transaction_journal_id: '98', date: '2026-10-07T00:00:00+02:00', amount: '20', source_name: 'ING nieuw', source_id: '88', destination_name: 'Bakker' })] },
    );
    const { invalidateLedger } = await import('../ledger/cache');
    invalidateLedger();

    const listed = (await h.get('/api/accounts')).json().accounts.find((a: { id: string }) => a.id === '88');
    expect(listed).toMatchObject({ openingDate: '2026-10-06', firstTransaction: '2026-10-04' });

    const r = await h.send('POST', '/api/accounts/88/opening-balance/repair');
    expect(r.json()).toMatchObject({ previousCents: 807, previousDate: '2026-10-06', openingDate: '2026-10-03', count: 2 });
    // 8.07 at the end of 6 October already holds +1500 and −500: the opening balance on 3 October is 8.07 − 1000.
    expect(r.json().openingCents).toBe(807 - 100000);
    expect(state.puts.at(-1)).toEqual({ path: '/accounts/88', body: { name: 'ING nieuw', opening_balance: '-991.93', opening_balance_date: '2026-10-03' } });

    // Already in place: nothing to move.
    expect((await h.send('POST', '/api/accounts/9/opening-balance/repair')).statusCode).toBe(400);
  });

  it('computes the fix from the ledger alone', async () => {
    const { openingFix } = await import('../accounts/service');
    const tx = (date: string, cents: number, extra: Record<string, unknown> = {}) => ({ date, cents, type: cents < 0 ? 'withdrawal' : 'deposit', accountId: '1', toAccountId: null, ...extra }) as never;
    expect(openingFix([tx('2026-11-02', -1000), tx('2026-12-01', 500), tx('2026-12-02', -200)], { id: '1', openingCents: -229779, openingDate: '2026-12-01' })).toEqual({ date: '2026-11-01', cents: -229779 + 500, movedCents: -500, count: 2 });
    // A transfer into the account counts as money in.
    expect(openingFix([tx('2026-11-14', 25000, { type: 'transfer', accountId: '2', toAccountId: '1' })], { id: '1', openingCents: 807, openingDate: '2026-12-01' })).toMatchObject({ cents: 807 - 25000 });
    expect(openingFix([tx('2026-12-02', -200)], { id: '1', openingCents: 0, openingDate: '2026-12-01' })).toBeNull();
    expect(openingFix([tx('2026-12-02', -200)], { id: '1', openingCents: null, openingDate: null })).toBeNull();
  });
});
