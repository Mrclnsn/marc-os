import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HistoryIndex } from '../suggest/history';
import { ibanKey, looksLikePerson, maskText, nameKey, roundAmount } from '../suggest/keys';
import { minimise, parseAnswer } from '../suggest/llm';
import { drainLlmQueue, setLlmImplementation } from '../suggest/service';
import { setIbLlmImplementation } from '../ib/ib-llm';
import { buildStarterList, importStarterList, parseValues, readDump } from '../suggest/startlist';
import { flattenSplit } from '../ledger/flatten';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

describe('counterparty keys', () => {
  it('normalises names', () => {
    expect(nameKey('ALBERT HEIJN 1427 ASSEN')).toBe('albert heijn assen');
    expect(nameKey('Albert Heijn 1427')).toBe('albert heijn');
    expect(nameKey('Bol.com B.V.')).toBe('bol com');
    expect(nameKey('Stichting Vluchteling')).toBe('vluchteling');
    expect(nameKey('12345')).toBeNull();
    expect(ibanKey('nl91 abna 0417 1643 00')).toBe('NL91ABNA0417164300');
    expect(ibanKey('123')).toBeNull();
  });

  it('recognises people', () => {
    expect(looksLikePerson('J. de Vries')).toBe(true);
    expect(looksLikePerson('J.P. Jansen')).toBe(true);
    expect(looksLikePerson('J de Vries')).toBe(true);
    expect(looksLikePerson('Jansen J.')).toBe(true);
    expect(looksLikePerson('Dhr. Pietersen')).toBe(true);
    expect(looksLikePerson('Bol.com', 'Tikkie etentje')).toBe(true);
    expect(looksLikePerson('JP Jansen')).toBe(true);
    expect(looksLikePerson('ING Bank')).toBe(false);
    expect(looksLikePerson('NS Reizigers')).toBe(false);
    expect(looksLikePerson('KPN Mobiel')).toBe(false);
    expect(looksLikePerson('Albert Heijn 1427')).toBe(false);
    expect(looksLikePerson('Fysiotherapie Hooghalen')).toBe(false);
    expect(looksLikePerson('Van der Valk Hotel Assen B.V.')).toBe(false);
  });

  it('masks numbers and rounds amounts before anything leaves the app', () => {
    expect(maskText('Termijn NL91 ABNA 0417 1643 00 kenmerk 2026-118-3344')).toBe('Termijn [iban] kenmerk [nummer]');
    expect(maskText('mail marc@example.nl')).toBe('mail [e-mail]');
    expect(roundAmount(34.99)).toBe(35);
    expect(roundAmount(2.1)).toBe(5);
    expect(roundAmount(156.2)).toBe(160);
    expect(roundAmount(1234)).toBe(1200);
    const m = minimise({ counterparty: 'Fysio NL20RABO0300065412', description: 'nota 2026-1183', euros: 42.5, kind: 'uitgave' });
    expect(m).toEqual({ counterparty: 'Fysio [iban]', description: 'nota [nummer]', euros: 45, kind: 'uitgave' });
  });

  it('parses language model answers strictly', () => {
    // An IB tag from the language model is never used (the return stays on fixed rules).
    expect(parseAnswer('{"categorie":"Zorg","ib_tag":"ib-zorgkosten","reden":"Fysio"}')).toEqual({ category: 'Zorg', ibTag: null, reason: 'Fysio' });
    expect(parseAnswer('Hier: {"categorie":"Iets anders","ib_tag":"x","reden":"?"}')).toEqual({ category: null, ibTag: null, reason: '?' });
    expect(() => parseAnswer('geen json')).toThrow();
  });
});

describe('history index', () => {
  const t = (id: number, name: string, cat: string | null, iban: string | null = null) =>
    flattenSplit(1, split({ transaction_journal_id: String(id), date: '2026-10-10T00:00:00+02:00', amount: '10', destination_name: name, destination_iban: iban, category_name: cat }));
  it('counts earlier bookings per counterparty and prefers the name over a shared IBAN', () => {
    const idx = new HistoryIndex([
      t(1, 'Bol.com', 'Vrije tijd'),
      t(2, 'Bol.com', 'Vrije tijd'),
      t(3, 'BOL.COM', 'Kinderen/gezin'),
      t(4, 'Bol.com', null),
      t(5, 'Shop A', 'Wonen', 'NL01MOLL0000000001'),
      t(6, 'Shop B', 'Vervoer', 'NL01MOLL0000000001'),
    ]);
    expect(idx.lookup({ counterparty: 'Bol.com', counterpartyIban: null })).toMatchObject({ category: 'Vrije tijd', count: 2, total: 3, via: 'naam' });
    // A shared IBAN with mixed bookings says nothing; one with agreeing bookings does.
    expect(idx.lookup({ counterparty: 'Shop C', counterpartyIban: 'NL01MOLL0000000001' })).toBeNull();
    expect(idx.lookup({ counterparty: null, counterpartyIban: 'NL01MOLL0000000001' })).toBeNull();
    expect(idx.lookup({ counterparty: 'Shop A', counterpartyIban: 'NL01MOLL0000000001' })).toMatchObject({ category: 'Wonen', via: 'naam' });
    expect(idx.lookup({ counterparty: 'Onbekend', counterpartyIban: null })).toBeNull();
  });
});

describe('starter list from an old dump', () => {
  it('parses mysqldump values', () => {
    expect(parseValues("(1,'a\\'b',NULL,0x616263,'x,y'),(2,'it''s',-1.50,_binary 'z',3)")).toEqual([
      [1, "a'b", null, 'abc', 'x,y'],
      [2, "it's", '-1.50', 'z', 3],
    ]);
  });

  it('builds counterparty lines from the old tables', async () => {
    const dump = [
      'CREATE TABLE `account_types` (',
      '  `id` int NOT NULL,',
      '  `type` varchar(50) NOT NULL,',
      ') ENGINE=InnoDB;',
      "INSERT INTO `account_types` VALUES (1,'Asset account'),(2,'Expense account'),(3,'Revenue account');",
      'CREATE TABLE `accounts` (',
      '  `id` int NOT NULL,',
      '  `created_at` timestamp NULL,',
      '  `deleted_at` timestamp NULL,',
      '  `account_type_id` int NOT NULL,',
      '  `name` varchar(1024) NOT NULL,',
      '  `iban` varchar(255) DEFAULT NULL,',
      ');',
      "INSERT INTO `accounts` VALUES (10,NULL,NULL,1,'Rabo privé','NL01RABO0123456789'),(20,NULL,NULL,2,'ALBERT HEIJN 1427','NL11ABNA0000000001'),(21,NULL,NULL,2,'Albert Heijn 2210',NULL),(30,NULL,NULL,3,'Marc Lonsain Consultancy','NL22KNAB0000000002');",
      'CREATE TABLE `transaction_types` (',
      '  `id` int NOT NULL,',
      '  `type` varchar(50) NOT NULL,',
      ');',
      "INSERT INTO `transaction_types` VALUES (1,'Withdrawal'),(2,'Deposit'),(3,'Transfer');",
      'CREATE TABLE `transaction_journals` (',
      '  `id` int NOT NULL,',
      '  `deleted_at` timestamp NULL,',
      '  `transaction_type_id` int NOT NULL,',
      '  `description` varchar(1024),',
      '  `date` datetime NOT NULL,',
      ');',
      "INSERT INTO `transaction_journals` VALUES (100,NULL,1,'AH','2026-03-01 00:00:00'),(101,NULL,1,'AH','2026-04-01 00:00:00'),(102,'2026-10-19 00:00:00',1,'AH','2026-05-01 00:00:00'),(103,NULL,2,'Privé','2026-05-02 00:00:00');",
      'CREATE TABLE `transactions` (',
      '  `id` int NOT NULL,',
      '  `deleted_at` timestamp NULL,',
      '  `account_id` int NOT NULL,',
      '  `transaction_journal_id` int NOT NULL,',
      '  `amount` decimal(32,12) NOT NULL,',
      ');',
      "INSERT INTO `transactions` VALUES (1,NULL,10,100,-40.000000000000),(2,NULL,20,100,40.000000000000),(3,NULL,10,101,-60.500000000000),(4,NULL,21,101,60.500000000000),(5,NULL,10,102,-1.000000000000),(6,NULL,20,102,1.000000000000),(7,NULL,30,103,-5500.000000000000),(8,NULL,10,103,5500.000000000000);",
      'CREATE TABLE `categories` (',
      '  `id` int NOT NULL,',
      '  `deleted_at` timestamp NULL,',
      '  `name` varchar(1024),',
      ');',
      "INSERT INTO `categories` VALUES (1,NULL,'Boodschappen');",
      'CREATE TABLE `category_transaction_journal` (',
      '  `id` int NOT NULL,',
      '  `category_id` int NOT NULL,',
      '  `transaction_journal_id` int NOT NULL,',
      ');',
      'INSERT INTO `category_transaction_journal` VALUES (1,1,100);',
    ].join('\n');
    const h = await harness(emptyState(), new Date('2026-11-01T10:00:00Z'));
    try {
      const file = join(h.dir, 'dump.sql.gz');
      writeFileSync(file, gzipSync(dump));
      const list = buildStarterList(await readDump(file));
      expect(list).toEqual([
        { cpKey: 'albert heijn', name: 'ALBERT HEIJN 1427', iban: 'NL11ABNA0000000001', kind: 'uitgave', count: 2, totalCents: 10050, lastDate: '2026-04-01', category: 'Boodschappen' },
        { cpKey: 'marc lonsain consultancy', name: 'Marc Lonsain Consultancy', iban: 'NL22KNAB0000000002', kind: 'inkomst', count: 1, totalCents: 550000, lastDate: '2026-05-02', category: null },
      ]);
      expect(await importStarterList(h.ctx, list)).toMatchObject({ lines: 2, added: 2, withCategory: 1 });
      // A category Marc chose survives a new import.
      await h.ctx.db.prepare(`UPDATE starter_entry SET category = 'Inkomen' WHERE cp_key = 'marc lonsain consultancy'`).run();
      expect(await importStarterList(h.ctx, list)).toMatchObject({ added: 0, updated: 2, withCategory: 2 });
    } finally {
      await h.close();
    }
  });
});

describe('review queue with suggestions', () => {
  let state: MockState;
  let h: Awaited<ReturnType<typeof harness>>;
  const asked: string[] = [];

  beforeAll(async () => {
    state = emptyState();
    state.categories = ['Wonen', 'Boodschappen', 'Vervoer', 'Zorg', 'Vrije tijd', 'Kinderen/gezin', 'Giften', 'Inkomen'];
    state.accounts = [
      { id: '204', attributes: { name: 'Rabo privé', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL01RABO', active: true, current_balance: '1000.00', current_balance_date: null, currency_code: 'EUR' } },
    ];
    const g = (id: number, p: Parameters<typeof split>[0]) => ({ id: String(id), transactions: [split(p)] });
    state.groups = [
      // history: Bol.com twice Vrije tijd, once Kinderen/gezin
      g(1, { transaction_journal_id: '11', date: '2026-10-02T00:00:00+02:00', amount: '20', destination_name: 'Bol.com', category_name: 'Vrije tijd' }),
      g(2, { transaction_journal_id: '12', date: '2026-10-03T00:00:00+02:00', amount: '25', destination_name: 'Bol.com', category_name: 'Vrije tijd' }),
      g(3, { transaction_journal_id: '13', date: '2026-10-04T00:00:00+02:00', amount: '15', destination_name: 'Bol.com', category_name: 'Kinderen/gezin' }),
      // to review
      g(4, { transaction_journal_id: '14', date: '2026-10-16T00:00:00+02:00', amount: '34.99', destination_name: 'Bol.com', description: 'iDEAL bestelling 4021-88' }),
      g(5, { transaction_journal_id: '15', date: '2026-10-13T00:00:00+02:00', amount: '89', destination_name: 'Coolblue', destination_iban: 'NL86INGB0002445588', description: 'iDEAL bestelling' }),
      g(6, { transaction_journal_id: '16', date: '2026-10-12T00:00:00+02:00', amount: '42.50', destination_name: 'Fysiotherapie Hooghalen', description: 'Behandeling nota 2026-1183' }),
      g(7, { transaction_journal_id: '17', date: '2026-10-09T00:00:00+02:00', amount: '15', destination_name: 'J. de Vries', description: 'Tikkie etentje' }),
    ];
    h = await harness(state, new Date('2026-10-19T10:00:00Z'));
    writeFileSync(h.ctx.config.ANTHROPIC_API_KEY_FILE, 'sk-ant-test-0123456789abcdefghijklmnop');
    for (const [jid, gid] of [[14, 4], [15, 5], [16, 6], [17, 7]] as const) {
      await h.ctx.db.prepare(`INSERT INTO review_item (group_id, journal_id, reason, tx_date) VALUES (?, ?, 'uncategorized', ?)`).run(gid, jid, '2026-10-10');
    }
    await h.ctx.db.prepare(`INSERT INTO review_item (group_id, journal_id, reason, suggested_tag, tx_date) VALUES (6, 16, 'ib_candidate', 'ib-zorgkosten', '2026-10-10')`).run();
    await h.ctx.db
      .prepare(`INSERT INTO starter_entry (cp_key, name, iban, kind, count, total_cents, category) VALUES ('coolblue', 'Coolblue', NULL, 'uitgave', 3, 30000, 'Wonen')`)
      .run();
    // IB verdicts: none here (covered in ib-llm.test.ts); never the real API.
    setIbLlmImplementation(async () => []);
    setLlmImplementation(async (q) => {
      asked.push(JSON.stringify(q));
      return { category: 'Zorg', ibTag: 'ib-zorgkosten', reason: 'Fysiotherapiepraktijk: zorgkosten.' };
    });
  });

  afterAll(async () => {
    setLlmImplementation(null);
    setIbLlmImplementation(null);
    await h.close();
  });

  it('suggests from history, the starter list and the language model, and skips people', async () => {
    const first = (await h.get('/api/review/queue')).json();
    const by = (j: number) => first.items.find((i: { tx: { journalId: number } }) => i.tx.journalId === j);
    expect(first.items).toHaveLength(4);
    expect(by(14).suggestion).toMatchObject({ source: 'historie', category: 'Vrije tijd', confidence: '2 van 3' });
    expect(by(15).suggestion).toMatchObject({ source: 'startlijst', category: 'Wonen' });
    expect(by(16).reasons.sort()).toEqual(['ib_candidate', 'uncategorized']);
    expect(by(16).suggestion).toMatchObject({ source: 'geen', pending: true, ibTag: 'ib-zorgkosten' });
    expect(by(17).suggestion.reason).toMatch(/persoon/);

    await drainLlmQueue();
    expect(asked).toHaveLength(1);
    // Only minimised data went out: rounded amount, masked numbers, no IBAN or own account.
    expect(JSON.parse(asked[0]!)).toEqual({ counterparty: 'Fysiotherapie Hooghalen', description: 'Behandeling nota [nummer]', euros: 45, kind: 'uitgave' });
    expect(asked[0]).not.toMatch(/Rabo/);

    const second = (await h.get('/api/review/queue')).json();
    const fysio = second.items.find((i: { tx: { journalId: number } }) => i.tx.journalId === 16);
    expect(fysio.suggestion).toMatchObject({ source: 'llm', category: 'Zorg', ibTag: 'ib-zorgkosten' });
    // One category question and one IB batch (both count against the daily limit).
    expect(second.llm).toMatchObject({ usedToday: 2, limit: 50, keyPresent: true });
    // Asked once per counterparty: a new queue read does not ask again.
    await drainLlmQueue();
    expect(asked).toHaveLength(1);
  });

  it('previews and creates rules on IBAN and on a word in the description', async () => {
    const coolblue = (await h.get('/api/review/queue')).json().items.find((i: { tx: { journalId: number } }) => i.tx.journalId === 15);
    const prev = await h.send('POST', `/api/review/${coolblue.id}/rule-preview`, { basis: 'iban' });
    expect(prev.json()).toMatchObject({ count: 1, triggers: [{ type: 'transaction_type' }, { type: 'destination_account_nr_is', value: 'NL86INGB0002445588' }] });
    const word = await h.send('POST', `/api/review/${coolblue.id}/rule-preview`, { basis: 'omschrijving', word: 'ideal' });
    expect(word.json().count).toBe(2); // Bol.com and Coolblue both say "iDEAL bestelling"

    const r = await h.send('POST', `/api/review/${coolblue.id}/resolve`, { category: 'Wonen', always: true, basis: 'iban', suggested: { source: 'startlijst', category: 'Wonen' } });
    expect(r.statusCode).toBe(200);
    expect(state.rules.at(-1)!.body).toMatchObject({ triggers: [{ type: 'transaction_type', value: 'withdrawal' }, { type: 'destination_account_nr_is', value: 'NL86INGB0002445588' }] });
    const via = await h.ctx.db.prepare(`SELECT resolved_via FROM review_item WHERE journal_id = 15`).get() as { resolved_via: string };
    expect(via.resolved_via).toBe('regel');

    const bad = await h.send('POST', `/api/review/${coolblue.id}/rule-preview`, { basis: 'omschrijving', word: 'ab' });
    expect(bad.statusCode).toBe(400);
  });

  it('records a taken-over suggestion, adds a note and settles both review rows', async () => {
    const q = (await h.get('/api/review/queue')).json();
    const fysio = q.items.find((i: { tx: { journalId: number } }) => i.tx.journalId === 16);
    const r = await h.send('POST', `/api/review/${fysio.id}/resolve`, { category: 'Zorg', addTags: ['ib-zorgkosten'], note: 'Rug', suggested: { source: 'llm', category: 'Zorg' } });
    expect(r.statusCode).toBe(200);
    expect(state.puts.at(-1)!.body).toMatchObject({ transactions: [{ transaction_journal_id: '16', category_name: 'Zorg', tags: ['ib-zorgkosten'], notes: 'Rug' }] });
    const rows = await h.ctx.db.prepare(`SELECT status, resolved_via FROM review_item WHERE journal_id = 16`).all();
    expect(rows).toEqual([
      { status: 'resolved', resolved_via: 'voorstel-llm' },
      { status: 'resolved', resolved_via: 'voorstel-llm' },
    ]);
    expect((await h.ctx.db.prepare(`SELECT accepted FROM suggestion WHERE cp_key = 'fysiotherapie hooghalen'`).get() as { accepted: number }).accepted).toBe(1);
  });

  it('lists, filters and recategorises transactions', async () => {
    const all = (await h.get('/api/transactions?start=2026-10-01&end=2026-10-31')).json();
    expect(all.counts).toMatchObject({ all: 7, none: 2 });
    expect(all.items[0].date).toBe('2026-10-16');
    expect(all.items[0].cents).toBe(-3499);
    const none = (await h.get('/api/transactions?start=2026-10-01&end=2026-10-31&view=none')).json();
    expect(none.items.map((t: { journalId: number }) => t.journalId).sort()).toEqual([14, 17]);
    const search = (await h.get('/api/transactions?start=2026-10-01&end=2026-10-31&q=34,99')).json();
    expect(search.items).toHaveLength(1);

    const r = await h.send('PATCH', '/api/transactions/7/17', { category: 'Vrije tijd', ibTag: null });
    expect(r.statusCode).toBe(200);
    expect(state.groups[6]!.transactions[0]!.category_name).toBe('Vrije tijd');
    const settled = await h.ctx.db.prepare(`SELECT status, resolved_via FROM review_item WHERE journal_id = 17`).get();
    expect(settled).toEqual({ status: 'resolved', resolved_via: 'hand' });
    expect((await h.send('PATCH', '/api/transactions/7/17', { category: 'Bestaat niet' })).statusCode).toBe(400);
    expect((await h.send('PATCH', '/api/transactions/7/17', { ibTag: 'ib-iets' })).statusCode).toBe(400);
  });

  it('reports the share booked without handwork this month', async () => {
    const q = (await h.get('/api/review/queue')).json();
    // 7 income/expense transactions; 1 still open (Bol.com), 1 booked by hand (Tikkie) → 5 of 7 automatic.
    expect(q.stats).toMatchObject({ month: '2026-10', total: 7, automatic: 5, automaticPct: 71 });
  });

  it('serves meta data with the household categories first', async () => {
    const m = (await h.get('/api/meta')).json();
    expect(m.categories.slice(0, 3)).toEqual(['Wonen', 'Boodschappen', 'Vervoer']);
    expect(m.missingCategories).toEqual(['Verzekeringen', 'Abonnementen', 'Sparen']);
    expect(m.accounts).toEqual([{ id: '204', name: 'Rabo privé', iban: 'NL01RABO', role: 'defaultAsset', balance: '1000.00' }]);
  });
});
