/**
 * Fiscal parameters per tax year (Dutch income tax, IB). Amounts in cents, rates in percent.
 * Every value has a source; values marked provisional must be re-checked before filing.
 * Add a new year by copying the last one and checking every line against belastingdienst.nl.
 */

export interface ZorgDrempel {
  /** Up to and including this drempelinkomen (cents): fixed amount. */
  lowUpTo: number;
  lowAmount: number;
  /** Up to and including this drempelinkomen: midPct of drempelinkomen. */
  midUpTo: number;
  midPct: number;
  /** Above midUpTo: highBase + highPct of the part above midUpTo. */
  highBase: number;
  highPct: number;
}

export interface YearParams {
  year: number;
  giften: { drempelPct: number; drempelMin: number; maxPct: number };
  zorgkosten: { single: ZorgDrempel; partner: ZorgDrempel };
  box3: {
    bankPct: number;
    overigPct: number;
    schuldPct: number;
    heffingsvrijPerPersoon: number;
    schuldendrempelPerPersoon: number;
    tariefPct: number;
  };
  eigenWoning: {
    /** Brackets on WOZ value: up to and including `upTo` → pct of WOZ. */
    brackets: { upTo: number; pct: number }[];
    villaFrom: number;
    villaBase: number;
    villaPct: number;
    /** Aftrek wegens geen of geringe eigenwoningschuld (Hillen): share of the difference that is still deductible. */
    hillenPct: number;
  };
  /**
   * Lijfrente (art. 3.127 Wet IB 2001). Jaarruimte = pct × premiegrondslag − factorAMultiplier × factor A,
   * premiegrondslag = min(inkomen vorig jaar, aftoppingsgrens) − franchise. Reserveringsruimte = unused
   * jaarruimte of the previous `reserveringsJaren` years, usable up to `maxReserveringsruimte` per year.
   */
  lijfrente: {
    pct: number;
    franchise: number;
    aftoppingsgrens: number;
    factorAMultiplier: number;
    maxJaarruimte: number;
    maxReserveringsruimte: number;
    reserveringsJaren: number;
  };
  /** Winst uit onderneming: ondernemersaftrek (with urencriterium) and MKB-winstvrijstelling. Cents / percent. */
  ondernemer: {
    zelfstandigenaftrek: number;
    startersaftrek: number;
    mkbPct: number;
    /** Gemengde kosten (eten/drinken, representatie, congressen): niet-aftrekbaar deel = pct of the costs, or the costs up to the drempel. */
    gemengdPct: number;
    gemengdDrempel: number;
    /** Kleinschaligheidsinvesteringsaftrek: pct between min and upper1, flat up to upper2, flat − afbouwPct above upper2, 0 above upper3. */
    kia: { min: number; upper1: number; pct: number; flat: number; upper2: number; afbouwPct: number; upper3: number };
  };
  /** Human-readable list of values that are not final yet. Shown in the checklist. */
  provisional: string[];
  sources: string[];
}

const ZORG_2025_SINGLE: ZorgDrempel = { lowUpTo: 953_400, lowAmount: 16_400, midUpTo: 5_063_500, midPct: 1.65, highBase: 83_500, highPct: 5.75 };
const ZORG_2025_PARTNER: ZorgDrempel = { lowUpTo: 1_906_800, lowAmount: 32_800, midUpTo: 5_063_500, midPct: 1.65, highBase: 83_500, highPct: 5.75 };
const ZORG_2026_SINGLE: ZorgDrempel = { lowUpTo: 968_000, lowAmount: 16_600, midUpTo: 5_141_100, midPct: 1.65, highBase: 84_800, highPct: 5.75 };
const ZORG_2026_PARTNER: ZorgDrempel = { lowUpTo: 1_936_000, lowAmount: 33_200, midUpTo: 5_141_100, midPct: 1.65, highBase: 84_800, highPct: 5.75 };

const EW_LOW = [
  { upTo: 1_250_000, pct: 0 },
  { upTo: 2_500_000, pct: 0.1 },
  { upTo: 5_000_000, pct: 0.2 },
  { upTo: 7_500_000, pct: 0.25 },
];

export const PARAMS: Record<number, YearParams> = {
  2025: {
    year: 2025,
    giften: { drempelPct: 1, drempelMin: 6_000, maxPct: 10 },
    zorgkosten: { single: ZORG_2025_SINGLE, partner: ZORG_2025_PARTNER },
    box3: {
      bankPct: 1.37,
      overigPct: 5.88,
      schuldPct: 2.7,
      heffingsvrijPerPersoon: 5_768_400,
      schuldendrempelPerPersoon: 380_000,
      tariefPct: 36,
    },
    eigenWoning: {
      brackets: [...EW_LOW, { upTo: 133_000_000, pct: 0.35 }],
      villaFrom: 133_000_000,
      villaBase: 465_500,
      villaPct: 2.35,
      hillenPct: 76.67,
    },
    lijfrente: {
      pct: 30,
      franchise: 1_847_500,
      aftoppingsgrens: 13_780_000,
      factorAMultiplier: 6.27,
      maxJaarruimte: 3_579_750,
      maxReserveringsruimte: 4_210_800,
      reserveringsJaren: 10,
    },
    ondernemer: {
      zelfstandigenaftrek: 247_000,
      startersaftrek: 212_300,
      mkbPct: 12.7,
      gemengdPct: 20,
      gemengdDrempel: 570_000,
      kia: { min: 290_000, upper1: 7_060_200, pct: 28, flat: 1_976_900, upper2: 13_074_400, afbouwPct: 7.56, upper3: 39_223_000 },
    },
    provisional: [],
    sources: [
      'Box 3 2025: belastingdienst.nl › Hoe wordt het box 3-inkomen over 2025 berekend?',
      'Drempel zorgkosten 2025: belastingdienst.nl › Drempelbedrag specifieke zorgkosten 2025',
      'Eigenwoningforfait 2025: belastingdienst.nl › Eigenwoningforfait',
      'Giftenaftrek: drempel 1% (min. € 60), max. 10% van het drempelinkomen; periodieke giften volledig',
      'Hillen 2025: 76,67%',
      'Ondernemer 2025: zelfstandigenaftrek € 2.470, startersaftrek € 2.123, MKB-winstvrijstelling 12,7% (Rabobank, Zelfstandigenaftrek en startersaftrek, 2025/2026)',
      'Gemengde kosten 2025: 20% niet aftrekbaar, of de kosten tot de drempel van € 5.700 (Rendement, Gemengde kosten tot € 5.700 niet aftrekbaar in 2025)',
      'KIA 2025: 28% van € 2.901 tot € 70.602; € 19.769 tot € 130.744; daarboven € 19.769 − 7,56% van het meerdere tot € 392.230 (PwC, factsheet belastingtarieven 2025-2026)',
      'Lijfrente 2025: 30% van de premiegrondslag, franchise € 18.475, aftoppingsgrens € 137.800, 6,27 × factor A, max. jaarruimte € 35.797,50, max. reserveringsruimte € 42.108 over 10 jaar (Zwitserleven mini-update 2025; art. 3.127 Wet IB 2001)',
    ],
  },
  2026: {
    year: 2026,
    giften: { drempelPct: 1, drempelMin: 6_000, maxPct: 10 },
    zorgkosten: { single: ZORG_2026_SINGLE, partner: ZORG_2026_PARTNER },
    box3: {
      bankPct: 1.28,
      overigPct: 6.0,
      schuldPct: 2.7,
      heffingsvrijPerPersoon: 5_935_700,
      schuldendrempelPerPersoon: 380_000,
      tariefPct: 36,
    },
    eigenWoning: {
      brackets: [...EW_LOW, { upTo: 135_000_000, pct: 0.35 }],
      villaFrom: 135_000_000,
      villaBase: 472_500,
      villaPct: 2.35,
      hillenPct: 71.86,
    },
    lijfrente: {
      pct: 30,
      franchise: 1_917_200,
      aftoppingsgrens: 13_780_000,
      factorAMultiplier: 6.27,
      maxJaarruimte: 3_558_840,
      maxReserveringsruimte: 4_275_300,
      reserveringsJaren: 10,
    },
    ondernemer: {
      zelfstandigenaftrek: 120_000,
      startersaftrek: 212_300,
      mkbPct: 12.7,
      gemengdPct: 20,
      gemengdDrempel: 570_000,
      kia: { min: 290_000, upper1: 7_168_300, pct: 28, flat: 2_007_100, upper2: 13_274_600, afbouwPct: 7.56, upper3: 39_823_500 },
    },
    provisional: [
      'Box 3 2026: forfaitair rendement banktegoeden (1,28%) en schulden (2,70%) zijn voorlopig; definitief na afloop van het jaar.',
      'Hillen 2026: 71,86% (versnelde afbouw, Tweede Kamer dec. 2025); controleer of dit definitief is.',
      'Gemengde kosten 2026: drempel voorlopig op € 5.700 (bedrag 2025); het geïndexeerde bedrag voor 2026 is nog niet gecontroleerd.',
    ],
    sources: [
      'Box 3 2026: belastingdienst.nl / MKB Servicedesk (stand okt. 2026)',
      'Drempel zorgkosten 2026: belastingdienst.nl › Drempelbedrag specifieke zorgkosten 2026',
      'Eigenwoningforfait 2026: belastingdienst.nl › Eigenwoningforfait',
      'Giftenaftrek: drempel 1% (min. € 60), max. 10% van het drempelinkomen; periodieke giften volledig',
      'Ondernemer 2026: zelfstandigenaftrek € 1.200, startersaftrek € 2.123, MKB-winstvrijstelling 12,7% (Rabobank, Zelfstandigenaftrek en startersaftrek, 2025/2026)',
      'KIA 2026: 28% van € 2.901 tot € 71.683; € 20.071 tot € 132.746; daarboven € 20.071 − 7,56% van het meerdere tot € 398.235 (PwC, factsheet belastingtarieven 2025-2026)',
      'Lijfrente 2026: 30%, franchise € 19.172, aftoppingsgrens € 137.800 (max. premiegrondslag € 118.628), 6,27 × factor A, max. jaarruimte € 35.589, max. reserveringsruimte € 42.753 (Belastingdienst, Overzicht cijfers leven 2026, 18-12-2025)',
    ],
  },
};

export function paramsFor(year: number): YearParams {
  const p = PARAMS[year];
  if (!p) throw new Error(`Geen fiscale parameters voor ${year}. Voeg ze toe in backend/src/ib/params.ts.`);
  return p;
}
