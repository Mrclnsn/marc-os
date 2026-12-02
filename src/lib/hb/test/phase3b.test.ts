import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IB_TAGS } from '../constants';
import { calculate, jaarruimte, kia, onderneming } from '../ib/calculate';
import { fiscalProposal } from '../ib/moneybird';
import { collect, type Collected } from '../ib/collect';
import { detectType, safeName } from '../ib/documents';
import { importHistoryFromDump } from '../ib/history';
import { parseInputs } from '../ib/inputs';
import { paramsFor } from '../ib/params';
import { ibHint } from '../review/hints';
import { harness } from './harness';
import { emptyState, split } from './mock-firefly';

function data(over: Partial<Collected> = {}): Collected {
  return {
    year: 2026,
    ledgerStart: '2026-10-01',
    coverage: { from: '2026-10-01', to: '2026-10-20' },
    coverageComplete: false,
    tagged: Object.fromEntries(IB_TAGS.map((t) => [t, []])) as unknown as Collected['tagged'],
    balances: null,
    peildatum: '2026-01-01',
    manualAssets: [],
    openReviewInYear: { uncategorized: 0, ib_candidate: 0 },
    documents: { total: 0, perField: {}, namesPerField: {}, missingFromLastYear: [] },
    missingDocuments: [],
    history: null,
    previousYearIncome: null,
    accountKinds: {},
    valuations: {},
    periods: [],
    zorg: { declaraties: [], bank: {}, factuurNodig: 0, zonderBewijs: 0 },
    via: [],
    accountGaps: null,
    anbi: { loaded: false, notFound: [] },
    previousGifts: [],
    ...over,
  };
}
const tagged = (tag: (typeof IB_TAGS)[number], cents: number) => ({ journalId: 1, source: 'firefly' as const, date: '2026-10-10', type: 'withdrawal', description: 'x', counterparty: 'x', cents });

describe('lijfrente: jaarruimte', () => {
  const p = paramsFor(2026).lijfrente;

  it('30% of the premiegrondslag minus 6,27 × factor A, plus reserveringsruimte above it', () => {
    // income 60.000 − franchise 19.172 = 40.828; 30% = 12.248,40; − 6,27 × 1.000 = 5.978,40
    const r = jaarruimte(p, { inkomenVorigJaar: 60_000, factorA: 1_000, onbenut: 5_000 }, null, 1_500_000);
    expect(r.premiegrondslag).toBe(4_082_800);
    expect(r.jaarruimte).toBe(597_840);
    expect(r.benutJaarruimte).toBe(597_840);
    expect(r.benutReservering).toBe(500_000);
    expect(r.nietBenut).toBe(0);
  });

  it('caps income at the aftoppingsgrens and the reserveringsruimte at the yearly maximum', () => {
    const r = jaarruimte(p, { inkomenVorigJaar: 500_000, factorA: 0, onbenut: 100_000 }, null, 10_000_000);
    expect(r.premiegrondslag).toBe(11_862_800); // 137.800 − 19.172
    expect(r.jaarruimte).toBe(3_558_840);
    expect(r.reserveringBruikbaar).toBe(4_275_300);
    expect(r.benutReservering).toBe(4_275_300);
  });

  it("takes last year's income from the stored input when none is entered", () => {
    const r = jaarruimte(p, { inkomenVorigJaar: null, factorA: 0, onbenut: 0 }, 3_000_000, 0);
    expect(r.inkomenBron).toBe('vorig jaar');
    expect(r.jaarruimte).toBe(324_840); // (30.000 − 19.172) × 30%
    expect(r.nietBenut).toBe(324_840);
  });

  it('limits the deduction in the report and says when factor A is missing', () => {
    const t = data().tagged;
    t['ib-lijfrente'] = [tagged('ib-lijfrente', 1_000_000)];
    const r = calculate(paramsFor(2026), parseInputs({ lijfrente: { rekenhulp: { inkomenVorigJaar: 60_000, factorA: 0 } } }), data({ tagged: t }));
    expect(r.lijfrente.ruimteBron).toBe('rekenhulp');
    expect(r.lijfrente.aftrekEuro).toBe(10_000); // premium 10.000 < jaarruimte 12.248
    const r2 = calculate(paramsFor(2026), parseInputs({ lijfrente: { rekenhulp: { inkomenVorigJaar: 60_000 } } }), data({ tagged: t }));
    expect(r2.lijfrente.ruimte).toBeNull();
    expect(r2.checklist.some((c) => c.status === 'todo' && c.tekst.includes('factor A'))).toBe(true);
    // A fixed amount still wins over the calculator.
    const r3 = calculate(paramsFor(2026), parseInputs({ lijfrente: { ruimte: 4_000, rekenhulp: { inkomenVorigJaar: 60_000, factorA: 0 } } }), data({ tagged: t }));
    expect(r3.lijfrente.aftrekEuro).toBe(4_000);
  });
});

describe('winst uit onderneming', () => {
  const p = paramsFor(2025).ondernemer;
  const ond = (o: object) => parseInputs({ onderneming: o }).onderneming;
  it('takes zelfstandigenaftrek (with urencriterium) and 12,7% MKB-winstvrijstelling', () => {
    expect(onderneming(p, ond({ winst: 50_000, urencriterium: true, starter: false, uren: 1400 }))).toMatchObject({
      zelfstandigenaftrek: 247_000,
      mkbWinstvrijstelling: 603_600, // 12,7% of 47.530 = 6.036,31
      belastbareWinst: 4_149_400,
    });
    expect(onderneming(p, ond({ winst: 50_000, urencriterium: false, starter: true, uren: null }))).toMatchObject({ ondernemersaftrek: 0, belastbareWinst: 4_365_000 });
    expect(onderneming(p, ond({ winst: 3_000, urencriterium: true, starter: true, uren: null }))).toMatchObject({ zelfstandigenaftrek: 247_000, startersaftrek: 53_000, nietBenut: 159_300, belastbareWinst: 0 });
    expect(onderneming(p, ond({ winst: -10_000, urencriterium: true, starter: false, uren: null }))).toMatchObject({ ondernemersaftrek: 0, mkbWinstvrijstelling: -127_000, belastbareWinst: -873_000 });
  });

  it('goes from the commercial to the fiscal profit: gemengde kosten, bijtelling, corrections, KIA', () => {
    const o = onderneming(
      p,
      ond({
        urencriterium: true,
        correcties: { commercieleWinst: 50_000, gemengdeKosten: 3_000, bijtellingAuto: 2_000, investeringen: 10_000, overige: [{ omschrijving: 'Boete', bedrag: 150 }] },
      }),
    )!;
    expect(o.correcties).toMatchObject({ gemengdMethode: '80', gemengdBijtelling: 60_000, gemengdAlternatief: 300_000, investeringsaftrek: 280_000, investeringsaftrekBron: 'kia', fiscaleWinst: 4_995_000 });
    expect(o.winst).toBe(4_995_000);
    // With high gemengde kosten the drempel (€ 5.700 in 2025) is cheaper than 20%.
    expect(onderneming(p, ond({ correcties: { commercieleWinst: 50_000, gemengdeKosten: 40_000 } }))!.correcties).toMatchObject({ gemengdMethode: 'drempel', gemengdBijtelling: 570_000 });
    expect(onderneming(p, ond({ correcties: { commercieleWinst: 50_000, gemengdeKosten: 40_000, gemengdMethode: '80' } }))!.correcties!.gemengdBijtelling).toBe(800_000);
    // A typed investeringsaftrek (e.g. with EIA) wins over the KIA.
    expect(onderneming(p, ond({ correcties: { commercieleWinst: 10_000, investeringen: 10_000, investeringsaftrek: 4_000 } }))!.correcties).toMatchObject({ investeringsaftrek: 400_000, investeringsaftrekBron: 'handmatig' });
    // Without a commercial profit the typed fiscal profit is used as before.
    expect(onderneming(p, ond({ winst: 20_000 }))!.correcties).toBeNull();
  });

  it('applies the KIA brackets', () => {
    const k = p.kia;
    expect(kia(k, 290_000)).toBe(0);
    expect(kia(k, 290_100)).toBe(81_228);
    expect(kia(k, 10_000_000)).toBe(1_976_900);
    expect(kia(k, 20_000_000)).toBe(1_453_325); // 19.769 − 7,56% of 69.256
    expect(kia(k, 40_000_000)).toBe(0);
  });

  it('proposes gemengde kosten and fines from the Moneybird ledger accounts and takes them over', async () => {
    const lines = [
      { group: 'Omzet', name: 'Omzet advies', cents: 6_000_000 },
      { group: 'Kosten', name: 'Representatiekosten', cents: 80_000 },
      { group: 'Kosten', name: 'Eten en drinken', cents: 45_000 },
      { group: 'Kosten', name: 'Verkeersboetes', cents: 9_000 },
      { group: 'Kosten', name: 'Softwarekosten', cents: 120_000 },
    ];
    expect(fiscalProposal(lines)).toMatchObject({
      gemengd: { cents: 125_000, lines: [{ name: 'Representatiekosten', cents: 80_000 }, { name: 'Eten en drinken', cents: 45_000 }] },
      boetes: [{ name: 'Verkeersboetes', cents: 9_000 }],
      signalen: [],
    });
    expect(fiscalProposal([...lines, { group: 'Kosten', name: 'Brandstof', cents: 30_000 }, { group: 'Kosten', name: 'Telefoon en internet', cents: 50_000 }]).signalen).toHaveLength(2);
    const h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'));
    try {
      expect((await h.send('POST', '/api/ib/2025/prefill/apply', { what: 'moneybird' })).json().message).toBe('Haal eerst de cijfers op uit Moneybird.');
      await h.ctx.db.prepare(`INSERT INTO moneybird_year (year, administration, net_profit, hours, lines, assets) VALUES (2025, 'MLC', 5_000_000, 1400.4, ?, 'null')`).run(JSON.stringify(lines));
      expect((await h.get('/api/ib/2025/prefill')).json().moneybird.year.voorstel.gemengd.cents).toBe(125_000);
      await h.send('POST', '/api/ib/2025/prefill/apply', { what: 'moneybird' });
      await h.send('POST', '/api/ib/2025/prefill/apply', { what: 'moneybird' }); // twice: no duplicate fine line
      const i = (await h.get('/api/ib/2025/inputs')).json().inputs;
      expect(i.onderneming).toMatchObject({ uren: 1400, correcties: { commercieleWinst: 50_000, gemengdeKosten: 1_250, overige: [{ omschrijving: 'Moneybird: Verkeersboetes (niet aftrekbaar)', bedrag: 90 }] } });
      const r = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      expect(r.onderneming.correcties.fiscaleWinst).toBe(5_000_000 + 25_000 + 9_000); // 20% of 1.250 + fines
      const box1 = r.sections.find((x: { title: string }) => x.title.startsWith('Box 1 — inkomen'));
      expect(box1.rows.map((x: { label: string }) => x.label)).toContain('Commerciële winst (jaarcijfers)');
    } finally {
      await h.close();
    }
  });

  it('uses the belastbare winst in the report and the trial', () => {
    const r = calculate(paramsFor(2025), parseInputs({ onderneming: { winst: 50_000, urencriterium: true }, inkomen: { loon: [{ omschrijving: 'Werkgever', bedrag: 30_000.75, loonheffing: 6_000 }] }, vergelijking: { belastbareWinst: 41_494, loon: 30_000 } }), data({ year: 2025 }));
    expect(r.inkomen.winstUitOnderneming).toBe(4_149_400);
    expect(r.inkomen.totaalBekend).toBe(7_149_475);
    expect(r.proef.filter((l) => l.groep === 'Box 1').map((l) => [l.key, l.berekendEuro, l.ok])).toEqual([
      ['loon', 30_000, true],
      ['belastbareWinst', 41_494, true],
    ]);
  });
});

describe('box 3 and dividend', () => {
  it('shows a lijfrente account but leaves it out of box 3', () => {
    const r = calculate(
      paramsFor(2026),
      parseInputs({}),
      data({
        manualAssets: [
          { id: 1, kind: 'bank', description: 'Rabo', amount_cents: 7_000_000, share_pct: 100, note: null },
          { id: 2, kind: 'uitsluiten', description: 'Lijfrenterekening', amount_cents: 2_000_000, share_pct: 100, note: null },
        ],
      }),
    );
    expect(r.box3.bank).toBe(7_000_000);
    expect(r.box3.uitgesloten).toBe(2_000_000);
    expect(r.box3.rendementsgrondslagEuro).toBe(70_000);
    expect(r.box3.regels.find((l) => l.soort === 'uitsluiten')?.telt).toBe(0);
  });

  it('counts dividend tax as a credit and compares it with the return', () => {
    const t = data().tagged;
    t['ib-dividend'] = [{ ...tagged('ib-dividend', 40_000), type: 'deposit' }];
    t['ib-dividendbelasting'] = [tagged('ib-dividendbelasting', 6_000)];
    const r = calculate(paramsFor(2026), parseInputs({ dividend: { extraBelasting: 15.5 }, vergelijking: { dividendbelasting: 75 } }), data({ tagged: t }));
    expect(r.dividend.bruto).toBe(40_000);
    expect(r.dividend.belasting).toBe(7_550);
    expect(r.dividend.belastingEuro).toBe(75);
    expect(r.proef.find((l) => l.key === 'dividendbelasting')).toMatchObject({ groep: 'Voorheffingen', berekendEuro: 75, ok: true });
    expect(r.box3.werkelijkOntvangen).toBe(40_000);
  });

  it('tags dividend and dividend tax from the description', () => {
    const s = { type: 'deposit', description: 'DIVIDEND VWRL', source_name: 'DEGIRO', destination_name: 'Rabo', notes: null };
    expect(ibHint(s)).toBe('ib-dividend');
    expect(ibHint({ ...s, type: 'withdrawal', description: 'Dividendbelasting VWRL' })).toBe('ib-dividendbelasting');
    expect(ibHint({ ...s, description: 'Rente spaarrekening' })).toBe('ib-box3-rente');
  });
});

describe('document store', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'));
  });
  afterAll(() => h.close());

  const upload = (year: number, query: string, body: Buffer) =>
    h.app.inject({ method: 'POST', url: `/api/ib/${year}/documents?${query}`, headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: body });
  const pdf = (s: string) => Buffer.from(`%PDF-1.7\n${s}`);

  it('checks the file type by content, not only by name', () => {
    expect(detectType('a.pdf', pdf('x'))).toBe('application/pdf');
    expect(detectType('a.pdf', Buffer.from('hello world'))).toBeNull();
    expect(detectType('a.exe', Buffer.from('MZ....'))).toBeNull();
    expect(safeName('../../etc/passwd')).toBe('passwd');
    expect(safeName('Jaaropgave Rabo 2025 (1).pdf')).toBe('Jaaropgave_Rabo_2025_1_.pdf');
  });

  it('stores, links, serves, refuses duplicates and deletes', async () => {
    const res = await upload(2025, 'filename=..%2F..%2Fjaaropgave.pdf&kind=bank&sender=Rabobank', pdf('rabo'));
    expect(res.statusCode).toBe(201);
    const doc = res.json().document;
    expect(doc).toMatchObject({ year: 2025, kind: 'bank', sender: 'Rabobank', filename: 'jaaropgave.pdf', fields: ['box3.bank', 'box3.rente'] });
    expect(doc.stored).toBeUndefined();

    expect((await upload(2025, 'filename=kopie.pdf&kind=bank&sender=Rabobank', pdf('rabo'))).statusCode).toBe(409);
    expect((await upload(2025, 'filename=nep.pdf&kind=bank&sender=Rabobank', Buffer.from('not a pdf'))).statusCode).toBe(400);
    expect((await upload(2025, 'filename=x.pdf&kind=onzin&sender=X', pdf('y'))).statusCode).toBe(400);

    const file = await h.get(`/api/ib/documents/${doc.id}/file`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(String(file.headers['content-disposition'])).toMatch(/^inline/);
    expect(file.body).toContain('rabo');

    const upd = await h.send('PUT', `/api/ib/documents/${doc.id}`, { fields: ['box3.bank'], title: 'Jaaroverzicht 2025' });
    expect(upd.json().document).toMatchObject({ fields: ['box3.bank'], title: 'Jaaroverzicht 2025', sender: 'Rabobank' });

    const list = (await h.get('/api/ib/2025/documents')).json();
    expect(list.documents).toHaveLength(1);
    expect(list.perField).toEqual({ 'box3.bank': 1 });

    const stored = await h.ctx.db.prepare('SELECT stored FROM tax_document WHERE id = ?').get(doc.id) as { stored: string };
    expect(stored.stored.startsWith('tax/2025/')).toBe(true);
    expect((await h.send('DELETE', `/api/ib/documents/${doc.id}`)).statusCode).toBe(200);
    expect(existsSync(join(h.dir, stored.stored))).toBe(false);
  });

  it('lists the years: ready to do, still running, and filed', async () => {
    const before = (await h.get('/api/ib/years')).json().overview as { year: number; state: string; deadline: string; documents: number }[];
    expect(before.map((y) => [y.year, y.state])).toEqual([
      [2026, 'loopt'],
      [2025, 'klaar'],
    ]);
    expect(before[1]!.deadline).toBe('2026-05-01');
    expect((await h.send('PUT', '/api/ib/2025/status', { status: 'ingediend' })).statusCode).toBe(200);
    const after = (await h.get('/api/ib/years')).json().overview as { year: number; state: string }[];
    expect(after.find((y) => y.year === 2025)!.state).toBe('ingediend');
    await h.send('PUT', '/api/ib/2025/status', { status: 'open' });
  });

  it('feeds the checklist: posts without a document and statements missing since last year', async () => {
    await upload(2024, 'filename=ing.pdf&kind=bank&sender=ING', pdf('ing 2024'));
    await upload(2025, 'filename=woz.pdf&kind=woz&sender=Gemeente Midden-Drenthe', pdf('woz'));
    await h.send('PUT', '/api/ib/2025/inputs', { eigenWoning: { heeftEigenWoning: true, wozWaarde: 400_000, renteJaaropgave: 5_000 } });
    await h.send('POST', '/api/ib/2025/assets', { kind: 'bank', description: 'Rabo', amount: 10_000 });
    const r = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
    expect(r.documenten.zonderDocument.map((z: { veld: string }) => z.veld)).toEqual(['woning.rente', 'box3.bank']);
    expect(r.documenten.perVeld).toEqual([{ veld: 'woning.woz', label: 'WOZ-waarde', namen: ['Gemeente Midden-Drenthe'] }]);
    expect(r.checklist.some((c: { tekst: string }) => c.tekst.includes('Jaaropgave ING'))).toBe(true);
    const sec = r.sections.find((s: { title: string }) => s.title.startsWith('Onderbouwing'));
    expect(sec.rows.map((x: { value: string }) => x.value)).toContain('geen document');
  });
});

describe('IB history from the old dump', () => {
  const dump = [
    'CREATE TABLE `account_types` (',
    '  `id` int NOT NULL,',
    '  `type` varchar(50) NOT NULL,',
    ');',
    "INSERT INTO `account_types` VALUES (1,'Asset account'),(2,'Expense account'),(3,'Revenue account');",
    'CREATE TABLE `accounts` (',
    '  `id` int NOT NULL,',
    '  `deleted_at` timestamp NULL,',
    '  `account_type_id` int NOT NULL,',
    '  `name` varchar(1024) NOT NULL,',
    '  `iban` varchar(255) DEFAULT NULL,',
    ');',
    "INSERT INTO `accounts` VALUES (10,NULL,1,'Rabo privé',NULL),(11,NULL,1,'ABN privé',NULL),(20,NULL,2,'KWF Kankerbestrijding',NULL),(21,NULL,2,'Smit Mondzorg',NULL),(22,NULL,2,'Albert Heijn',NULL),(23,NULL,2,'Buurtvereniging',NULL),(24,NULL,2,'Stichting Vrienden',NULL),(30,NULL,3,'Werkgever BV',NULL);",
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
    "INSERT INTO `transaction_journals` VALUES (200,NULL,1,'Donatie','2026-02-10 00:00:00'),(201,NULL,1,'Behandeling','2026-03-01 00:00:00'),(202,NULL,1,'Boodschappen','2026-03-02 00:00:00'),(203,NULL,1,'Contributie','2026-04-01 00:00:00'),(204,NULL,1,'Bijdrage','2026-05-01 00:00:00'),(205,NULL,1,'Bijdrage','2026-06-01 00:00:00'),(206,NULL,2,'Salaris','2026-07-15 00:00:00'),(207,NULL,1,'Donatie','2026-10-05 00:00:00'),(208,NULL,1,'Donatie','2025-12-20 00:00:00');",
    'CREATE TABLE `transactions` (',
    '  `id` int NOT NULL,',
    '  `deleted_at` timestamp NULL,',
    '  `account_id` int NOT NULL,',
    '  `transaction_journal_id` int NOT NULL,',
    '  `amount` decimal(32,12) NOT NULL,',
    ');',
    'INSERT INTO `transactions` VALUES ' +
      [
        [200, 10, 20, '50'],
        [201, 10, 21, '120'],
        [202, 10, 22, '40'],
        [203, 10, 23, '25'],
        [204, 10, 24, '25'],
        [205, 10, 24, '25'],
        [206, 30, 11, '3000'],
        [207, 10, 20, '10'],
        [208, 10, 20, '10'],
      ]
        .flatMap(([j, from, to, amt], i) => [`(${2 * i + 1},NULL,${from},${j},-${amt}.000000000000)`, `(${2 * i + 2},NULL,${to},${j},${amt}.000000000000)`])
        .join(',') +
      ';',
    'CREATE TABLE `categories` (',
    '  `id` int NOT NULL,',
    '  `deleted_at` timestamp NULL,',
    '  `name` varchar(1024),',
    ');',
    "INSERT INTO `categories` VALUES (1,NULL,'Giften');",
    'CREATE TABLE `category_transaction_journal` (',
    '  `id` int NOT NULL,',
    '  `category_id` int NOT NULL,',
    '  `transaction_journal_id` int NOT NULL,',
    ');',
    'INSERT INTO `category_transaction_journal` VALUES (1,1,203);',
    'CREATE TABLE `tags` (',
    '  `id` int NOT NULL,',
    '  `deleted_at` timestamp NULL,',
    '  `tag` varchar(1024) NOT NULL,',
    ');',
    "INSERT INTO `tags` VALUES (1,NULL,'ib-gift'),(2,NULL,'vakantie');",
    'CREATE TABLE `tag_transaction_journal` (',
    '  `id` int NOT NULL,',
    '  `tag_id` int NOT NULL,',
    '  `transaction_journal_id` int NOT NULL,',
    ');',
    'INSERT INTO `tag_transaction_journal` VALUES (1,1,204),(2,2,202);',
  ].join('\n');

  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'));
    writeFileSync(join(h.dir, 'historie.sql.gz'), gzipSync(dump));
  });
  afterAll(() => h.close());

  it('keeps only possible IB items of the year before the ledger start, with the reason', async () => {
    const r = await importHistoryFromDump(h.ctx, join(h.dir, 'historie.sql.gz'), 2026);
    expect(r.build.candidates.map((c) => [c.extKey, c.suggestedTag, c.reason])).toEqual([
      ['j200', 'ib-gift', 'trefwoord'],
      ['j201', 'ib-zorgkosten', 'trefwoord'],
      ['j203', 'ib-gift', 'categorie'],
      ['j204', 'ib-gift', 'tag'],
      ['j205', 'ib-gift', 'tegenpartij'],
      ['j206', 'ib-loon', 'trefwoord'],
    ]);
    expect(r.accounts).toEqual([
      // ABN starts in July: no saldo 1 januari from the history. Rabo has data from 2025: 1-1 is derivable.
      { name: 'ABN privé', from: '2026-07-15', to: '2026-07-15', count: 1, iban: null, windowCents: 300_000, complete: false },
      { name: 'Rabo privé', from: '2026-01-01', to: '2026-09-30', count: 6, iban: null, windowCents: -28_500, complete: true },
    ]);
    // Importing again keeps decisions and adds nothing.
    const again = await importHistoryFromDump(h.ctx, join(h.dir, 'historie.sql.gz'), 2026);
    expect(again.added).toBe(0);
  });

  it('counts confirmed items in the IB overview as source "historie"', async () => {
    const list = (await h.get('/api/ib/2026/history')).json();
    expect(list.import).toMatchObject({ period_from: '2026-01-01', period_to: '2026-09-30', candidates: 6 });
    const id = (k: string) => list.items.find((i: { ext_key: string }) => i.ext_key === k).id;
    expect((await h.send('POST', '/api/ib/history/decide', { ids: [id('j200'), id('j201'), id('j204')], status: 'bevestigd' })).json().changed).toBe(3);
    await h.send('POST', '/api/ib/history/decide', { ids: [id('j203')], status: 'afgewezen' });
    await h.send('POST', '/api/ib/history/decide', { ids: [id('j200')], status: 'bevestigd', tag: 'ib-gift' });

    await h.send('PUT', '/api/ib/2026/review', { key: `h${id('j201')}`, counts: true, note: 'factuur in de map' });
    const r = (await h.send('POST', '/api/ib/2026/calculate', {})).json();
    expect(r.giften.eenmaligFirefly).toBe(7_500);
    expect(r.zorgkosten.firefly).toBe(12_000);
    expect(r.historie).toMatchObject({ open: 2, bevestigd: 3, afgewezen: 1, perTag: { 'ib-gift': { aantal: 2, cents: 7_500 }, 'ib-zorgkosten': { aantal: 1, cents: 12_000 } } });
    expect(r.transacties['ib-gift'][0]).toMatchObject({ source: 'historie', journalId: null, date: '2026-02-10' });
    const texts = r.checklist.map((c: { tekst: string }) => c.tekst).join('\n');
    expect(texts).toContain('ABN privé staat pas vanaf 15-7-2026');
    expect(texts).toContain('nog 2 mogelijke IB-posten');
  });

  it('asks for the history when the year starts before the ledger and none is imported', async () => {
    const r = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
    expect(r.checklist.some((c: { tekst: string }) => c.tekst.startsWith('Historie vóór 1-10-2026 is nog niet ingelezen'))).toBe(true);
  });

  it('prefills: balance on 1 January from the history, salary from the bank, review per item', async () => {
    const state = emptyState();
    state.accounts = [
      {
        id: '204',
        attributes: { name: 'Rabo privé', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL01RABO0123456789', active: true, current_balance: '1500.00', current_balance_date: null, currency_code: 'EUR', opening_balance: '1000.00', opening_balance_date: '2026-09-30T00:00:00+02:00' },
        balanceAt: { '2026-09-30': '1000.00' },
      },
    ];
    const tg = (id: number, tags: string[], p: Record<string, string>) => ({ id: String(id), transactions: [split({ transaction_journal_id: String(id * 10), date: '2026-10-10T00:00:00+02:00', amount: '100', tags, ...p })] });
    state.groups = [
      tg(1, ['ib-zorgkosten'], { destination_name: 'Tandarts Smit', description: 'Behandeling', amount: '80' }),
      tg(2, ['ib-loon'], { type: 'deposit', source_name: 'BConnect BV', destination_name: 'Rabo privé', source_id: '700', destination_id: '204', description: 'Salaris oktober', amount: '2500' }),
    ];
    const h2 = await harness(state, new Date('2026-10-20T10:00:00Z'));
    try {
      writeFileSync(join(h2.dir, 'historie.sql.gz'), gzipSync(dump));
      await importHistoryFromDump(h2.ctx, join(h2.dir, 'historie.sql.gz'), 2026);
      let p = (await h2.get('/api/ib/2026/prefill')).json();
      expect(p.banks).toEqual([expect.objectContaining({ name: 'Rabo privé', bank: 'Rabobank', saldo: 128_500, saldoBron: 'historie', inBox3: null })]);
      expect(p.newEmployers).toEqual([{ name: 'BConnect BV', cents: 250_000, count: 1 }]);
      const zorg = p.rubrieken.find((r: { key: string }) => r.key === 'zorg');
      expect(zorg.items.map((i: { key: string; cents: number; reviewed: boolean }) => [i.key, i.cents, i.reviewed])).toEqual([['j10', 8_000, false]]);
      expect(zorg.open.review).toBe(1);

      expect((await h2.send('POST', '/api/ib/2026/prefill/apply', { what: 'bank-saldi' })).json().message).toBe("1 saldo's overgenomen in box 3.");
      await h2.send('POST', '/api/ib/2026/prefill/apply', { what: 'werkgevers' });
      await h2.send('PUT', '/api/ib/2026/review', { key: 'j10', counts: false, note: 'vergoed door de verzekeraar' });

      p = (await h2.get('/api/ib/2026/prefill')).json();
      expect(p.banks[0].inBox3).toBe(128_500);
      expect(p.newEmployers).toEqual([]);
      expect(p.rubrieken.find((r: { key: string }) => r.key === 'zorg').items[0]).toMatchObject({ counts: false, reviewed: true, note: 'vergoed door de verzekeraar' });
      const calc = (await h2.send('POST', '/api/ib/2026/calculate', {})).json();
      expect(calc.zorgkosten.firefly).toBe(0); // reviewed as reimbursed: does not count
      expect(calc.box3.bank).toBe(128_500);
      expect(calc.inkomen.totaalBekend).toBe(0); // employer line without amount until the jaaropgave is in
    } finally {
      await h2.close();
    }
  });
});

describe('investment accounts', () => {
  it('counts the valuation on 1 January as overige bezittingen and keeps lijfrente accounts out', async () => {
    const state = emptyState();
    const acc = (id: string, name: string, bal: string) => ({
      id,
      attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: null, active: true, current_balance: bal, current_balance_date: null, currency_code: 'EUR', opening_balance: null, opening_balance_date: null },
      balanceAt: { '2026-12-31': bal },
    });
    state.accounts = [acc('204', 'Rabo privé', '5000.00'), acc('300', 'DEGIRO', '100.00'), acc('301', 'Lijfrente banksparen', '8000.00')];
    const h = await harness(state, new Date('2027-02-01T10:00:00Z'));
    try {
      expect((await h.send('PUT', '/api/accounts/300/kind', { kind: 'belegging' })).statusCode).toBe(200);
      await h.send('PUT', '/api/accounts/301/kind', { kind: 'lijfrente' });
      expect((await h.send('POST', '/api/accounts/300/valuations', { date: '2027-01-01', valueCents: 1_500_000, source: 'jaaropgave' })).statusCode).toBe(200);
      expect((await h.get('/api/accounts/300/valuations')).json().valuations).toHaveLength(1);
      expect((await h.get('/api/accounts')).json().kinds).toEqual({ '300': 'belegging', '301': 'lijfrente' });

      const d = await collect(h.ctx, 2027);
      const r = calculate(paramsFor(2026), parseInputs({}), d);
      expect(r.box3.bank).toBe(500_000);
      expect(r.box3.overig).toBe(1_510_000); // cash 100 + holdings 15.000
      expect(r.box3.uitgesloten).toBe(800_000);
      expect(r.box3.regels.map((l) => [l.omschrijving, l.soort, l.bron])).toContainEqual(['DEGIRO — waarde beleggingen', 'overig', 'waardering']);
    } finally {
      await h.close();
    }
  });
});

describe('required documents (Benodigde stukken)', () => {
  it('lists a statement per bank account, follows the situation, matches uploads and skips', async () => {
    const state = emptyState();
    const acc = (id: string, name: string, iban: string) => ({
      id,
      attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban, active: true, current_balance: '0', current_balance_date: null, currency_code: 'EUR', opening_balance: null, opening_balance_date: null },
    });
    state.accounts = [acc('204', 'Rabo privé', 'NL01RABO0123456789'), acc('9', 'Knab privé', 'NL02KNAB0123456789')];
    const h = await harness(state, new Date('2026-10-20T10:00:00Z'));
    try {
      await h.ctx.db.prepare(`INSERT INTO bank_connection (bank, account_ids, method, config_file) VALUES ('Nationale-Nederlanden', '[]', 'handmatig', 'manual/nn.json')`).run();
      await h.send('PUT', '/api/ib/2025/inputs', { inkomen: { loon: [{ omschrijving: 'BConnect', bedrag: 40_000 }] } });
      await h.send('PUT', '/api/ib/2025/situation', { key: 'onderneming', value: true });
      await h.send('PUT', '/api/ib/2025/situation', { key: 'beleggingen', value: true });

      let r = (await h.get('/api/ib/2025/required')).json();
      const keys = r.slots.map((s: { key: string }) => s.key);
      expect(keys).toEqual([
        'loon:bconnect',
        'onderneming:jaarcijfers',
        'onderneming:uren',
        'bank:NL01RABO0123456789',
        'bank:NL02KNAB0123456789',
        'bank:nationale-nederlanden',
        'belegging',
        'zorg',
        'belastingdienst:aanslag',
        'belastingdienst:via',
        'belastingdienst:vorige',
      ]);
      expect(r.situation.value).toMatchObject({ loondienst: true, onderneming: true, beleggingen: true, eigenWoning: false });
      expect(r.slots.find((s: { key: string }) => s.key === 'bank:NL01RABO0123456789')).toMatchObject({ sender: 'Rabobank', status: 'ontbreekt', need: 'nodig' });

      // Upload for a slot, an upload without a slot matched on sender, and a skip.
      const up = (q: string, body: string) => h.app.inject({ method: 'POST', url: `/api/ib/2025/documents?${q}`, headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from(`%PDF-1.7 ${body}`) });
      expect((await up('filename=knab.pdf&kind=bank&sender=Knab&slot=bank%3ANL02KNAB0123456789', 'knab')).statusCode).toBe(201);
      expect((await up('filename=rabo.pdf&kind=bank&sender=Rabobank', 'rabo')).statusCode).toBe(201);
      expect((await up('filename=uren.pdf&kind=onderneming&sender=MLC&fields=inkomen.uren', 'uren')).statusCode).toBe(201);
      await h.send('PUT', '/api/ib/2025/required/skip', { slot: 'bank:nationale-nederlanden', skip: true, note: 'rekening sinds mei 2025, saldo 1-1 was 0' });

      r = (await h.get('/api/ib/2025/required')).json();
      const st = Object.fromEntries(r.slots.map((s: { key: string; status: string }) => [s.key, s.status]));
      expect(st).toMatchObject({ 'bank:NL01RABO0123456789': 'aanwezig', 'bank:NL02KNAB0123456789': 'aanwezig', 'bank:nationale-nederlanden': 'nvt', 'onderneming:uren': 'aanwezig', 'onderneming:jaarcijfers': 'ontbreekt' });

      const calc = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      const todo = calc.checklist.find((c: { tekst: string }) => c.tekst.startsWith('Benodigde stukken'));
      expect(todo.tekst).toContain('nog 3 nodig');
      expect(todo.tekst).toContain('Jaarcijfers 2025');
    } finally {
      await h.close();
    }
  });
});
