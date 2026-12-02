import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

describe('Moneybird: profit and loss and hours of a year', () => {
  const mb = Fastify({ logger: false });
  const seen: string[] = [];
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    mb.addHook('onRequest', async (req, reply) => {
      seen.push(req.url);
      if (req.headers.authorization !== 'Bearer mb-test-token') return reply.code(401).send({ error: 'unauthorized' });
    });
    mb.get('/administrations.json', async () => [{ id: '123', name: 'Marc Lonsain Consultancy' }]);
    mb.get('/123/ledger_accounts.json', async () => [
      { id: '1', name: 'Omzet advies' },
      { id: '2', name: 'Softwarekosten' },
    ]);
    mb.get('/123/reports/assets.json', async () => [
      { asset_id: '1', ledger_account_id: '7', name: 'MacBook Pro', purchase_date: '2025-03-01', purchase_value: '3200.0', investment: '3200.0', divestment: '0.0' },
      { asset_id: '2', ledger_account_id: '7', name: 'Monitor', purchase_date: '2025-04-01', purchase_value: '399.0', investment: '399.0', divestment: '0.0' },
      { asset_id: '3', ledger_account_id: '7', name: 'Oude laptop', purchase_date: '2022-01-01', purchase_value: '1500.0', investment: '0.0', divestment: '300.0' },
    ]);
    mb.get('/123/reports/balance_sheet.json', async (req) => {
      const end = (req.query as { period: string }).period === '202512..202512';
      return {
        debit: { total: end ? '20000.0' : '15000.0', current_assets: [{ ledger_account_id: '9', value: end ? '20000.0' : '15000.0', children: [] }], non_current_assets: [] },
        credit: { total: end ? '20000.0' : '15000.0', equity: [{ ledger_account_id: '8', value: end ? '20000.0' : '15000.0', children: [] }], current_liabilities: [] },
      };
    });
    mb.get('/123/reports/profit_loss.json', async (req) => {
      expect((req.query as { period: string }).period).toBe('202501..202512');
      return {
        revenue_by_ledger_account: { ledger_accounts: [{ ledger_account_id: '1', value: '60000.0' }] },
        expenses_by_ledger_account: { ledger_accounts: [{ ledger_account_id: '2', value: '4500.5' }] },
        total_revenue: '60000.0',
        total_expenses: '4500.5',
        net_profit: '55499.5',
      };
    });
    mb.get('/123/time_entries.json', async (req, reply) => {
      const page = Number((req.query as { page: string }).page);
      if (page === 1) {
        reply.header('link', '<https://x/123/time_entries.json?page=2>; rel="next"');
        return [{ started_at: '2025-03-03T08:00:00Z', ended_at: '2025-03-03T17:00:00Z', paused_duration: 3600 }];
      }
      return [{ started_at: '2025-03-04T09:00:00Z', ended_at: '2025-03-04T13:30:00Z', paused_duration: 0 }, { started_at: '2025-03-05T09:00:00Z', ended_at: null, paused_duration: 0 }];
    });
    const url = await mb.listen({ port: 0, host: '127.0.0.1' });
    h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'), { MONEYBIRD_API: url, MONEYBIRD_TOKEN_FILE: '/nonexistent/moneybird.token' });
  });
  afterAll(async () => {
    await h.close();
    await mb.close();
  });

  it('says it is not configured without a token', async () => {
    expect((await h.get('/api/ib/moneybird/status')).json()).toEqual({ configured: false });
    expect((await h.send('POST', '/api/ib/2025/moneybird/import')).statusCode).toBe(409);
  });

  it('fetches the year, stores the report and hours as documents, and replaces them on a new fetch', async () => {
    const tok = join(h.dir, 'moneybird.token');
    writeFileSync(tok, 'mb-test-token\n');
    h.ctx.config.MONEYBIRD_TOKEN_FILE = tok;
    expect((await h.get('/api/ib/moneybird/status')).json()).toEqual({ configured: true, administration: 'Marc Lonsain Consultancy' });

    const r = (await h.send('POST', '/api/ib/2025/moneybird/import')).json();
    expect(r.profitLoss).toMatchObject({ revenue: 6_000_000, expenses: 450_050, netProfit: 5_549_950 });
    expect(r.profitLoss.lines).toEqual([
      { group: 'Omzet', name: 'Omzet advies', cents: 6_000_000, ledgerId: '1' },
      { group: 'Kosten', name: 'Softwarekosten', cents: 450_050, ledgerId: '2' },
    ]);
    expect(r.balance?.begin.totalDebit).toBe(1_500_000);
    expect(r.balance?.end.sections).toEqual([
      { side: 'debit', name: 'Vlottende activa', cents: 2_000_000 },
      { side: 'debit', name: 'Vaste activa', cents: 0 },
      { side: 'credit', name: 'Eigen vermogen', cents: 2_000_000 },
      { side: 'credit', name: 'Kortlopende schulden', cents: 0 },
    ]);
    expect(r.hours).toEqual({ total: 12.5, entries: 2 }); // 9h − 1h pause + 4,5h; the running entry is skipped
    // Fixed assets: the KIA counts assets of € 450 or more; the disposal and the small one become signals.
    expect(r.voorstel.investeringen).toMatchObject({ cents: 320_000, teKlein: [{ name: 'Monitor', cents: 39_900 }] });
    expect(r.voorstel.signalen.join(' ')).toContain('Desinvestering (Oude laptop');
    // And the input is filled straight away.
    expect(r.message).toContain('Ingevuld uit Moneybird: nettowinst');
    const inp = (await h.get('/api/ib/2025/inputs')).json().inputs.onderneming;
    expect(inp).toMatchObject({ uren: 13, correcties: { commercieleWinst: 55_499.5, investeringen: 3_200 } });
    expect(seen.some((u) => u.includes('filter=period%3A20250101..20251231'))).toBe(true);

    await h.send('POST', '/api/ib/2025/moneybird/import');
    const docs = (await h.get('/api/ib/2025/documents')).json().documents;
    expect(docs.map((d: { slot: string; sender: string }) => [d.slot, d.sender])).toEqual([
      ['onderneming:jaarcijfers', 'Moneybird'],
      ['onderneming:uren', 'Moneybird'],
    ]);
    await h.send('PUT', '/api/ib/2025/situation', { key: 'onderneming', value: true });
    const req = (await h.get('/api/ib/2025/required')).json();
    expect(req.slots.filter((s: { key: string }) => s.key.startsWith('onderneming:')).map((s: { status: string }) => s.status)).toEqual(['aanwezig', 'aanwezig']);
  });
});
