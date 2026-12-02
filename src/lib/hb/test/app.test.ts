import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import type { AppContext } from '../context';
import { openTestDb } from '../db/pglite';
import { FireflyClient } from '../firefly/client';
import { collect } from '../ib/collect';
import { ensureWebhook } from '../webhooks/register';
import { signBody } from '../webhooks/signature';
import { emptyState, type MockState, split, startMockFirefly } from './mock-firefly';

const ORIGIN = 'https://app.localhost:8443';
let state: MockState;
let mock: { app: FastifyInstance; url: string };
let app: FastifyInstance;
let ctx: AppContext;
let dir: string;
const cookie = '';
const NOW = new Date('2026-11-15T10:00:00Z');

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hb-test-'));
  state = emptyState();
  state.accounts = [
    { id: '204', attributes: { name: 'Rabo privé', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL01RABO', active: true, current_balance: '1000.00', current_balance_date: null, currency_code: 'EUR' } },
    { id: '9', attributes: { name: 'Knab privé', type: 'asset', account_role: 'savingAsset', liability_type: null, iban: 'NL02KNAB', active: true, current_balance: '30000.00', current_balance_date: null, currency_code: 'EUR' } },
  ];
  state.groups = [
    { id: '501', transactions: [split({ transaction_journal_id: '601', date: '2026-10-19T00:00:00+02:00', amount: '25.00', description: 'Gift KWF', destination_name: 'KWF Kankerbestrijding' })] },
    { id: '502', transactions: [split({ transaction_journal_id: '602', date: '2026-10-21T00:00:00+02:00', amount: '80.00', description: 'Apotheek', destination_name: 'Apotheek De Vaart', tags: ['ib-zorgkosten'], category_name: 'Zorg' })] },
    { id: '503', transactions: [split({ transaction_journal_id: '603', date: '2026-10-22T00:00:00+02:00', amount: '10.00', description: 'Retour apotheek', type: 'deposit', source_name: 'Apotheek De Vaart', destination_name: 'Rabo privé', tags: ['ib-zorgkosten'], category_name: 'Zorg' })] },
  ];
  mock = await startMockFirefly(state);

  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DATA_DIR: dir,
    FIREFLY_URL: mock.url,
    FIREFLY_III_ACCESS_TOKEN: state.token,
    LEDGER_START: '2026-10-01',
  } as NodeJS.ProcessEnv);
  const db = await openTestDb();
  ctx = { config, db, ff: new FireflyClient({ baseUrl: mock.url, token: state.token }), now: () => NOW };
  app = await buildApp(ctx, { logger: false });
});

afterAll(async () => {
  await app.close();
  await mock.app.close();
  await (ctx.db as unknown as { close(): Promise<void> }).close();
  rmSync(dir, { recursive: true, force: true });
});



describe('webhook → review queue', () => {
  it('registers the webhook with the plural 6.7 fields and stores the secret', async () => {
    const r = await ensureWebhook(ctx.ff, ctx.db, 'http://backend:3000/webhooks/firefly');
    expect(r.created).toBe(true);
    expect(state.webhooks[0]!.body).toMatchObject({ triggers: ['STORE_TRANSACTION', 'UPDATE_TRANSACTION', 'DESTROY_TRANSACTION'], responses: ['TRANSACTIONS'], deliveries: ['JSON'] });
    const again = await ensureWebhook(ctx.ff, ctx.db, 'http://backend:3000/webhooks/firefly');
    expect(again).toEqual({ id: r.id, created: false });
  });

  const send = (body: string, sig?: string) =>
    app.inject({ method: 'POST', url: '/webhooks/firefly', headers: { 'content-type': 'application/json', ...(sig ? { signature: sig } : {}) }, payload: body });

  it('rejects unsigned and badly signed messages', async () => {
    const body = JSON.stringify({ uuid: 'x', trigger: 'STORE_TRANSACTION' });
    expect((await send(body)).statusCode).toBe(401);
    expect((await send(body, `t=${Math.floor(Date.now() / 1000)},v1=00`)).statusCode).toBe(401);
  });

  it('queues an uncategorised gift as two review items', async () => {
    const msg = {
      uuid: 'u-1',
      user_id: 1,
      trigger: 'STORE_TRANSACTION',
      response: 'TRANSACTIONS',
      url: 'http://backend:3000/webhooks/firefly',
      version: 'v1',
      content: { id: 501, transactions: state.groups[0]!.transactions },
    };
    const body = JSON.stringify(msg);
    const t = Math.floor(Date.now() / 1000);
    const secret = state.webhooks[0]!.secret;
    const r = await send(body, `t=${t},v1=${signBody(secret, t, body)}`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ result: 'processed' });
    // replay of the same uuid is ignored
    const again = await send(body, `t=${t},v1=${signBody(secret, t, body)}`);
    expect(again.json()).toEqual({ result: 'duplicate' });

    const q = await app.inject({ method: 'GET', url: '/api/review', headers: { cookie } });
    expect(q.statusCode).toBe(200);
    const { items, counts } = q.json();
    expect(counts).toEqual({ uncategorized: 1, ib_candidate: 1 });
    const ib = items.find((i: { reason: string }) => i.reason === 'ib_candidate');
    expect(ib.suggested_tag).toBe('ib-gift');
    expect(ib.transaction.counterparty).toBe('KWF Kankerbestrijding');
  });

  it('resolves with "altijd zo": updates Firefly and creates a rule', async () => {
    const q = (await app.inject({ method: 'GET', url: '/api/review', headers: { cookie } })).json();
    const item = q.items[0];
    const r = await app.inject({
      method: 'POST',
      url: `/api/review/${item.id}/resolve`,
      headers: { cookie, origin: ORIGIN },
      payload: { category: 'Giften', addTags: ['ib-gift'], always: true },
    });
    expect(r.statusCode).toBe(200);
    expect(state.puts.at(-1)!.body).toMatchObject({ apply_rules: false, transactions: [{ transaction_journal_id: '601', category_name: 'Giften', tags: ['ib-gift'] }] });
    expect(state.ruleGroups.map((g) => g.title)).toEqual(['Huishoudboekje-app']);
    expect(state.rules[0]!.body).toMatchObject({
      trigger: 'store-journal',
      triggers: [
        { type: 'transaction_type', value: 'withdrawal' },
        { type: 'destination_account_is', value: 'KWF Kankerbestrijding' },
      ],
      actions: [
        { type: 'set_category', value: 'Giften' },
        { type: 'add_tag', value: 'ib-gift' },
      ],
    });
    const after = (await app.inject({ method: 'GET', url: '/api/review', headers: { cookie } })).json();
    expect(after.items).toHaveLength(0);
  });

  it('refuses unknown categories and tags', async () => {
    await ctx.db.prepare(`INSERT INTO review_item (group_id, journal_id, reason) VALUES (502, 602, 'uncategorized')`).run();
    const id = (await ctx.db.prepare(`SELECT id FROM review_item WHERE journal_id = 602`).get() as { id: number }).id;
    const r1 = await app.inject({ method: 'POST', url: `/api/review/${id}/resolve`, headers: { cookie, origin: ORIGIN }, payload: { category: 'Bestaat niet' } });
    expect(r1.statusCode).toBe(400);
    const r2 = await app.inject({ method: 'POST', url: `/api/review/${id}/resolve`, headers: { cookie, origin: ORIGIN }, payload: { addTags: ['ib-iets'] } });
    expect(r2.statusCode).toBe(400);
    const r3 = await app.inject({ method: 'POST', url: `/api/review/${id}/dismiss`, headers: { cookie, origin: ORIGIN } });
    expect(r3.statusCode).toBe(200);
  });
});

describe('IB module', () => {
  it('stores input, calculates 2026 with partial Firefly coverage and exports Excel + Word', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/ib/2026/inputs',
      headers: { cookie, origin: ORIGIN },
      payload: { drempelinkomen: 50_000, zorgkosten: { extra: [{ omschrijving: 'Tandarts jan–sep', bedrag: 900 }] } },
    });
    expect(put.statusCode).toBe(200);
    const bad = await app.inject({ method: 'PUT', url: '/api/ib/2026/inputs', headers: { cookie, origin: ORIGIN }, payload: { drempelinkomen: 'veel' } });
    expect(bad.statusCode).toBe(400);

    await app.inject({ method: 'POST', url: '/api/ib/2026/assets', headers: { cookie, origin: ORIGIN }, payload: { kind: 'bank', description: 'Knab spaar 1-1-2026 (jaaropgave)', amount: 80_000 } });

    // A zorg payment counts only with an invoice, a declaratie line, or Marc's own "telt mee".
    const before = (await app.inject({ method: 'POST', url: '/api/ib/2026/calculate', headers: { cookie, origin: ORIGIN } })).json();
    expect(before.zorgkosten.firefly).toBe(0);
    expect(before.checklist.some((c: { tekst: string }) => c.tekst.includes('1 betaling zonder factuur'))).toBe(true);
    await app.inject({ method: 'PUT', url: '/api/ib/2026/review', headers: { cookie, origin: ORIGIN }, payload: { key: 'j602', counts: true, note: 'bonnetje in de map' } });

    const calc = await app.inject({ method: 'POST', url: '/api/ib/2026/calculate', headers: { cookie, origin: ORIGIN } });
    expect(calc.statusCode).toBe(200);
    const rep = calc.json();
    expect(rep.coverage).toEqual({ from: '2026-10-01', to: '2026-11-15' });
    expect(rep.zorgkosten.firefly).toBe(7_000); // 80 − 10 refund
    expect(rep.giften.eenmaligFirefly).toBe(2_500);
    expect(rep.box3.bronFirefly).toBe(false); // 1-1-2026 is before the ledger start
    expect(rep.box3.bank).toBe(8_000_000);
    expect(rep.checklist.some((c: { tekst: string }) => c.tekst.includes('alleen van 1-10-2026'))).toBe(true);

    const made = await app.inject({ method: 'POST', url: '/api/ib/2026/reports', headers: { cookie, origin: ORIGIN } });
    expect(made.statusCode).toBe(200);
    const { id, kenmerk } = made.json();
    expect(kenmerk).toBe('MLC-ML-IB-2026-001');
    for (const fmt of ['xlsx', 'docx']) {
      const f = await app.inject({ method: 'GET', url: `/api/ib/reports/${id}/${fmt}`, headers: { cookie } });
      expect(f.statusCode).toBe(200);
      expect(String(f.headers['content-disposition'])).toContain(`IB_Lonsain_2026.${fmt}`);
      expect(f.rawPayload.subarray(0, 2).toString()).toBe('PK'); // zip container
    }
  });

  it('uses Firefly balances once the reference date is inside the ledger', async () => {
    state.accounts[1]!.balanceAt = { '2026-12-31': '12345.67' };
    const d = await collect(ctx, 2027, new Date('2027-03-01T00:00:00Z'));
    expect(d.balances?.find((b) => b.id === '9')?.cents).toBe(1_234_567);
    expect(d.coverageComplete).toBe(false); // year not over yet
    // 2027 has no parameters yet: the API says so instead of guessing
    const r = await app.inject({ method: 'POST', url: '/api/ib/2027/calculate', headers: { cookie, origin: ORIGIN } });
    expect(r.statusCode).toBe(400);
  });
});

describe('IB preview', () => {
  it('calculates unsaved input and assets without storing them', async () => {
    const before = await app.inject({ method: 'GET', url: '/api/ib/2025/assets', headers: { cookie } });
    const body = {
      inputs: { eigenWoning: { heeftEigenWoning: true, wozWaarde: 440_000, renteJaaropgave: 9850 }, vergelijking: { eigenWoningKosten: 9912 } },
      assets: [{ kind: 'bank', description: 'Rabo', amount: 4120 }],
    };
    const r = await app.inject({ method: 'POST', url: '/api/ib/2025/calculate', headers: { cookie, origin: ORIGIN }, payload: body });
    expect(r.statusCode).toBe(200);
    const rep = r.json();
    expect(rep.box3.bank).toBe(412_000);
    expect(rep.proef.find((l: { key: string }) => l.key === 'eigenWoningKosten')).toMatchObject({ berekendEuro: 9850, ingediendEuro: 9912, ok: false });
    expect(rep.sections.length).toBeGreaterThan(3);
    const after = await app.inject({ method: 'GET', url: '/api/ib/2025/assets', headers: { cookie } });
    expect(after.json()).toEqual(before.json());

    const bad = await app.inject({ method: 'POST', url: '/api/ib/2025/calculate', headers: { cookie, origin: ORIGIN }, payload: { assets: [{ kind: 'x' }] } });
    expect(bad.statusCode).toBe(400);
  });
});

