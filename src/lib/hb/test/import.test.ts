import { describe, expect, it } from 'vitest';
import { gaps, merge } from '../import/coverage';
import { parseAmount, parseBankFile } from '../import/parse';
import { markNew } from '../import/service';
import { harness } from './harness';
import { emptyState, split } from './mock-firefly';

const RABO_HEAD = '"IBAN/BBAN","Munt","BIC","Volgnr","Datum","Rentedatum","Bedrag","Saldo na trn","Tegenrekening IBAN/BBAN","Naam tegenpartij","Naam uiteindelijke partij","Naam initiërende partij","BIC tegenpartij","Code","Batch ID","Transactiereferentie","Machtigingskenmerk","Incassant ID","Betalingskenmerk","Omschrijving-1","Omschrijving-2","Omschrijving-3"';
const rabo = (rows: [string, string, string, string, string, string][]) =>
  [RABO_HEAD, ...rows.map(([nr, date, amt, bal, iban, name], i) => `"NL83RABO0369430239","EUR","RABONL2U","${nr}","${date}","${date}","${amt}","${bal}","${iban}","${name}","","","","bg","","","","","","Omschrijving ${i}","",""`)].join('\n');

const camt = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>
<Stmt><Id>1</Id><Acct><Id><IBAN>NL92KNAB0775929573</IBAN></Id></Acct>
<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">100.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2025-01-01</Dt></Dt></Bal>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">55.50</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2025-01-31</Dt></Dt></Bal>
<Ntry><Amt Ccy="EUR">50.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2025-01-10</Dt></BookgDt>
<NtryDtls><TxDtls><RltdPties><Cdtr><Nm>KWF Kankerbestrijding</Nm></Cdtr><CdtrAcct><Id><IBAN>NL23INGB0000000001</IBAN></Id></CdtrAcct></RltdPties><RmtInf><Ustrd>Gift januari &amp; dank</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">5.50</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2025-01-20</Dt></BookgDt>
<NtryDtls><TxDtls><RltdPties><Dbtr><Nm>J. Jansen</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Tikkie</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

describe('reading bank files', () => {
  it('amounts in all the shapes banks use', () => {
    expect([parseAmount('+1.234,56'), parseAmount('-12,50'), parseAmount('12.50'), parseAmount('12,50-'), parseAmount('€ 3,00'), parseAmount('x')]).toEqual([123_456, -1_250, 1_250, -1_250, 300, null]);
  });

  it('CAMT.053: entries, counterparties, balances', () => {
    const p = parseBankFile('knab.xml', Buffer.from(camt));
    expect(p.format).toBe('camt053');
    expect(p.statements).toHaveLength(1);
    const s = p.statements[0]!;
    expect(s).toMatchObject({ iban: 'NL92KNAB0775929573', opening: { date: '2025-01-01', cents: 10_000 }, closing: { date: '2025-01-31', cents: 5_550 } });
    expect(s.txs).toEqual([
      { date: '2025-01-10', cents: -5_000, counterparty: 'KWF Kankerbestrijding', counterpartyIban: 'NL23INGB0000000001', description: 'Gift januari & dank', balanceAfter: null },
      { date: '2025-01-20', cents: 550, counterparty: 'J. Jansen', counterpartyIban: null, description: 'Tikkie', balanceAfter: null },
    ]);
  });

  it('Rabobank CSV with balance after each transaction', () => {
    const p = parseBankFile('rabo.csv', Buffer.from(rabo([['1', '2025-01-02', '-12,50', '+987,50', 'NL23INGB0000000001', 'Albert Heijn'], ['2', '2025-01-03', '+1.000,00', '+1.987,50', '', 'Werkgever BV']])));
    expect(p.format).toBe('rabobank');
    expect(p.statements[0]).toMatchObject({ iban: 'NL83RABO0369430239', opening: { date: '2025-01-02', cents: 100_000 }, closing: { cents: 198_750 } });
    expect(p.statements[0]!.txs.map((t) => [t.cents, t.counterparty, t.counterpartyIban])).toEqual([
      [-1_250, 'Albert Heijn', 'NL23INGB0000000001'],
      [100_000, 'Werkgever BV', null],
    ]);
  });

  it('ING, Knab, ABN AMRO TAB and a generic CSV', () => {
    const ingCsv = '"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen";"Saldo na mutatie";"Tag"\n"20250105";"Apotheek";"NL00INGB0000000002";"NL11RABO0000000003";"BA";"Af";"8,23";"Betaalautomaat";"Pasvolgnr 1";"91,77";""\n"20250104";"Salaris";"NL00INGB0000000002";"";"OV";"Bij";"100,00";"Overschrijving";"";"100,00";""';
    expect(parseBankFile('ing.csv', Buffer.from(ingCsv))).toMatchObject({ format: 'ing', statements: [{ iban: 'NL00INGB0000000002', opening: { date: '2025-01-04', cents: 0 }, txs: [{ cents: -823, counterparty: 'Apotheek' }, { cents: 10_000 }] }] });

    const knabCsv = 'KNAB EXPORT;;;;\n"Rekeningnummer";"Transactiedatum";"Valutacode";"CreditDebet";"Bedrag";"Tegenrekeningnummer";"Tegenrekeninghouder";"Valutadatum";"Betaalwijze";"Omschrijving"\n"NL92KNAB0775929573";"10-01-2025";"EUR";"D";"50,00";"NL23INGB0000000001";"KWF";"10-01-2025";"Overboeking";"Gift"';
    expect(parseBankFile('knab.csv', Buffer.from(knabCsv))).toMatchObject({ format: 'knab', statements: [{ iban: 'NL92KNAB0775929573', txs: [{ date: '2025-01-10', cents: -5_000, counterparty: 'KWF', description: 'Gift' }] }] });

    const tab = '417164300\tEUR\t20250103\t100,00\t75,00\t20250103\t-25,00\t/TRTP/SEPA OVERBOEKING/IBAN/NL23INGB0000000001/BIC/INGBNL2A/NAME/Stichting Voedselbank/REMI/Gift/EREF/NOTPROVIDED\n417164300\tEUR\t20250104\t75,00\t70,00\t20250104\t-5,00\tBEA, Betaalpas                   Bakker Bart,PAS123 NR:X, 04.01.25/10:12';
    expect(parseBankFile('abn.TAB', Buffer.from(tab))).toMatchObject({
      format: 'abnamro',
      statements: [{ iban: null, rekeningnummer: '417164300', opening: { cents: 10_000 }, txs: [{ cents: -2_500, counterparty: 'Stichting Voedselbank', counterpartyIban: 'NL23INGB0000000001', description: 'Gift' }, { cents: -500 }] }],
    });

    const gen = 'Datum,Bedrag,Af/Bij,Naam tegenpartij,Omschrijving\n2025-02-01,"12,00",Af,Kapper,Knippen';
    expect(parseBankFile('x.csv', Buffer.from(gen))).toMatchObject({ format: 'csv', statements: [{ txs: [{ cents: -1_200, counterparty: 'Kapper', description: 'Knippen' }] }] });
    expect(() => parseBankFile('x.csv', Buffer.from('a,b\n1,2'))).toThrow('kopregel');
  });
});

describe('only new transactions', () => {
  const tx = (date: string, cents: number, iban: string | null = null) => ({ date, cents, counterparty: null, counterpartyIban: iban, description: '', balanceAfter: null });
  it('matches on amount within 3 days, each existing transaction once', () => {
    const file = [tx('2025-01-02', -300), tx('2025-01-02', -300), tx('2025-01-05', -1_250), tx('2025-01-20', 5_000)];
    const existing = [{ date: '2025-01-02', cents: -300, iban: null }, { date: '2025-01-07', cents: -1_250, iban: null }, { date: '2025-01-28', cents: 5_000, iban: null }];
    expect(markNew(file, existing)).toEqual([false, true, false, true]);
  });

  it('coverage ranges merge and show the gaps', () => {
    const r = merge([{ from: '2025-09-01', to: '2025-12-31' }, { from: '2026-01-01', to: '2026-03-31' }, { from: '2026-10-01', to: '9999-12-31' }]);
    expect(r).toEqual([{ from: '2025-09-01', to: '2026-03-31' }, { from: '2026-10-01', to: '9999-12-31' }]);
    expect(gaps(r, '2025-01-01', '2025-12-31')).toEqual([{ from: '2025-01-01', to: '2025-08-31' }]);
    expect(gaps(r, '2026-01-01', '2026-12-31')).toEqual([{ from: '2026-04-01', to: '2026-09-30' }]);
  });
});

describe('Transacties uploaden', () => {
  it('previews, adds only new ones from "vanaf", moves the opening balance, records coverage', async () => {
    const state = emptyState();
    state.accounts = [
      { id: '204', attributes: { name: 'Rabo privé', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL83RABO0369430239', active: true, current_balance: '500.00', current_balance_date: null, currency_code: 'EUR', opening_balance: '400.00', opening_balance_date: '2025-01-03T00:00:00+02:00' } },
    ];
    // Already in the ledger (from the bank link): the payment of 4 January.
    state.groups = [{ id: '1', transactions: [split({ transaction_journal_id: '11', date: '2025-01-04T00:00:00+02:00', amount: '20.00', source_id: '204', destination_iban: 'NL23INGB0000000001' })] }];
    const h = await harness(state, new Date('2026-10-20T10:00:00Z'));
    const up = (name: string, body: string) => h.app.inject({ method: 'POST', url: `/api/import/preview?filename=${name}`, headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from(body) });
    try {
      const file = rabo([
        ['1', '2024-12-30', '-5,00', '+995,00', '', 'Bakker'],
        ['2', '2025-01-02', '-12,50', '+982,50', 'NL23INGB0000000001', 'Albert Heijn'],
        ['3', '2025-01-04', '-20,00', '+962,50', 'NL23INGB0000000001', 'Albert Heijn'],
        ['4', '2025-01-05', '-30,00', '+932,50', 'NL09RABO3162136067', 'Eigen spaar'],
      ]);
      const pre = await up('rabo.csv', file);
      expect(pre.statusCode).toBe(200);
      const p = pre.json();
      expect(p.format).toBe('Rabobank CSV');
      expect(p.accounts).toMatchObject([{ accountId: '204', accountName: 'Rabo privé', from: '2024-12-30', to: '2025-01-05', count: 4, newDates: ['2024-12-30', '2025-01-02', '2025-01-05'] }]);

      const c = await h.send('POST', `/api/import/${p.id}/commit`, { vanaf: '2025-01-01', accounts: [{ key: 0, accountId: '204' }] });
      expect(c.statusCode).toBe(200);
      expect(c.json().results[0]).toMatchObject({ added: 2, skippedExisting: 1, skippedBefore: 1, opening: { from: '2025-01-03', to: '2024-12-31', oldCents: 40_000, newCents: 41_250 } });
      expect(c.json().message).toContain('2 nieuwe');
      // The bank says 995 + (−5)… the file's own balance at 1 January was 995,00: the app warns about the difference.
      expect(c.json().results[0].balanceWarning).toContain('€ 995,00');
      const created = state.groups.filter((g) => g.transactions[0]!.notes?.includes('rabo.csv'));
      expect(created.map((g) => [g.transactions[0]!.date.slice(0, 10), g.transactions[0]!.amount, g.transactions[0]!.destination_name])).toEqual([
        ['2025-01-02', '12.50', 'Albert Heijn'],
        ['2025-01-05', '30.00', 'Eigen spaar'],
      ]);
      expect(state.puts.at(-1)).toMatchObject({ path: '/accounts/204', body: { opening_balance: '412.50', opening_balance_date: '2024-12-31' } });
      const cov = (await h.get('/api/accounts/204/coverage')).json();
      expect(cov.ranges[0]).toEqual({ from: '2025-01-01', to: '2025-01-05' });
      expect(cov.ledgerStart).toBe('2025-01-01');

      // The IB module sees which part of 2025 is in the ledger now, and what is still missing.
      const pre25 = (await h.get('/api/ib/2025/prefill')).json();
      expect(pre25.banks[0]).toMatchObject({ id: '204', ontbreekt: [{ from: '2025-01-06', to: '2025-12-31' }] });
      const calc = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      expect(calc.checklist.some((x: { tekst: string }) => x.tekst.startsWith('Transacties van Rabo privé ontbreken over 6-1-2025 t/m 31-12-2025') && x.tekst.includes('Aangifte → Historie'))).toBe(true);

      // Uploading the same file again adds nothing.
      const again = (await up('rabo.csv', file)).json();
      expect(again.accounts[0].newDates).toEqual(['2024-12-30']);
      expect((await h.send('POST', `/api/import/${p.id}/commit`, { vanaf: '2025-01-01', accounts: [{ key: 0, accountId: '204' }] })).statusCode).toBe(404);

      // An account that is not in the ledger yet can be created from the file, with the bank's balance.
      const k = (await up('knab.xml', camt)).json();
      expect(k.accounts[0]).toMatchObject({ iban: 'NL92KNAB0775929573', accountId: null });
      const kc = (await h.send('POST', `/api/import/${k.id}/commit`, { vanaf: '2025-01-01', accounts: [{ key: 0, accountId: 'nieuw', name: 'Knab privé' }] })).json();
      expect(kc.results[0]).toMatchObject({ created: true, added: 2, accountName: 'Knab privé' });
      const knab = state.accounts.find((a) => a.attributes.name === 'Knab privé')!;
      expect(knab.attributes).toMatchObject({ iban: 'NL92KNAB0775929573', opening_balance: '100.00' });
    } finally {
      await h.close();
    }
  });
});

describe('bank file inside the tax return', () => {
  it('feeds the history only: candidates, coverage and the balance on 1 January, nothing in the ledger', async () => {
    const state = emptyState();
    state.accounts = [
      { id: '204', attributes: { name: 'Rabo privé', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL83RABO0369430239', active: true, current_balance: '500.00', current_balance_date: null, currency_code: 'EUR', opening_balance: '400.00', opening_balance_date: '2026-09-30T00:00:00+02:00' } },
    ];
    const h = await harness(state, new Date('2026-10-20T10:00:00Z'));
    try {
      const file = rabo([
        ['1', '2024-12-30', '-5,00', '+2.629,85', '', 'Bakker'],
        ['2', '2025-01-10', '-50,00', '+2.579,85', 'NL23INGB0000000001', 'KWF Kankerbestrijding'],
        ['3', '2025-03-03', '-64,20', '+2.515,65', '', 'Apotheek De Pijp'],
        ['4', '2025-06-01', '-30,00', '+2.485,65', '', 'Albert Heijn'],
        ['5', '2025-12-31', '-1,00', '+2.484,65', '', 'Bank'],
      ]).replace('Omschrijving 1', 'Gift januari');
      const before = state.groups.length;
      const r = await h.app.inject({ method: 'POST', url: '/api/ib/2025/history/bankfile?filename=rabo-2025.csv', headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from(file) });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ format: 'Rabobank CSV', accounts: [{ account: 'Rabo privé', transacties: 4, saldo1jan: 262_985 }] });
      expect(state.groups.length).toBe(before);
      const items = (await h.get('/api/ib/2025/history')).json().items as { counterparty: string; suggested_tag: string }[];
      expect(items.map((i) => [i.counterparty, i.suggested_tag])).toEqual(expect.arrayContaining([['KWF Kankerbestrijding', 'ib-gift'], ['Apotheek De Pijp', 'ib-zorgkosten']]));
      expect(items.some((i) => i.counterparty === 'Albert Heijn')).toBe(false);
      const pre = (await h.get('/api/ib/2025/prefill')).json();
      expect(pre.banks[0]).toMatchObject({ id: '204', saldo: 262_985, saldoBron: 'bankbestand' });
      expect(pre.banks[0].ontbreekt).toBeUndefined();
      // Uploading it again adds no new items.
      const again = await h.app.inject({ method: 'POST', url: '/api/ib/2025/history/bankfile?filename=rabo-2025.csv', headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from(file) });
      expect(again.json().added).toBe(0);
    } finally {
      await h.close();
    }
  });
});
