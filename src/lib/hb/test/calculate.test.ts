import { describe, expect, it } from 'vitest';
import { IB_TAGS } from '../constants';
import { calculate, eigenwoningforfait, zorgDrempel } from '../ib/calculate';
import type { Collected } from '../ib/collect';
import { parseInputs } from '../ib/inputs';
import { paramsFor } from '../ib/params';

function data(over: Partial<Collected> = {}): Collected {
  return {
    year: 2025,
    ledgerStart: '2026-10-01',
    coverage: null,
    coverageComplete: false,
    tagged: Object.fromEntries(IB_TAGS.map((t) => [t, []])) as unknown as Collected['tagged'],
    balances: null,
    peildatum: '2025-01-01',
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

const p25 = paramsFor(2025);

describe('box 3 (2025, worked example)', () => {
  it('follows the Belastingdienst steps', () => {
    // bank 100.000, beleggingen 20.000, schuld 10.000, alleenstaand
    const r = calculate(
      p25,
      parseInputs({}),
      data({
        manualAssets: [
          { id: 1, kind: 'bank', description: 'Spaarrekening', amount_cents: 10_000_000, share_pct: 100, note: null },
          { id: 2, kind: 'overig', description: 'Beleggingen', amount_cents: 2_000_000, share_pct: 100, note: null },
          { id: 3, kind: 'schuld', description: 'Lening', amount_cents: 1_000_000, share_pct: 100, note: null },
        ],
      }),
    );
    const b = r.box3;
    expect(b.aftrekbareSchulden).toBe(620_000); // 10.000 − 3.800
    expect(b.rendementBank).toBe(137_000); // 1,37%
    expect(b.rendementOverig).toBe(117_600); // 5,88%
    expect(b.rendementSchulden).toBe(16_740); // 2,70% of 6.200
    expect(b.belastbaarRendement).toBe(237_860);
    expect(b.rendementsgrondslagEuro).toBe(113_800);
    expect(b.grondslagEuro).toBe(56_116); // − 57.684
    expect(b.aandeelPct).toBe(49.31);
    expect(b.voordeelEuro).toBe(1172); // 2.378,60 × 49,31% = 1.172,89 → down
    expect(b.belastingEuro).toBe(421); // 36% = 421,92 → down
  });

  it('applies shares, partner allowance and excludes the mortgage', () => {
    const r = calculate(
      p25,
      parseInputs({ fiscalPartner: true, box3: { rekeningen: { '204': { soort: 'bank', aandeel: 50 } } } }),
      data({
        balances: [
          { id: '204', name: 'Gezamenlijk', type: 'asset', role: 'sharedAsset', liabilityType: null, iban: null, cents: 2_000_000 },
          { id: '9', name: 'Knab', type: 'asset', role: 'savingAsset', liabilityType: null, iban: null, cents: 15_000_000 },
          { id: '50', name: 'Hypotheek', type: 'liabilities', role: null, liabilityType: 'mortgage', iban: null, cents: -25_000_000 },
        ],
      }),
    );
    expect(r.box3.bank).toBe(16_000_000); // 10.000 (50%) + 150.000
    expect(r.box3.schulden).toBe(0);
    expect(r.box3.heffingsvrijEuro).toBe(115_368);
    expect(r.box3.grondslagEuro).toBe(160_000 - 115_368);
  });

  it('is zero below the allowance', () => {
    const r = calculate(p25, parseInputs({}), data({ manualAssets: [{ id: 1, kind: 'bank', description: 'x', amount_cents: 3_000_000, share_pct: 100, note: null }] }));
    expect(r.box3.grondslagEuro).toBe(0);
    expect(r.box3.voordeelEuro).toBe(0);
    expect(r.box3.belastingEuro).toBe(0);
  });
});

describe('persoonsgebonden aftrek (2025)', () => {
  it('giften: 1% threshold (min € 60), 10% cap, periodic in full', () => {
    const r = calculate(
      p25,
      parseInputs({ drempelinkomen: 60_000, giften: { periodiek: 300, extraEenmalig: [{ omschrijving: 'Kerk', bedrag: 1000 }] } }),
      data(),
    );
    expect(r.giften.drempel).toBe(60_000); // € 600
    expect(r.giften.maximum).toBe(600_000);
    expect(r.giften.aftrekEenmalig).toBe(40_000);
    expect(r.giften.aftrekEuro).toBe(700);

    const low = calculate(p25, parseInputs({ drempelinkomen: 3_000, giften: { extraEenmalig: [{ omschrijving: 'x', bedrag: 100 }] } }), data());
    expect(low.giften.drempel).toBe(6_000); // minimum € 60
    expect(low.giften.aftrekEuro).toBe(40);
  });

  it('zorgkosten: threshold table', () => {
    const t = p25.zorgkosten.single;
    expect(zorgDrempel(t, 900_000)).toBe(16_400);
    expect(zorgDrempel(t, 4_000_000)).toBe(66_000); // 1,65%
    expect(zorgDrempel(t, 6_000_000)).toBe(83_500 + 53_849); // 835 + 5,75% × 9.365
    const r = calculate(p25, parseInputs({ drempelinkomen: 60_000, zorgkosten: { extra: [{ omschrijving: 'Tandarts', bedrag: 2500 }], vergoed: 500 } }), data());
    expect(r.zorgkosten.totaal).toBe(200_000);
    expect(r.zorgkosten.aftrekEuro).toBe(626); // 2.000 − 1.373,49
  });

  it('asks for the drempelinkomen instead of guessing', () => {
    const r = calculate(p25, parseInputs({ giften: { extraEenmalig: [{ omschrijving: 'x', bedrag: 100 }] } }), data());
    expect(r.giften.aftrekEuro).toBeNull();
    expect(r.totalen.persoonsgebondenAftrekEuro).toBeNull();
    expect(r.checklist.some((c) => c.status === 'todo' && c.tekst.includes('Drempelinkomen'))).toBe(true);
  });
});

describe('eigen woning (2025)', () => {
  it('forfait brackets and villa tax', () => {
    expect(eigenwoningforfait(p25.eigenWoning, 40_000_000)).toBe(140_000);
    expect(eigenwoningforfait(p25.eigenWoning, 6_000_000)).toBe(15_000);
    expect(eigenwoningforfait(p25.eigenWoning, 1_000_000)).toBe(0);
    expect(eigenwoningforfait(p25.eigenWoning, 150_000_000)).toBe(465_500 + 399_500);
  });
  it('deducts interest; applies Hillen when interest is below the forfait', () => {
    const big = calculate(p25, parseInputs({ eigenWoning: { heeftEigenWoning: true, wozWaarde: 400_000, renteJaaropgave: 3000 } }), data());
    expect(big.eigenWoning?.saldoEuro).toBe(-1600);
    const small = calculate(p25, parseInputs({ eigenWoning: { heeftEigenWoning: true, wozWaarde: 400_000, renteJaaropgave: 500 } }), data());
    expect(small.eigenWoning?.verschil).toBe(90_000);
    expect(small.eigenWoning?.hillenAftrek).toBe(69_000); // 76,67% of 900 = 690,03 → 690
    expect(small.eigenWoning?.saldoEuro).toBe(210);
  });
});

describe('comparison with the filed return', () => {
  it('flags differences beyond € 1', () => {
    const r = calculate(
      p25,
      parseInputs({ drempelinkomen: 60_000, giften: { extraEenmalig: [{ omschrijving: 'x', bedrag: 1000 }] }, vergelijking: { giftenAftrek: 400, box3Belasting: 5 } }),
      data(),
    );
    expect(r.vergelijking).toEqual([
      { post: 'Giftenaftrek', berekendEuro: 400, ingediendEuro: 400, verschilEuro: 0, ok: true },
      { post: 'Belasting box 3', berekendEuro: 0, ingediendEuro: 5, verschilEuro: -5, ok: false },
    ]);
  });

  it('lists every relevant line for the trial, filled in or not', () => {
    const r = calculate(
      p25,
      parseInputs({
        drempelinkomen: 60_000,
        eigenWoning: { heeftEigenWoning: true, wozWaarde: 400_000, renteJaaropgave: 3000 },
        vergelijking: { eigenWoningKosten: 3000, box3Banktegoeden: 12 },
      }),
      data({ manualAssets: [{ id: 1, kind: 'bank', description: 'Rabo', amount_cents: 1_234_56, share_pct: 100, note: null }] }),
    );
    const keys = r.proef.map((l) => l.key);
    expect(keys).toContain('eigenWoningForfait');
    expect(keys).toContain('hillenAftrek');
    expect(keys).not.toContain('lijfrenteAftrek'); // no premium, nothing filed
    expect(r.proef.find((l) => l.key === 'eigenWoningKosten')).toMatchObject({ berekendEuro: 3000, ingediendEuro: 3000, ok: true });
    expect(r.proef.find((l) => l.key === 'box3Banktegoeden')).toMatchObject({ berekendEuro: 1234, ingediendEuro: 12, ok: false });
    expect(r.proef.find((l) => l.key === 'giftenAftrek')).toMatchObject({ ingediendEuro: null, ok: null });
    expect(r.vergelijking).toHaveLength(2);
  });
});
