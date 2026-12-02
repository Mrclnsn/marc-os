import { describe, expect, it } from 'vitest';
import { itemKey, type TaggedItem } from '../ib/collect';
import type { ZorgRegel } from '../ib/extract/recognize';
import { analyseZorg, applyZorg } from '../ib/zorg';

const pay = (id: number, date: string, cents: number, counterparty: string): TaggedItem => ({ journalId: id, source: 'firefly', date, type: cents > 0 ? 'withdrawal' : 'deposit', description: counterparty, counterparty, cents });
const regel = (datum: string, zorgverlener: string, gedeclareerd: number, vergoed: number, eigenRisico = 0): ZorgRegel => ({
  datum, zorgverlener, omschrijving: null, gedeclareerd, vergoed, eigenRisico, eigenBijdrage: null, nietVergoed: null, voorstel: Math.max(0, gedeclareerd - vergoed - eigenRisico), page: 1, text: '',
});

describe('zorgkosten without double counting', () => {
  const items = () => [
    pay(1, '2025-01-28', 14_250, 'Zilveren Kruis Zorgverzekeringen'), // premium
    pay(2, '2025-02-20', 24_000, 'Tandartspraktijk Smile'), // claimed, not reimbursed
    pay(3, '2025-04-02', 6_000, 'Fysio Assen'), // claimed, reimbursed
    pay(4, '2025-05-10', 3_500, 'Opticien Zicht'), // invoice uploaded
    pay(5, '2025-06-01', 1_800, 'Huisarts De Wijk'), // nothing
    pay(6, '2025-07-01', 2_400, 'NS'), // reiskosten, Marc says it counts
  ];
  const docs = {
    zorg: [{ documentId: 7, sender: 'Zilveren Kruis', filename: 'declaraties.pdf', verzekeraar: 'Zilveren Kruis', kolommen: true, regels: [regel('2025-02-12', 'Tandartspraktijk Smile', 24_000, 0), regel('2025-03-20', 'Fysio Assen', 6_000, 6_000), regel('2025-08-01', 'Apotheek', 8_500, 0, 8_500)] }],
    facturen: [{ documentId: 9, filename: 'bril.pdf', itemKey: 'j4', totaal: { cents: 3_500, page: 1, text: 'Totaal € 35,00' } }],
  };

  it('links bank payments to declaratie lines, insurer payments and invoices', () => {
    const explicit = new Map([['j6', { counts: true, note: 'reiskosten ziekenbezoek, berekening in de map' }]]);
    const a = analyseZorg(items(), docs, itemKey, new Set(explicit.keys()));
    expect(Object.fromEntries(Object.entries(a.bank).map(([k, v]) => [k, v.status]))).toEqual({ j1: 'verzekeraar', j2: 'declaratie', j3: 'declaratie', j4: 'factuur', j5: 'factuur-nodig', j6: 'factuur-nodig' });
    expect(a.bank.j4!.factuur).toMatchObject({ klopt: true });
    expect(a.factuurNodig).toBe(1);
    expect(a.zonderBewijs).toBe(1);

    const out = applyZorg(items(), a, itemKey, explicit);
    const counting = out.filter((i) => i.counts !== false).map((i) => [itemKey(i), i.cents]);
    // The tandarts counts once, via the declaratie; fysio was reimbursed; eigen risico never counts.
    expect(counting).toEqual([
      ['d7.0', 24_000],
      ['j4', 3_500],
      ['j6', 2_400],
    ]);
    expect(out.find((i) => itemKey(i) === 'j2')!.note).toContain('declaratieoverzicht');
  });

  it('a declaratie line can be switched off, a bank match never counts twice', () => {
    const explicit = new Map([
      ['d7.0', { counts: false, note: 'cosmetisch' }],
      ['j2', { counts: true, note: null }],
    ]);
    const a = analyseZorg(items(), docs, itemKey, new Set(explicit.keys()));
    const out = applyZorg(items(), a, itemKey, explicit);
    expect(out.filter((i) => i.counts !== false).map(itemKey)).toEqual(['j4']);
  });
});
