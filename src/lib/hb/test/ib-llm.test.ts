import { writeFileSync } from 'node:fs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { importAnbi, resetAnbiCache } from '../ib/anbi';
import { type IbItem, parseIbAnswer, setIbLlmImplementation, verdictKey } from '../ib/ib-llm';
import { ibHint } from '../review/hints';
import { drainIbQueue } from '../review/service';
import { harness } from './harness';
import { emptyState, split } from './mock-firefly';

const ANBI = ['Naam;RSIN;Vestigingsplaats;Ingangsdatum;Einddatum', 'Vereniging De Zonnebloem;002000002;Breda;01-01-2008;', ...Array.from({ length: 10 }, (_, i) => `Stichting Vulling ${i};00300000${i};Utrecht;01-01-2020;`)].join('\n');
const KEY = 'sk-ant-test-0123456789abcdefghijklmnop';

/** A pretend model: decides on the meaning, not the words. */
const asked: IbItem[][] = [];
const model = async (items: IbItem[]) => {
  asked.push(items);
  return items.map((i) => {
    const t = `${i.tegenpartij} ${i.omschrijving}`.toLowerCase();
    if (/cadeaukaart|gift card/.test(t)) return { id: i.id, tag: null, reden: 'Aankoop van een cadeaukaart, geen gift.' };
    if (/zonnebloem|hulphond/.test(t)) return { id: i.id, tag: 'ib-gift', reden: 'Gift aan een goed doel.' };
    if (/menzis/.test(t)) return { id: i.id, tag: 'ib-zorgkosten', reden: 'Zorg.' };
    if (/tandarts/.test(t)) return { id: i.id, tag: 'ib-zorgkosten', reden: 'Tandartsbehandeling.' };
    return { id: i.id, tag: null, reden: 'Gewone uitgave.' };
  });
};

afterEach(() => setIbLlmImplementation(null));
afterAll(() => resetAnbiCache());

describe('IB recognition led by the language model', () => {
  it('keywords alone no longer make a gift card a gift', () => {
    const s = (d: string) => ibHint({ type: 'withdrawal', description: d, source_name: '', destination_name: 'Bol.com', notes: null });
    expect(s('Gift card 25 euro')).toBeNull();
    expect(ibHint({ type: 'withdrawal', description: 'Gift', source_name: '', destination_name: 'Stichting X', notes: null })).toBe('ib-gift');
    expect(parseIbAnswer('ok: {"posten":[{"id":1,"tag":"ib-gift","reden":"x"}]}')).toEqual([{ id: 1, tag: 'ib-gift', reden: 'x' }]);
    expect(verdictKey({ counterparty: 'Albert Heijn 1234', description: 'Pinbetaling 12-03 14:22', kind: 'uitgave' })).toBe(verdictKey({ counterparty: 'Albert Heijn 1234', description: 'Pinbetaling 14-05 09:01', kind: 'uitgave' }));
  });

  it('bank file in the return: the model decides, the facts go along, and verdicts are kept', async () => {
    const h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'));
    try {
      writeFileSync(h.ctx.config.ANTHROPIC_API_KEY_FILE, KEY);
      resetAnbiCache();
      await importAnbi(h.ctx, 'anbi.csv', Buffer.from(ANBI));
      setIbLlmImplementation(model);
      const head = '"IBAN/BBAN","Munt","BIC","Volgnr","Datum","Rentedatum","Bedrag","Saldo na trn","Tegenrekening IBAN/BBAN","Naam tegenpartij","Naam uiteindelijke partij","Naam initiërende partij","BIC tegenpartij","Code","Batch ID","Transactiereferentie","Machtigingskenmerk","Incassant ID","Betalingskenmerk","Omschrijving-1","Omschrijving-2","Omschrijving-3"';
      const row = (nr: number, date: string, amt: string, name: string, desc: string) => `"NL83RABO0369430239","EUR","RABONL2U","${nr}","${date}","${date}","${amt}","+0,00","","${name}","","","","bg","","","","","","${desc}","",""`;
      const csv = [
        head,
        row(1, '2025-02-01', '-25,00', 'Vereniging De Zonnebloem', 'Machtiging'),
        row(2, '2025-03-01', '-50,00', 'Bloemenhuis Flora', 'Gift verjaardag tante'),
        row(3, '2025-04-01', '-40,00', 'Stichting Hulphond Nederland', 'Bijdrage'),
        row(4, '2025-05-01', '-120,00', 'Menzis', 'Eigen risico'),
        row(5, '2025-05-02', '-12,00', 'Albert Heijn', 'Pinbetaling'),
      ].join('\n');
      const up = async () => (await h.app.inject({ method: 'POST', url: '/api/ib/2025/history/bankfile?filename=rabo.csv', headers: { ...h.headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from(csv) })).json();
      const r = await up();
      expect(asked).toHaveLength(1);
      // The facts of the fixed rules went along; no IBAN.
      const zb = asked[0]!.find((i) => i.tegenpartij.includes('Zonnebloem'))!;
      expect(zb.feiten).toContain('Staat in het ANBI-register als "Vereniging De Zonnebloem"');
      expect(asked[0]!.find((i) => i.tegenpartij === 'Stichting Hulphond Nederland')!.feiten).toContain('Niet gevonden in het ANBI-register');
      expect(JSON.stringify(asked[0])).not.toMatch(/NL83RABO/);

      const items = (await h.get('/api/ib/2025/history')).json().items as { counterparty: string; suggested_tag: string; reason: string; note: string | null }[];
      expect(items.map((i) => [i.counterparty, i.suggested_tag, i.reason])).toEqual([
        ['Vereniging De Zonnebloem', 'ib-gift', 'taalmodel'],
        ['Stichting Hulphond Nederland', 'ib-gift', 'taalmodel'],
      ]);
      expect(items[0]!.note).toBe('Gift aan een goed doel.');
      // The flowers the keyword rule ("gift") would have taken: rejected, with the model's reason. Menzis: never zorgkosten.
      expect(r.taalmodel).toMatchObject({ asked: 5, notJudged: 0, afgewezen: [{ counterparty: 'Bloemenhuis Flora', reden: 'Gewone uitgave.' }] });

      // The same file again: everything from the cache, no new question.
      await up();
      expect(asked).toHaveLength(1);
      // The checklist still warns about the gift to a non-ANBI.
      await h.ctx.db.prepare(`UPDATE history_item SET status = 'bevestigd', tag = suggested_tag WHERE year = 2025`).run();
      const calc = (await h.send('POST', '/api/ib/2025/calculate', {})).json();
      expect(JSON.stringify(calc.checklist)).toContain('Stichting Hulphond Nederland');
    } finally {
      asked.length = 0;
      await h.close();
    }
  });

  it('review queue: the model sets the IB tag, and a rejected pure IB item is dismissed', async () => {
    const state = emptyState();
    const g = (id: number, p: Parameters<typeof split>[0]) => ({ id: String(id), transactions: [split(p)] });
    state.groups = [
      g(1, { transaction_journal_id: '11', date: '2026-10-12T00:00:00+02:00', amount: '30', destination_name: 'Bol.com', description: 'Cadeaukaart', category_name: 'Vrije tijd' }),
      g(2, { transaction_journal_id: '12', date: '2026-10-13T00:00:00+02:00', amount: '80', destination_name: 'Tandartspraktijk Oost', description: 'Nota', category_name: 'Zorg' }),
    ];
    const h = await harness(state, new Date('2026-10-19T10:00:00Z'));
    try {
      writeFileSync(h.ctx.config.ANTHROPIC_API_KEY_FILE, KEY);
      setIbLlmImplementation(model);
      await h.ctx.db.prepare(`INSERT INTO review_item (group_id, journal_id, reason, suggested_tag, tx_date) VALUES (1, 11, 'ib_candidate', 'ib-gift', '2026-10-12'), (2, 12, 'ib_candidate', 'ib-zorgkosten', '2026-10-13')`).run();
      const first = (await h.get('/api/review/queue')).json();
      expect(first.items.map((i: { suggestion: { ibPending: boolean } }) => i.suggestion.ibPending)).toEqual([true, true]);
      await drainIbQueue();
      const second = (await h.get('/api/review/queue')).json();
      expect(second.items).toHaveLength(1);
      expect(second.items[0].suggestion).toMatchObject({ ibTag: 'ib-zorgkosten', ibNote: 'Taalmodel: Tandartsbehandeling.' });
      expect(await h.ctx.db.prepare(`SELECT status, resolved_via FROM review_item WHERE journal_id = 11`).get()).toEqual({ status: 'dismissed', resolved_via: 'taalmodel' });
    } finally {
      asked.length = 0;
      await h.close();
    }
  });
});
