import { describe, expect, it } from 'vitest';
import { amountsIn, dateIn } from '../ib/extract/parse';
import { recognize } from '../ib/extract/recognize';
import { csvText, pdfText } from '../ib/extract/text';
import { makePdf, type PdfLine, simplePdf } from './pdf-fixture';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

/** Rows of cells at fixed x positions, top-down. */
const table = (rows: (string | null)[][], xs: number[], top = 800): PdfLine[] =>
  rows.flatMap((r, i) => r.map((t, j) => (t === null ? null : ([xs[j]!, top - i * 14, t] as PdfLine))).filter((x): x is PdfLine => x !== null));

describe('Dutch amounts and dates', () => {
  it('reads amounts with thousands separators, signs and euro signs, not dates or percentages', () => {
    const c = (s: string) => amountsIn(s).map((a) => a.cents);
    expect(c('Saldo per 1 januari 2025 € 1.234,56')).toEqual([123_456]);
    expect(c('Saldo 31-12-2025  -12,30')).toEqual([-1_230]);
    expect(c('Af 12,30-')).toEqual([-1_230]);
    expect(c('Rente 1,25% over € 1.000')).toEqual([100_000]);
    expect(c('WOZ-waarde € 312.000')).toEqual([31_200_000]);
    expect(dateIn('Behandeld op 3 maart 2025')).toBe('2025-03-03');
    expect(dateIn('03-11-2025')).toBe('2025-11-03');
  });
});

describe('reading documents locally', () => {
  it('bank: balance on 1 January and 31 December and interest, per IBAN', async () => {
    const pdf = simplePdf([
      'Rabobank Jaaroverzicht 2025',
      'Rekening NL01 RABO 0123 4567 89  Betaalrekening',
      'Saldo per 1 januari 2025   € 2.345,67',
      'Saldo per 31 december 2025   € 3.100,00',
      'Rekening NL05RABO0987654321 Spaarrekening',
      'Beginsaldo   € 10.000,00',
      'Eindsaldo   € 10.150,00',
      'Rentepercentage 1,50%',
      'Ontvangen rente   € 150,00',
    ]);
    const t = await pdfText(pdf);
    const r = recognize('bank', t.lines, 2025);
    expect(r.recognized).toMatchObject({
      type: 'bank',
      accounts: [
        { iban: 'NL01RABO0123456789', saldoBegin: { cents: 234_567, page: 1 }, saldoEind: { cents: 310_000 }, rente: null },
        { iban: 'NL05RABO0987654321', saldoBegin: { cents: 1_000_000 }, saldoEind: { cents: 1_015_000 }, rente: { cents: 15_000 } },
      ],
    });
    expect(r.warnings).toEqual([]);
  });

  it('bank: a table with columns 1 januari and 31 december', async () => {
    const pdf = makePdf([
      [
        [50, 800, 'Jaaroverzicht 2025 Knab'],
        ...table(
          [
            ['Rekening', '1 januari 2025', '31 december 2025'],
            ['NL02KNAB0123456789', '€ 512,10', '€ 1.020,00'],
          ],
          [50, 300, 450],
          770,
        ),
      ],
    ]);
    const r = recognize('bank', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized).toMatchObject({ type: 'bank', accounts: [{ iban: 'NL02KNAB0123456789', saldoBegin: { cents: 51_210 }, saldoEind: { cents: 102_000 } }] });
  });

  it('jaaropgave: fiscal wage, wage tax and employer', async () => {
    const pdf = simplePdf(['Jaaropgave 2025', 'Naam werkgever: BConnect Live Chat B.V.', 'Loonheffingennummer 123456789L01', 'Loon voor de loonbelasting/volksverzekeringen   € 48.250,00', 'Ingehouden loonbelasting/premie volksverzekeringen   € 14.211,00', 'Verrekende arbeidskorting   € 5.599,00', 'Loon Zvw  € 48.250,00']);
    const r = recognize('loon', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized).toMatchObject({ type: 'loon', werkgever: 'BConnect Live Chat B.V.', loon: { cents: 4_825_000 }, loonheffing: { cents: 1_421_100 }, arbeidskorting: { cents: 559_900 }, loonZvw: { cents: 4_825_000 } });
  });

  it('broker: portfolio value, dividend and dividend tax', async () => {
    const pdf = simplePdf(['DEGIRO Jaaroverzicht 2025', 'Waarde portefeuille per 1 januari 2025   € 18.400,25', 'Waarde portefeuille per 31 december 2025   € 21.003,00', 'Dividend   € 312,40', 'Dividendbelasting   € -46,86', 'Bronbelasting   € -12,00']);
    const r = recognize('belegging', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized).toMatchObject({ type: 'belegging', waardeBegin: { cents: 1_840_025 }, waardeEind: { cents: 2_100_300 }, dividend: { cents: 31_240 }, dividendbelasting: { cents: -4_686 }, bronbelasting: { cents: -1_200 } });
  });

  it('declaratieoverzicht: lines with columns, the non-reimbursed part as proposal', async () => {
    const xs = [40, 110, 260, 360, 430, 500];
    const pdf = makePdf([
      [
        [40, 810, 'Zilveren Kruis  Declaratieoverzicht 2025'],
        ...table(
          [
            ['Datum', 'Zorgverlener', 'Gedeclareerd', 'Vergoed', 'Eigen risico', 'Niet vergoed'],
            ['12-02-2025', 'Tandartspraktijk Smile', '€ 240,00', '€ 0,00', '€ 0,00', '€ 240,00'],
            ['03-03-2025', 'Apotheek De Brink', '€ 85,00', '€ 0,00', '€ 85,00', '€ 85,00'],
            ['20-06-2025', 'Fysio Assen', '€ 120,00', '€ 120,00', null, null],
            ['Totaal', null, '€ 445,00', '€ 120,00', '€ 85,00', '€ 325,00'],
          ],
          xs,
          780,
        ),
      ],
    ]);
    const r = recognize('zorg', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized.type).toBe('zorg');
    if (r.recognized.type !== 'zorg') return;
    expect(r.recognized.verzekeraar).toBe('Zilveren Kruis');
    expect(r.recognized.kolommen).toBe(true);
    expect(r.recognized.regels.map((x) => [x.datum, x.zorgverlener, x.gedeclareerd, x.vergoed, x.eigenRisico, x.nietVergoed, x.voorstel])).toEqual([
      ['2025-02-12', 'Tandartspraktijk Smile', 24_000, 0, 0, 24_000, 24_000],
      ['2025-03-03', 'Apotheek De Brink', 8_500, 0, 8_500, 8_500, 0],
      ['2025-06-20', 'Fysio Assen', 12_000, 12_000, null, null, 0],
    ]);
  });

  it('declaratieoverzicht as CSV', () => {
    const csv = Buffer.from('Datum;Zorgverlener;Declaratiebedrag;Vergoed;Eigen risico\n12-02-2025;Tandarts;240.00;0.00;0.00\n03-03-2025;Apotheek;85,00;0,00;85,00\n');
    const r = recognize('zorg', csvText(csv).lines, 2025);
    expect(r.recognized.type === 'zorg' && r.recognized.regels.map((x) => x.voorstel)).toEqual([24_000, 0]);
  });

  it('vooraf ingevulde gegevens: posts per section', async () => {
    const pdf = simplePdf(['Overzicht vooraf ingevulde gegevens aangifte 2025', 'Inkomsten uit loon', 'BConnect Live Chat B.V.  Loon  € 48.250', 'Ingehouden loonheffing  € 14.211', 'Bankrekeningen', 'NL01RABO0123456789  Saldo 1 januari 2025  € 2.345']);
    const r = recognize('belastingdienst', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized).toMatchObject({ type: 'via' });
    if (r.recognized.type !== 'via') return;
    expect(r.recognized.posten.map((p) => [p.key, p.cents])).toEqual([
      ['loon', 4_825_000],
      ['loonheffing', 1_421_100],
      ['bank', 234_500],
    ]);
  });

  it('Rabobank: C/D after the amount, accounts named after the IBAN', async () => {
    const pdf = simplePdf(['Financieel Jaaroverzicht 2025', 'NL83 RABO 0369 4302 39 EUR Rabo BasisRekening', 'Saldo 01-01-2025  2.634,85  C', 'Saldo 31-12-2025  1.340,05  D', 'Door u ontvangen rente in 2025  0,00', 'Door u betaalde rente in 2025  107,69', 'NL09 RABO 3162 1360 67 EUR Rabo SpaarRekening', 'Saldo 01-01-2025  0,00  C', 'Saldo 31-12-2025  144,00  C', 'Door u ontvangen rente in 2025  0,68']);
    const r = recognize('bank', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized).toMatchObject({
      accounts: [
        { iban: 'NL83RABO0369430239', naam: 'Rabo BasisRekening', saldoBegin: { cents: 263_485 }, saldoEind: { cents: -134_005 }, rente: { cents: 0 } },
        { iban: 'NL09RABO3162136067', naam: 'Rabo SpaarRekening', saldoBegin: { cents: 0 }, saldoEind: { cents: 14_400 }, rente: { cents: 68 } },
      ],
    });
  });

  it('Knab: an account with only an account number, balances in columns', async () => {
    const page = (iban: string, type: string, b: string, e: string): PdfLine[] => [
      [250, 700, iban.startsWith('NL') ? 'IBAN:' : 'Rekeningnummer:'], [374, 700, iban], [250, 686, 'Type rekening:'], [374, 686, type],
      [53, 620, 'Bezittingen en schulden'], [352, 590, '01-01-2025'], [459, 590, '31-12-2025'], [62, 570, 'Saldo:'], [376, 570, b], [480, 570, e],
      [62, 520, 'Ontvangen creditrente:'], [484, 520, '€ 0,00'],
    ];
    const r = recognize('bank', (await pdfText(makePdf([page('NL92 KNAB 0775929573', 'Betaalrekening', '€ 0,08', '€ -1,00'), page('36829916', 'Flexibele Spaarrekening', '€ 0,00', '€ 0,00')]))).lines, 2025);
    expect(r.recognized).toMatchObject({
      accounts: [
        { iban: 'NL92KNAB0775929573', naam: 'Betaalrekening', saldoBegin: { cents: 8 }, saldoEind: { cents: -100 } },
        { iban: null, rekeningnummer: '36829916', naam: 'Flexibele Spaarrekening', saldoBegin: { cents: 0 } },
      ],
    });
  });

  it('declaratieoverzicht printed sideways, headers over two lines, provider per claim, totals', async () => {
    // Menzis layout: landscape, one claim block per provider, "Eigen" above "risico".
    const at = (row: number, col: number, t: string): PdfLine => [80 + row * 10, col, t, true];
    const pdf = makePdf([
      [[20, 100, 'Eigen risico', true], [20, 160, 'Eigen bijdrage', true], [20, 230, 'Uitbetaald', true], [30, 100, '€ 385,00', true], [30, 160, '€ 7,65', true], [30, 230, '€ 1.000,00', true], [40, 100, 'Mijn Menzis', true]],
      [
        at(0, 13, 'Declaratiedatum'), at(0, 61, 'Gedeclareerd door'), at(1, 13, '14-03-2025'), at(1, 61, 'Hersencentrum'),
        at(3, 666, 'Eigen'), at(3, 711, 'Eigen'),
        at(3.5, 18, 'Behandeldatum'), at(3.5, 77, 'Soort zorg'), at(3.5, 166, 'Omschrijving'), at(3.5, 469, 'Behandelaar'), at(3.5, 559, 'Status'), at(3.5, 742, 'Uitbetaald'),
        at(4, 666, 'risico'), at(4, 703, 'bijdrage'),
        at(6, 18, '07-01-2025'), at(6, 166, 'Ambulant'), at(6, 280, 'Behandeling 45 minuten'), at(6, 469, 'Hersencentrum'), at(6, 559, 'Geen vergoeding'), at(6, 658, '€ 151,23'), at(6, 710, '€ 0,00'), at(6, 748, '€ 151,23'),
        at(8, 18, '22-04-2025'), at(8, 77, 'Overige zorg'), at(8, 166, 'Spoedeisende hulp'), at(8, 469, 'Buitenland'), at(8, 559, 'Afgewezen'), at(8, 665, '€ 0,00'), at(8, 710, '€ 0,00'), at(8, 755, '€ 0,00'),
        at(10, 625, 'Total'), at(10, 658, '€ 151,23'), at(10, 710, '€ 0,00'), at(10, 748, '€ 151,23'),
      ],
    ]);
    const r = recognize('zorg', (await pdfText(pdf)).lines, 2025);
    expect(r.recognized).toMatchObject({ type: 'zorg', verzekeraar: 'Menzis', kolommen: true, eigenRisicoTotaal: { cents: 38_500 }, eigenBijdrageTotaal: { cents: 765 }, uitbetaaldTotaal: { cents: 100_000 } });
    if (r.recognized.type !== 'zorg') return;
    expect(r.recognized.regels.map((x) => [x.datum, x.zorgverlener, x.vergoed, x.eigenRisico, x.status, x.voorstel])).toEqual([
      ['2025-01-07', 'Hersencentrum', 15_123, 15_123, 'Geen vergoeding', 0],
      ['2025-04-22', 'Buitenland', 0, 0, 'Afgewezen', 0],
    ]);
  });

  it('warns about another year and unreadable files', async () => {
    const r = recognize('bank', (await pdfText(simplePdf(['Jaaroverzicht 2023', 'Saldo per 1 januari 2023 € 10,00']))).lines, 2025);
    expect(r.warnings[0]).toContain('over 2023');
    await expect(pdfText(Buffer.from('%PDF-1.4 kapot'))).rejects.toThrow('niet te lezen');
  });
});

describe('documents feed Voorinvullen', () => {
  it('reads uploads right away and turns them into proposals', async () => {
    const state = emptyState();
    const acc = (id: string, name: string, iban: string) => ({
      id,
      attributes: { name, type: 'asset', account_role: 'defaultAsset', liability_type: null, iban, active: true, current_balance: '0', current_balance_date: null, currency_code: 'EUR', opening_balance: null, opening_balance_date: null },
    });
    state.accounts = [acc('204', 'Rabo privé', 'NL01RABO0123456789')];
    const h = await harness(state, new Date('2026-10-20T10:00:00Z'));
    const up = (q: string, body: Buffer) => h.app.inject({ method: 'POST', url: `/api/ib/2025/documents?${q}`, headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: body });
    try {
      await h.send('PUT', '/api/ib/2025/inputs', { inkomen: { loon: [{ omschrijving: 'BConnect', bedrag: 0 }] } });
      const bank = await up('filename=rabo.pdf&kind=bank&sender=Rabobank', simplePdf(['Jaaroverzicht 2025', 'NL01 RABO 0123 4567 89', 'Saldo per 1 januari 2025 € 2.345,67', 'NL07RABO0000000007 Spaarrekening', 'Saldo per 1 januari 2025 € 500,00']));
      expect(bank.statusCode).toBe(201);
      expect(bank.json().extract).toMatchObject({ status: 'ok' });
      await up('filename=jaaropgave.pdf&kind=loon&sender=BConnect', simplePdf(['Jaaropgave 2025', 'Werkgever: BConnect Live Chat B.V.', 'Loon voor de loonbelasting/volksverzekeringen € 48.250,00', 'Ingehouden loonbelasting/premie volksverzekeringen € 14.211,00']));
      await up('filename=degiro.pdf&kind=belegging&sender=DEGIRO', simplePdf(['Jaaroverzicht 2025', 'Waarde portefeuille per 1 januari 2025 € 18.400,25', 'Dividend € 312,40', 'Dividendbelasting € -46,86']));
      const scan = await up('filename=foto.png&kind=zorg&sender=CZ', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
      expect(scan.json().extract).toMatchObject({ status: 'niet-ondersteund' });

      // One statement covers both accounts on it; the slot of the second one counts as present too.
      state.accounts.push(acc('205', 'Rabo spaar', 'NL07RABO0000000007'));
      const slots = (await h.get('/api/ib/2025/required')).json().slots;
      expect(slots.find((s: { key: string }) => s.key === 'bank:NL07RABO0000000007').status).toBe('aanwezig');
      state.accounts.pop();

      const p = (await h.get('/api/ib/2025/prefill')).json();
      expect(p.banks).toMatchObject([
        { id: '204', saldo: 234_567, saldoBron: 'document', bronDocument: 'rabo.pdf' },
        { name: 'Rabobank NL07RABO0000000007', saldo: 50_000, saldoBron: 'document' },
      ]);
      expect(p.documenten.unread).toMatchObject([{ filename: 'foto.png', status: 'niet-ondersteund' }]);
      expect(p.rubrieken.find((r: { key: string }) => r.key === 'loon').open.proposals).toBe(1);

      expect((await h.send('POST', '/api/ib/2025/prefill/apply', { what: 'bank-saldi' })).json().message).toContain('2 saldo');
      expect((await h.send('POST', '/api/ib/2025/prefill/apply', { what: 'loon-documenten' })).json().message).toContain('1 jaaropgave');
      expect((await h.send('POST', '/api/ib/2025/prefill/apply', { what: 'beleggingen-documenten' })).json().message).toContain('dividend € 312,40');
      const inputs = (await h.get('/api/ib/2025/inputs')).json().inputs;
      expect(inputs.inkomen.loon).toEqual([{ omschrijving: 'BConnect', bedrag: 48_250, loonheffing: 14_211 }]);
      expect(inputs.dividend).toEqual({ extraBruto: 312.4, extraBelasting: 46.86 });
      const assets = (await h.get('/api/ib/2025/assets')).json().assets as { kind: string; description: string; amountCents?: number; amount_cents?: number }[];
      expect(assets.map((a) => [a.kind, a.description])).toEqual(expect.arrayContaining([['bank', 'Rabo privé'], ['bank', 'Rabobank NL07RABO0000000007'], ['overig', 'DEGIRO']]));

      // Check against the vooraf ingevulde gegevens: loon matches, the bank balance does not.
      const via = await up('filename=via.pdf&kind=belastingdienst&sender=Belastingdienst', simplePdf(['Overzicht vooraf ingevulde gegevens 2025', 'Loon', 'BConnect Live Chat B.V.  € 48.250', 'Ingehouden loonheffing  € 14.211', 'Bankrekeningen', 'NL01RABO0123456789  € 2.000']));
      expect(via.json().extract.result.recognized.type).toBe('via');
      expect((await h.get(`/api/ib/2025/required`)).json().slots.find((s: { key: string }) => s.key === 'belastingdienst:via').status).toBe('aanwezig');
      const calc = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      const viaChecks = calc.checklist.filter((c: { tekst: string }) => c.tekst.startsWith('Vooraf ingevulde'));
      expect(viaChecks).toHaveLength(1);
      expect(viaChecks[0].tekst).toContain('Banktegoeden op 1-1-2025: vooraf ingevuld € 2.000,00, in de app € 2.845,67');
      expect(viaChecks[0].tekst).not.toContain('Loon:');

      // Changing the kind reads the document again with the other recognizer.
      const id = bank.json().document.id;
      await h.send('PUT', `/api/ib/documents/${id}`, { kind: 'overig' });
      expect((await h.get(`/api/ib/documents/${id}/extract`)).json().extract.result.recognized.type).toBe('onbekend');
    } finally {
      await h.close();
    }
  });
});
