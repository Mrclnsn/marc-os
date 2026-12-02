import { createVerify, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAlerts } from '../alerts/service';
import { backfillDone } from '../bank/backfill';
import { makeJwt } from '../bank/enablebanking';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;
let eb: FastifyInstance;
let importer: FastifyInstance;
const ebCalls: { path: string; body: unknown; auth: string }[] = [];
const uploads: string[] = [];
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const cfg = (bank: string, uid: string, fireflyId: number, session: string) => ({
  version: 3,
  flow: 'eb',
  content_type: 'csv',
  default_account: fireflyId,
  accounts: { [uid]: fireflyId },
  enable_banking_bank: bank,
  enable_banking_country: 'NL',
  enable_banking_auth_id: 'old-auth',
  enable_banking_sessions: [session],
  date_range: 'partial',
  date_range_number: 30,
  date_range_unit: 'd',
});

beforeAll(async () => {
  eb = Fastify({ logger: false });
  eb.addHook('onRequest', async (req) => {
    ebCalls.push({ path: req.url, body: null, auth: String(req.headers.authorization) });
  });
  eb.get('/sessions/:id', async (req) => ({ status: 'AUTHORIZED', access: { valid_until: (req.params as { id: string }).id === 'sess-rabo' ? '2026-10-25T00:00:00Z' : '2027-04-17T00:00:00Z' } }));
  eb.get('/accounts/:uid/transactions', async (req) => {
    const uid = (req.params as { uid: string }).uid;
    const t = (date: string, ind: 'CRDT' | 'DBIT', amount: string, name: string) => ({ transaction_amount: { amount, currency: 'EUR' }, credit_debit_indicator: ind, status: 'BOOK', booking_date: date, ...(ind === 'DBIT' ? { creditor: { name } } : { debtor: { name } }), remittance_information: [name] });
    if (uid === 'uid-priv') return { transactions: [t('2025-03-01', 'DBIT', '20.00', 'KWF'), t('2026-10-10', 'DBIT', '5.00', 'Bakker')], continuation_key: null };
    return { transactions: [t('2025-06-01', 'CRDT', '1000.00', 'Klant BV')] };
  });
  eb.get('/accounts/:uid/balances', async (req) => ({ balances: [{ balance_type: 'ITBD', balance_amount: { amount: (req.params as { uid: string }).uid === 'uid-priv' ? '100.00' : '1000.00' } }] }));
  eb.get('/aspsps', async () => ({ aspsps: [{ name: 'Knab', country: 'NL', maximum_consent_validity: 90 * 86400 }] }));
  eb.post('/auth', async (req) => {
    ebCalls.at(-1)!.body = req.body;
    return { url: 'https://bank.example/login?x=1' };
  });
  eb.post('/sessions', async (req) => {
    ebCalls.at(-1)!.body = req.body;
    return {
      session_id: 'sess-knab-new',
      status: 'AUTHORIZED',
      access: { valid_until: '2027-01-17T00:00:00Z' },
      accounts: [
        { uid: 'uid-priv', account_id: { iban: 'NL03 KNAB 0000 0000 03' } },
        { uid: 'uid-biz', account_id: { iban: 'NL99KNAB0000000099' } },
      ],
    };
  });
  const ebUrl = await eb.listen({ port: 0, host: '127.0.0.1' });

  importer = Fastify({ logger: false });
  importer.addContentTypeParser(/^multipart\/form-data/, { parseAs: 'buffer', bodyLimit: 20 * 1024 * 1024 }, (_r, b, d) => d(null, b));
  importer.post('/autoupload', async (req, reply) => {
    const body = (req.body as Buffer).toString('utf8');
    uploads.push(body);
    if (!body.includes('name="secret"\r\n\r\nupload-secret-123')) return reply.code(403).send('bad secret');
    return reply.type('text/plain').send('Start\nImported 4 transactions.\nDone!');
  });
  const impUrl = await importer.listen({ port: 0, host: '127.0.0.1' });

  state = emptyState();
  const acc = (id: string, name: string, iban: string) => ({ id, attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban, active: true, current_balance: '0', current_balance_date: null, currency_code: 'EUR' } });
  state.accounts = [acc('204', 'Rabo privé', 'NL01RABO0000000001'), acc('9', 'Knab privé', 'NL03KNAB0000000003'), acc('30', 'NN betaal', 'NL04NNBA0000000004')];
  state.groups = [{ id: '1', transactions: [split({ transaction_journal_id: '11', date: '2026-10-05T00:00:00+02:00', amount: '700', destination_name: 'Albert Heijn', category_name: 'Boodschappen' })] }];
  state.budgets = [{ id: '7', attributes: { name: 'Boodschappen', active: true, auto_budget_type: 'reset', auto_budget_amount: '800.00', auto_budget_period: 'monthly' }, limits: [] }];

  h = await harness(state, new Date('2026-10-19T10:00:00Z'), {
    ENABLE_BANKING_APP_ID: 'app-123',
    ENABLE_BANKING_API: ebUrl,
    IMPORTER_URL: impUrl,
    AUTO_IMPORT_SECRET: 'upload-secret-123',
    ENABLE_BANKING_REDIRECT_URL: 'https://importer.localhost:8443/eb-callback',
  });
  const imp = join(h.dir, 'importer');
  mkdirSync(join(imp, 'manual'), { recursive: true });
  h.ctx.config.IMPORTER_CONFIG_DIR = imp;
  h.ctx.config.ENABLE_BANKING_KEY_FILE = join(h.dir, 'eb.pem');
  h.ctx.config.OPS_STATUS_PATH = join(h.dir, 'status.json');
  writeFileSync(h.ctx.config.ENABLE_BANKING_KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(join(imp, 'rabobank.json'), JSON.stringify(cfg('Rabobank', 'uid-rabo', 204, 'sess-rabo')));
  writeFileSync(join(imp, 'knab.json'), JSON.stringify(cfg('Knab', 'uid-knab-old', 9, 'sess-knab')));
  writeFileSync(join(imp, 'manual', 'nn-camt.json'), JSON.stringify({ version: 3, flow: 'file', content_type: 'camt', default_account: 30 }));
});

afterAll(async () => {
  await h.close();
  await eb.close();
  await importer.close();
});

describe('Enable Banking JWT', () => {
  it('is RS256 with the app id as key id', () => {
    const jwt = makeJwt('app-123', privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, Date.UTC(2026, 9, 19));
    const [hdr, payload, sig] = jwt.split('.');
    expect(JSON.parse(Buffer.from(hdr!, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'app-123' });
    expect(JSON.parse(Buffer.from(payload!, 'base64url').toString())).toMatchObject({ iss: 'enablebanking.com', aud: 'api.enablebanking.com' });
    expect(createVerify('RSA-SHA256').update(`${hdr}.${payload}`).verify(publicKey, Buffer.from(sig!, 'base64url'))).toBe(true);
  });
});

describe('bank links', () => {
  it('lists the links from the importer configurations with consent dates from Enable Banking', async () => {
    const r = (await h.get('/api/banks')).json();
    expect(r.enableBanking).toBe(true);
    expect(r.uploadEnabled).toBe(true);
    const rabo = r.connections.find((c: { bank: string }) => c.bank === 'Rabobank');
    expect(rabo).toMatchObject({ method: 'psd2', validUntil: '2026-10-25', daysLeft: 6, accounts: [{ id: '204', name: 'Rabo privé' }] });
    const nn = r.connections.find((c: { method: string }) => c.method === 'handmatig');
    expect(nn).toMatchObject({ bank: 'NN', configFile: 'manual/nn-camt.json', accounts: [{ id: '30', name: 'NN betaal' }], lastUpload: null });
    expect(ebCalls.some((c) => c.path === '/sessions/sess-rabo' && c.auth.startsWith('Bearer ey'))).toBe(true);
  });

  it('renews a link: bank login, callback with state, new session in the importer configuration', async () => {
    const knab = (await h.get('/api/banks')).json().connections.find((c: { bank: string }) => c.bank === 'Knab');
    const start = await h.send('POST', '/api/banks/connect', { connectionId: knab.id });
    expect(start.json()).toEqual({ url: 'https://bank.example/login?x=1' });
    const auth = ebCalls.find((c) => c.path === '/auth')!.body as { aspsp: unknown; state: string; redirect_url: string; access: { valid_until: string } };
    expect(auth.aspsp).toEqual({ name: 'Knab', country: 'NL' });
    expect(auth.redirect_url).toBe('https://importer.localhost:8443/eb-callback');
    expect(auth.state).toMatch(/^hb[a-f0-9]{64}$/); // Caddy sends returns with this prefix to the backend
    expect(auth.access.valid_until.slice(0, 10)).toBe('2027-01-17'); // the bank allows 90 days

    // The callback works without a session cookie (SameSite=Strict), only with the state.
    const bad = await h.app.inject({ method: 'GET', url: `/api/banks/callback?code=c1&state=${'0'.repeat(64)}` });
    expect(bad.statusCode).toBe(303);
    expect(bad.headers.location).toMatch(/koppeling=fout/);
    const ok = await h.app.inject({ method: 'GET', url: `/api/banks/callback?code=c1&state=${auth.state}` });
    expect(ok.statusCode).toBe(303);
    // A new account in the link (here a business account): Marc chooses; not choosing it is remembered.
    const kies = new URL(ok.headers.location as string);
    expect(kies.searchParams.get('koppeling')).toBe('kies');
    const token = kies.searchParams.get('token')!;
    expect((await h.get(`/api/banks/pending/${token}`)).json()).toMatchObject({ bank: 'Knab', unknown: [{ uid: 'uid-biz', iban: 'NL99KNAB0000000099' }], known: 1 });
    expect((await h.send('POST', `/api/banks/pending/${token}`, { add: [] })).json()).toMatchObject({ ok: true, accounts: 1, created: 0, skipped: 1 });
    expect((await h.send('POST', `/api/banks/pending/${token}`, { add: [] })).statusCode).toBe(404);
    // Single use.
    const again = await h.app.inject({ method: 'GET', url: `/api/banks/callback?code=c1&state=${auth.state}` });
    expect(again.headers.location).toMatch(/koppeling=fout/);

    const written = JSON.parse(readFileSync(join(h.ctx.config.IMPORTER_CONFIG_DIR, 'knab.json'), 'utf8'));
    expect(written).toMatchObject({ enable_banking_sessions: ['sess-knab-new'], accounts: { 'uid-priv': 9 }, default_account: 9, date_range: 'partial', date_range_number: 30 });
    expect(written.accounts['uid-biz']).toBeUndefined(); // business account not in Firefly: left out
    expect(written.enable_banking_auth_id).toBeUndefined();
    expect(JSON.parse(readFileSync(join(h.ctx.config.IMPORTER_CONFIG_DIR, 'knab.json.bak'), 'utf8')).enable_banking_sessions).toEqual(['sess-knab']);
    const after = (await h.get('/api/banks')).json().connections.find((c: { bank: string }) => c.bank === 'Knab');
    expect(after).toMatchObject({ validUntil: '2027-01-17', sessionAccountsExtra: true });
  });

  it('links a new bank in one go: choose accounts, history from "vanaf", opening balance from the bank', async () => {
    const start = await h.send('POST', '/api/banks/connect', { aspsp: { name: 'Knab', country: 'NL' }, vanaf: '2025-01-01' });
    expect(start.statusCode).toBe(200);
    const auth = ebCalls.filter((c) => c.path === '/auth').at(-1)!.body as { state: string };
    // The business account was skipped before: no question now.
    const ok = await h.app.inject({ method: 'GET', url: `/api/banks/callback?code=c2&state=${auth.state}` });
    expect(ok.headers.location).toContain('koppeling=ok');
    expect(ok.headers.location).toContain('inladen=1');
    await backfillDone('knab.json');
    const st = (await h.get('/api/banks')).json().backfills[0];
    expect(st).toMatchObject({ file: 'knab.json', status: 'klaar', vanaf: '2025-01-01', accounts: [{ name: 'Knab privé', added: 1, created: false }] });
    expect(st.accounts[0].warning).toContain('Volgens de bank');
    // Only up to 31 days ago; the daily import does the rest.
    const fetched = state.groups.filter((g) => g.transactions[0]!.notes?.includes('koppelen van Knab'));
    expect(fetched.map((g) => g.transactions[0]!.date.slice(0, 10))).toEqual(['2025-03-01']);
    expect(state.puts.at(-1)).toMatchObject({ path: '/accounts/9', body: { opening_balance: '20.00', opening_balance_date: '2024-12-31' } });
    expect(existsSync(join(h.dir, 'requests', 'import'))).toBe(true);

    // Choosing the business account after all: forget the skip, link again, add it.
    await h.ctx.db.prepare(`DELETE FROM setting WHERE key = 'eb_skip_ibans'`).run();
    await h.send('POST', '/api/banks/connect', { aspsp: { name: 'Knab', country: 'NL' }, vanaf: '2025-01-01' });
    const auth2 = ebCalls.filter((c) => c.path === '/auth').at(-1)!.body as { state: string };
    const kies = new URL((await h.app.inject({ method: 'GET', url: `/api/banks/callback?code=c3&state=${auth2.state}` })).headers.location as string);
    const r = (await h.send('POST', `/api/banks/pending/${kies.searchParams.get('token')}`, { add: ['uid-biz'] })).json();
    expect(r).toMatchObject({ ok: true, created: 1 });
    await backfillDone('knab.json');
    const biz = state.accounts.find((a) => a.attributes.iban === 'NL99KNAB0000000099')!;
    expect(biz.attributes.name).toBe('Knab NL99KNAB0000000099');
    expect(state.puts.filter((p) => p.path === `/accounts/${biz.id}`).at(0)).toMatchObject({ body: { opening_balance: '0.00', opening_balance_date: '2024-12-31' } });
  });

  it('uploads a manual bank export to the importer with the saved configuration', async () => {
    const nn = (await h.get('/api/banks')).json().connections.find((c: { method: string }) => c.method === 'handmatig');
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/banks/${nn.id}/upload?filename=nn-oktober.xml`,
      headers: { ...h.headers, 'content-type': 'application/octet-stream' },
      payload: Buffer.from('<Document>camt</Document>'),
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().log).toContain('Imported 4 transactions.');
    expect(uploads[0]).toContain('<Document>camt</Document>');
    expect(uploads[0]).toContain('"content_type":"camt"');
    const bad = await h.app.inject({ method: 'POST', url: `/api/banks/${nn.id}/upload?filename=x.exe`, headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from('x') });
    expect(bad.statusCode).toBe(400);
    const listed = (await h.get('/api/banks')).json().connections.find((c: { method: string }) => c.method === 'handmatig');
    expect(listed.lastUpload).toBe('2026-10-19T10:00:00.000Z');
  });

  it('asks the ops scheduler to import now', async () => {
    const r = await h.send('POST', '/api/banks/import');
    expect(r.json().requested).toBe('2026-10-19T10:00:00.000Z');
    expect(readFileSync(join(h.dir, 'requests', 'import'), 'utf8').trim()).toBe('2026-10-19T10:00:00.000Z');
  });
});

describe('bank link removal', () => {
  it('removes a link: the configuration is set aside and the link leaves the list', async () => {
    const imp = h.ctx.config.IMPORTER_CONFIG_DIR;
    writeFileSync(join(imp, 'triodos.json'), JSON.stringify({ version: 3, flow: 'eb', enable_banking_bank: 'Triodos', accounts: { 'uid-t': 204 } }));
    const t = (await h.get('/api/banks')).json().connections.find((c: { bank: string }) => c.bank === 'Triodos');
    expect(t).toBeTruthy();
    expect((await h.send('DELETE', `/api/banks/${t.id}`)).statusCode).toBe(200);
    expect(existsSync(join(imp, 'triodos.json'))).toBe(false);
    expect(existsSync(join(imp, 'triodos.json.verwijderd-2026-10-19'))).toBe(true);
    expect((await h.get('/api/banks')).json().connections.some((c: { bank: string }) => c.bank === 'Triodos')).toBe(false);
    expect((await h.send('DELETE', `/api/banks/${t.id}`)).statusCode).toBe(404);
  });
});

describe('alerts', () => {
  it('raises alerts once per situation and resolves them when the situation is over', async () => {
    writeFileSync(h.ctx.config.OPS_STATUS_PATH, JSON.stringify({ updated: 'x', import: { last_success: '2026-10-18', last_error: '2026-10-19 06:05:00 exit 1: importer errors:', last_message: null } }));
    await h.ctx.db.prepare(`INSERT INTO review_item (group_id, journal_id, reason, created_at) VALUES (1, 11, 'uncategorized', '2026-09-30 10:00:00')`).run();
    // Refresh consent dates now (the fake says Rabo ends 25 Oct).
    await h.send('POST', '/api/banks/refresh');
    const first = await runAlerts(h.ctx);
    const list = (await h.get('/api/alerts')).json();
    const titles = list.items.map((a: { title: string }) => a.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Import mislukt',
        'Koppeling Rabobank verloopt over 6 dagen',
        'Budget Boodschappen op 80%',
        'Beoordeelwachtrij: 1 transactie ouder dan 14 dagen',
      ]),
    );
    // NN was uploaded today: no stale alert.
    expect(titles.some((t: string) => /bijgewerkt/.test(t))).toBe(false);
    expect(list.unread).toBe(first.created);
    expect((await runAlerts(h.ctx)).created).toBe(0);

    // Import succeeds again, queue is handled: those alerts are resolved.
    writeFileSync(h.ctx.config.OPS_STATUS_PATH, JSON.stringify({ updated: 'x', import: { last_success: '2026-10-19', last_error: null } }));
    await h.ctx.db.prepare(`UPDATE review_item SET status = 'resolved'`).run();
    const second = await runAlerts(h.ctx);
    expect(second.resolved).toBe(2);
    const count = (await h.get('/api/alerts/count')).json();
    expect(count.unread).toBe(first.created - 2);

    expect((await h.send('POST', '/api/alerts/read-all')).statusCode).toBe(200);
    expect((await h.get('/api/alerts/count')).json().unread).toBe(0);
  });

  it('warns about failed, stale or unconfigured backups', async () => {
    await h.ctx.db.prepare('DELETE FROM alert').run();
    writeFileSync(
      h.ctx.config.OPS_STATUS_PATH,
      JSON.stringify({
        updated: 'x',
        backup: { last_success: '2026-10-14', last_error: null, last_message: 'backup ok' },
        offsite: { last_success: '2026-10-19', last_error: null, last_message: 'offsite not configured (no secrets/offsite/credentials.env)' },
        'restore-test': { last_success: '2026-10-01', last_error: '2026-10-19 07:40:00 exit 1: table accounts missing from dump', last_message: null },
      }),
    );
    await runAlerts(h.ctx);
    const titles = (await h.get('/api/alerts')).json().items.map((a: { title: string }) => a.title);
    expect(titles).toEqual(expect.arrayContaining(['Back-up al 5 dagen niet gelukt', 'Back-up buiten de Mac niet ingesteld', 'Hersteltest mislukt']));
    // All fine again: resolved.
    writeFileSync(
      h.ctx.config.OPS_STATUS_PATH,
      JSON.stringify({
        updated: 'x',
        backup: { last_success: '2026-10-19', last_error: null },
        offsite: { last_success: '2026-10-19', last_error: null, last_message: 'offsite ok: 3 snapshots' },
        'restore-test': { last_success: '2026-10-19', last_error: '2026-10-19 07:40:00 exit 1: x' },
      }),
    );
    expect((await runAlerts(h.ctx)).resolved).toBe(3);
  });

  it('respects switched-off kinds and thresholds', async () => {
    expect((await h.send('PUT', '/api/alerts/rules/budget', { threshold: 95 })).statusCode).toBe(200);
    expect((await h.send('PUT', '/api/alerts/rules/consent_expiring', { enabled: false })).statusCode).toBe(200);
    const rules = (await h.get('/api/alerts')).json().rules;
    expect(rules.find((r: { kind: string }) => r.kind === 'budget')).toMatchObject({ threshold: 95, enabled: true });
    expect(rules.find((r: { kind: string }) => r.kind === 'consent_expiring')).toMatchObject({ enabled: false });
    await h.ctx.db.prepare('DELETE FROM alert').run();
    await runAlerts(h.ctx);
    const titles = (await h.get('/api/alerts')).json().items.map((a: { title: string }) => a.title);
    expect(titles.some((t: string) => /Budget Boodschappen/.test(t))).toBe(false); // 87% < 95%
    expect(titles.some((t: string) => /Rabobank/.test(t))).toBe(false);
  });
});

describe('link start date', () => {
  it('starts at "vanaf", or 30 days back without it', async () => {
    const { linkFrom } = await import('../bank/backfill');
    expect(linkFrom(null, '2026-12-02')).toBe('2026-11-02');
    expect(linkFrom('2026-12-01', '2026-12-02')).toBe('2026-12-01');
    expect(linkFrom('2026-01-01', '2026-12-02')).toBe('2026-01-01');
  });

  it('lets the daily import look back only to a recent "vanaf"', async () => {
    const { importDays } = await import('../bank/service');
    expect(importDays(null, '2026-12-02')).toBe(30);
    expect(importDays('2026-12-01', '2026-12-02')).toBe(1);
    expect(importDays('2026-12-02', '2026-12-02')).toBe(0);
    expect(importDays('2026-12-01', '2027-01-15')).toBe(30);
    expect(importDays('2026-01-01', '2026-12-02')).toBe(30);
  });

  it('a link from a recent day: the importer starts there and grows back to 30 days', async () => {
    await h.send('POST', '/api/banks/connect', { aspsp: { name: 'Knab', country: 'NL' }, vanaf: '2026-10-17' });
    const auth = ebCalls.filter((c) => c.path === '/auth').at(-1)!.body as { state: string };
    const back = new URL((await h.app.inject({ method: 'GET', url: `/api/banks/callback?code=c9&state=${auth.state}` })).headers.location as string, 'https://x');
    if (back.searchParams.get('koppeling') === 'kies') await h.send('POST', `/api/banks/pending/${back.searchParams.get('token')}`, { add: [] });
    await backfillDone('knab.json');
    const cfg = () => JSON.parse(readFileSync(join(h.ctx.config.IMPORTER_CONFIG_DIR, 'knab.json'), 'utf8'));
    expect(cfg()).toMatchObject({ date_range: 'partial', date_range_number: 2, date_range_unit: 'd' });

    const now = h.ctx.now;
    h.ctx.now = () => new Date('2026-10-25T10:00:00Z');
    await h.get('/api/banks');
    expect(cfg().date_range_number).toBe(8);
    h.ctx.now = () => new Date('2026-11-30T10:00:00Z');
    await h.get('/api/banks');
    expect(cfg().date_range_number).toBe(30);
    expect(await h.ctx.db.prepare("SELECT 1 FROM setting WHERE key = 'import_from:knab.json'").get()).toBeUndefined();
    h.ctx.now = now;
  });
});
