import { describe, expect, it } from 'vitest';
import { anbiKey, findAnbi, importAnbi, resetAnbiCache } from '../ib/anbi';
import { distinctive, providerMatch } from '../ib/recognize-ib';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

const ANBI = [
  'Naam;RSIN;Vestigingsplaats;Ingangsdatum;Einddatum',
  'Stichting KWF Kankerbestrijding;002000001;Amsterdam;01-01-2008;',
  'Vereniging De Zonnebloem;002000002;Breda;01-01-2008;',
  'Stichting Voedselbank Westerbork;002000003;Westerbork;01-03-2015;',
  'Stichting Oud Goed Doel;002000004;Assen;01-01-2010;31-12-2023',
  ...Array.from({ length: 10 }, (_, i) => `Stichting Vulling ${i};00300000${i};Utrecht;01-01-2020;`),
].join('\n');

describe('fixed recognition (no language model)', () => {
  it('normalizes ANBI names and finds them inside a bank counterparty', async () => {
    expect(anbiKey('Stichting KWF Kankerbestrijding')).toBe('kwf kankerbestrijding');
    expect(anbiKey('Vereniging De Zonnebloem')).toBe('zonnebloem');
    const h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'));
    try {
      resetAnbiCache();
      expect((await importAnbi(h.ctx, 'anbi.csv', Buffer.from(ANBI))).count).toBe(14);
      expect(await findAnbi(h.ctx, 'KWF KANKERBESTRIJDING AMSTERDAM', 2025)).toMatchObject({ name: 'Stichting KWF Kankerbestrijding', rsin: '002000001', active: true });
      expect(await findAnbi(h.ctx, 'Zonnebloem', 2025)).toMatchObject({ active: true });
      expect(await findAnbi(h.ctx, 'St. Voedselbank Westerbork', 2025)).toMatchObject({ place: 'Westerbork' });
      // Status ended before the year: not an ANBI in 2025.
      expect(await findAnbi(h.ctx, 'Stichting Oud Goed Doel', 2025)).toMatchObject({ active: false });
      expect(await findAnbi(h.ctx, 'Albert Heijn 1234', 2025)).toBeNull();
      expect((await h.get('/api/anbi?naam=KWF%20Kankerbestrijding&jaar=2025')).json()).toMatchObject({ status: { count: 14 }, hit: { active: true } });
    } finally {
      resetAnbiCache();
      await h.close();
    }
  });

  it('matches care providers on their distinctive words', () => {
    const p = distinctive('Maatschap Van Den Hombergh De Boer');
    expect(p).toEqual(['hombergh', 'boer']);
    expect(providerMatch(p, 'MAATSCHAP V D HOMBERGH DE BOER')).toBe(true);
    expect(providerMatch(distinctive('Hersencentrum'), 'Hersencentrum Mental Health')).toBe(true);
    expect(providerMatch(distinctive('APOTHEEK DE PIJP'), 'Apotheek Centrum')).toBe(false);
    expect(providerMatch(distinctive('Cooperatie Huisartsen'), 'Huisartsenpost')).toBe(false);
  });

  it('bank file in the return: ANBI, care provider, known party, and the list of what was not recognized', async () => {
    const state = emptyState();
    state.accounts = [{ id: '204', attributes: { name: 'Rabo privé', type: 'asset', account_role: 'defaultAsset', liability_type: null, iban: 'NL83RABO0369430239', active: true, current_balance: '0', current_balance_date: null, currency_code: 'EUR', opening_balance: '0', opening_balance_date: '2026-09-30T00:00:00+02:00' } }];
    const h = await harness(state, new Date('2026-10-20T10:00:00Z'));
    try {
      resetAnbiCache();
      await importAnbi(h.ctx, 'anbi.csv', Buffer.from(ANBI));
      // Declaratieoverzicht 2025 as CSV: Hersencentrum is a provider.
      const decl = Buffer.from('Datum;Zorgverlener;Declaratiebedrag;Vergoed;Eigen risico\n07-01-2025;Hersencentrum;151,23;0,00;151,23\n');
      const up = (url: string, name: string, body: Buffer) => h.app.inject({ method: 'POST', url: `${url}?filename=${name}${url.includes('documents') ? '&kind=zorg&sender=Menzis' : ''}`, headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: body });
      expect((await up('/api/ib/2025/documents', 'declaraties.csv', decl)).statusCode).toBe(201);
      const head = '"IBAN/BBAN","Munt","BIC","Volgnr","Datum","Rentedatum","Bedrag","Saldo na trn","Tegenrekening IBAN/BBAN","Naam tegenpartij","Naam uiteindelijke partij","Naam initiërende partij","BIC tegenpartij","Code","Batch ID","Transactiereferentie","Machtigingskenmerk","Incassant ID","Betalingskenmerk","Omschrijving-1","Omschrijving-2","Omschrijving-3"';
      const row = (nr: number, date: string, amt: string, name: string, desc: string) => `"NL83RABO0369430239","EUR","RABONL2U","${nr}","${date}","${date}","${amt}","+0,00","","${name}","","","","bg","","","","","","${desc}","",""`;
      const csv = [
        head,
        row(1, '2025-02-01', '-25,00', 'Vereniging De Zonnebloem', 'Machtiging'),
        row(2, '2025-02-10', '-151,23', 'HERSENCENTRUM MENTAL HEALTH', 'Factuur 123'),
        row(3, '2025-03-01', '-850,00', 'Florius', 'Termijn'),
        row(4, '2025-03-05', '-100,00', 'Brand New Day', 'Maandinleg'),
        row(5, '2025-04-01', '-40,00', 'Stichting Speeltuin Westerbork', 'Bijdrage'),
        row(6, '2025-05-01', '-40,00', 'Stichting Speeltuin Westerbork', 'Bijdrage'),
        row(7, '2025-05-02', '-12,00', 'Albert Heijn', 'Pinbetaling'),
      ].join('\n');
      const r = (await up('/api/ib/2025/history/bankfile', 'rabo.csv', Buffer.from(csv))).json();
      const items = (await h.get('/api/ib/2025/history')).json().items as { counterparty: string; suggested_tag: string; reason: string }[];
      expect(items.map((i) => [i.counterparty, i.suggested_tag, i.reason])).toEqual([
        ['Vereniging De Zonnebloem', 'ib-gift', 'anbi'],
        ['HERSENCENTRUM MENTAL HEALTH', 'ib-zorgkosten', 'zorgverlener'],
        ['Florius', 'ib-hypotheekrente', 'partij'],
        ['Brand New Day', 'ib-lijfrente', 'partij'],
      ]);
      // Not recognized: grouped per counterparty, biggest first.
      expect(r.unrecognized.groups.map((g: { label: string; count: number; cents: number }) => [g.label, g.count, g.cents])).toEqual([
        ['Stichting Speeltuin Westerbork', 2, 8_000],
        ['Albert Heijn', 1, 1_200],
      ]);
      const key = r.unrecognized.groups[0].key;
      expect((await h.send('POST', `/api/ib/2025/history/bankfile/${r.unrecognized.token}/add`, { groups: [{ key, tag: 'ib-gift' }] })).json()).toEqual({ added: 2 });
      const after = (await h.get('/api/ib/2025/history')).json().items as { counterparty: string; status: string; reason: string }[];
      expect(after.filter((i) => i.reason === 'handmatig').map((i) => i.status)).toEqual(['bevestigd', 'bevestigd']);

      // The checklist: a gift to an institution that is not in the ANBI register.
      const calc = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      expect(calc.checklist.find((c: { tekst: string }) => c.tekst.startsWith('Giften die niet in het ANBI-register staan')).tekst).toContain('Stichting Speeltuin Westerbork (€ 80,00)');
    } finally {
      resetAnbiCache();
      await h.close();
    }
  });

  it('a gift of last year that is missing now', async () => {
    const h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'));
    try {
      await h.ctx.db.prepare(`INSERT INTO history_item (year, ext_key, date, type, description, counterparty, account, amount_cents, suggested_tag, reason, status, tag) VALUES (2024, 'x1', '2024-05-01', 'withdrawal', 'Gift', 'KWF Kankerbestrijding', 'Rabo', 18000, 'ib-gift', 'trefwoord', 'bevestigd', 'ib-gift')`).run();
      const calc = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      expect(calc.checklist.some((c: { tekst: string }) => c.tekst.includes('Vorig jaar wel, dit jaar geen gift gevonden aan: KWF Kankerbestrijding (vorig jaar € 180,00)'))).toBe(true);
    } finally {
      await h.close();
    }
  });
});
