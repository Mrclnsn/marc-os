import { z } from 'zod';

/** Euro amount as entered (may have cents). Stored as given; converted to cents in the calculation. */
const euro = z.number().finite();
const euroMin0 = euro.min(0);
const line = z.object({ omschrijving: z.string().min(1).max(200), bedrag: euroMin0 });
/** A correction line: positive adds to the profit, negative lowers it. */
const signedLine = z.object({ omschrijving: z.string().min(1).max(200), bedrag: euro });

/**
 * Manual input per tax year: everything the bank data cannot tell.
 * All amounts in euros. Optional fields left out mean "not known yet" and show up in the checklist.
 */
export const TaxYearInputs = z.object({
  /** Whole year a fiscal partner. */
  fiscalPartner: z.boolean().default(false),
  /** Partner as the return asks it: none, the whole year, or part of the year (from/to). */
  partner: z
    .object({
      soort: z.enum(['geen', 'heel-jaar', 'deel']).default('geen'),
      vanaf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      tot: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      /** Partner's own income in box 1 (for the division of joint items); optional. */
      inkomen: euroMin0.nullable().default(null),
      /** How the joint items are divided: the share for the user in percent (100 = all to the user). */
      verdelingPct: z.number().min(0).max(100).default(100),
    })
    .default({ soort: 'geen', vanaf: null, tot: null, inkomen: null, verdelingPct: 100 }),
  /** Children born after the year minus 18 (for the IACK and the questions about children). */
  kinderen: z
    .array(
      z.object({
        naam: z.string().min(1).max(100),
        geboortedatum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        /** At least six months registered at the user's address in the year. */
        zesMaandenOpAdres: z.boolean().default(true),
        coOuderschap: z.boolean().default(false),
      }),
    )
    .default([]),
  /** Verzamelinkomen before persoonsgebonden aftrek (joint with a partner). Needed for giften and zorgkosten. */
  drempelinkomen: euroMin0.nullable().default(null),
  /** Reached AOW age on 1 January (only affects the zorgkosten increase, which is not calculated). */
  aowLeeftijd: z.boolean().default(false),

  /** Box 1 income, for the overview only (from annual statements / the business accounts). */
  inkomen: z
    .object({
      loon: z.array(z.object({ omschrijving: z.string().min(1).max(200), bedrag: euroMin0, loonheffing: euroMin0.default(0) })).default([]),
      winstUitOnderneming: euro.nullable().default(null),
      overig: z.array(line).default([]),
      /** Resultaat uit overige werkzaamheden (freelance outside the business): income minus costs. */
      overigeWerkzaamheden: z.array(z.object({ omschrijving: z.string().min(1).max(200), opbrengst: euroMin0, kosten: euroMin0.default(0) })).default([]),
      /** Received partneralimentatie. */
      alimentatieOntvangen: euroMin0.default(0),
    })
    .default({ loon: [], winstUitOnderneming: null, overig: [], overigeWerkzaamheden: [], alimentatieOntvangen: 0 }),

  /**
   * Winst uit onderneming, from the annual accounts (MLC in Moneybird). When `winst` is set, the app
   * computes the belastbare winst (ondernemersaftrek, MKB-winstvrijstelling) and uses that instead of
   * `inkomen.winstUitOnderneming`.
   */
  onderneming: z
    .object({
      /** Fiscale winst vóór ondernemersaftrek en MKB-winstvrijstelling (may be negative). */
      winst: euro.nullable().default(null),
      /** 1.225 hours, and more than half of the working time in the business when also employed (unless a starter). */
      urencriterium: z.boolean().default(false),
      /** Startersaftrek: at most 3 times in the first 5 years. */
      starter: z.boolean().default(false),
      /** Hours spent on the business, for the record (optional). */
      uren: z.number().int().min(0).max(8784).nullable().default(null),
      /**
       * Fiscal corrections on the commercial profit from the accounts (Moneybird corrects nothing).
       * When `commercieleWinst` is set, fiscale winst = commercieleWinst + corrections, and `winst` is ignored.
       */
      correcties: z
        .object({
          commercieleWinst: euro.nullable().default(null),
          /** Total gemengde kosten in the accounts (food and drink, representation, congresses, study trips). */
          gemengdeKosten: euroMin0.default(0),
          gemengdMethode: z.enum(['gunstigst', '80', 'drempel']).default('gunstigst'),
          /** Bijtelling privégebruik auto van de zaak (or other private use) for the year. */
          bijtellingAuto: euroMin0.default(0),
          /** Investments in business assets (≥ € 450 each) that qualify for the KIA. */
          investeringen: euroMin0.default(0),
          /** Investeringsaftrek as calculated elsewhere (also EIA/MIA); wins over the KIA from `investeringen`. */
          investeringsaftrek: euroMin0.nullable().default(null),
          /** Other corrections, e.g. boetes or the private part of phone and internet (+), desinvestering (+). */
          overige: z.array(signedLine).default([]),
        })
        .default({ commercieleWinst: null, gemengdeKosten: 0, gemengdMethode: 'gunstigst', bijtellingAuto: 0, investeringen: 0, investeringsaftrek: null, overige: [] }),
    })
    .default({
      winst: null,
      urencriterium: false,
      starter: false,
      uren: null,
      correcties: { commercieleWinst: null, gemengdeKosten: 0, gemengdMethode: 'gunstigst', bijtellingAuto: 0, investeringen: 0, investeringsaftrek: null, overige: [] },
    }),

  eigenWoning: z
    .object({
      heeftEigenWoning: z.boolean().default(false),
      /** WOZ value with valuation date 1 January of the previous year. */
      wozWaarde: euroMin0.nullable().default(null),
      /** Days in the year the home was the main residence (default: whole year). */
      dagen: z.number().int().min(1).max(366).nullable().default(null),
      /** Interest from the mortgage annual statement. If set, it is used instead of the Firefly total. */
      renteJaaropgave: euroMin0.nullable().default(null),
      /** Other deductible costs (e.g. erfpacht). */
      overigeKosten: euroMin0.default(0),
      /** Financieringskosten in the year the mortgage was taken out (afsluitkosten, taxatie, notaris hypotheekakte, NHG). */
      financieringskosten: euroMin0.default(0),
      /** Owned share of the home in percent. */
      eigendomPct: z.number().gt(0).max(100).default(100),
    })
    .default({ heeftEigenWoning: false, wozWaarde: null, dagen: null, renteJaaropgave: null, overigeKosten: 0, financieringskosten: 0, eigendomPct: 100 }),

  giften: z
    .object({
      /** Periodic gifts (written agreement, ≥ 5 years): fully deductible. */
      periodiek: euroMin0.default(0),
      /** One-off gifts not visible in Firefly (cash, other accounts, before the ledger start). */
      extraEenmalig: z.array(line).default([]),
    })
    .default({ periodiek: 0, extraEenmalig: [] }),

  zorgkosten: z
    .object({
      extra: z.array(line).default([]),
      /** Reimbursements received (insurer). Subtracted from the total. */
      vergoed: euroMin0.default(0),
    })
    .default({ extra: [], vergoed: 0 }),

  lijfrente: z
    .object({
      extra: euroMin0.default(0),
      /**
       * Jaarruimte + reserveringsruimte used, as a fixed amount (e.g. from the Belastingdienst's tool).
       * When set it wins over the calculator below. If both are unknown, the full premium counts with a warning.
       */
      ruimte: euroMin0.nullable().default(null),
      /** Calculator for the jaarruimte (phase 3b). */
      rekenhulp: z
        .object({
          /**
           * Income of the previous year for the premiegrondslag: belastbare winst uit onderneming + loon +
           * resultaat overige werkzaamheden + periodieke uitkeringen. null = take it from last year's input.
           */
          inkomenVorigJaar: euroMin0.nullable().default(null),
          /** Factor A from the UPO of the previous year (pension accrual); 0 without pension accrual. */
          factorA: euroMin0.nullable().default(null),
          /** Unused jaarruimte of the previous ten years (for the reserveringsruimte). */
          onbenut: euroMin0.default(0),
        })
        .default({ inkomenVorigJaar: null, factorA: null, onbenut: 0 }),
    })
    .default({ extra: 0, ruimte: null, rekenhulp: { inkomenVorigJaar: null, factorA: null, onbenut: 0 } }),

  /** Dividend outside Firefly (e.g. from the annual statement of the broker). */
  dividend: z
    .object({
      extraBruto: euroMin0.default(0),
      /** Dutch dividend tax withheld: a credit (voorheffing) on the return. */
      extraBelasting: euroMin0.default(0),
    })
    .default({ extraBruto: 0, extraBelasting: 0 }),

  alimentatie: z.object({ extra: euroMin0.default(0) }).default({ extra: 0 }),

  box3: z
    .object({
      /**
       * Classification of Firefly accounts by id. Default: asset accounts = 'bank', loans/debts = 'schuld',
       * mortgages = 'uitsluiten' (box 1). `aandeel` is the owned share in percent (joint accounts).
       */
      rekeningen: z
        .record(
          z.string(),
          z.object({ soort: z.enum(['bank', 'overig', 'schuld', 'uitsluiten']), aandeel: z.number().gt(0).max(100).default(100) }),
        )
        .default({}),
    })
    .default({ rekeningen: {} }),

  /**
   * Figures from the return as actually filed, for comparison (phase 2 acceptance).
   * Whole euros as on the return.
   */
  vergelijking: z
    .object({
      eigenWoningForfait: euro.optional(),
      eigenWoningKosten: euro.optional(),
      hillenAftrek: euro.optional(),
      eigenWoningSaldo: euro.optional(),
      giftenAftrek: euro.optional(),
      zorgkostenAftrek: euro.optional(),
      lijfrenteAftrek: euro.optional(),
      alimentatie: euro.optional(),
      box3Banktegoeden: euro.optional(),
      box3OverigeBezittingen: euro.optional(),
      box3Schulden: euro.optional(),
      box3Rendementsgrondslag: euro.optional(),
      box3Grondslag: euro.optional(),
      box3Voordeel: euro.optional(),
      box3Belasting: euro.optional(),
      dividendbelasting: euro.optional(),
      loon: euro.optional(),
      belastbareWinst: euro.optional(),
    })
    .default({}),

  notities: z.string().max(5000).default(''),
});

export type TaxYearInputs = z.infer<typeof TaxYearInputs>;

/** Bezittingen en schulden as the online aangifte lists them (Bankrekeningen en andere bezittingen; Schulden). */
export const MANUAL_SUBKINDS = ['bankrekening', 'buitenlandse-rekening', 'belegging', 'groen', 'crypto', 'contant', 'uitgeleend', 'kapitaalverzekering', 'onroerend', 'overig', 'studieschuld', 'consumptief', 'andere-schuld'] as const;

export const ManualAssetInput = z.object({
  /** 'uitsluiten': shown on 1 January but not in box 3 (lijfrente, banksparen). */
  kind: z.enum(['bank', 'overig', 'schuld', 'uitsluiten']),
  description: z.string().min(1).max(200),
  amount: euroMin0,
  sharePct: z.number().gt(0).max(100).default(100),
  note: z.string().max(1000).nullable().default(null),
  /** The kind of possession as the return asks it. */
  subkind: z.enum(MANUAL_SUBKINDS).nullable().default(null),
});
export type ManualAssetInput = z.infer<typeof ManualAssetInput>;

export function parseInputs(json: string | object | null | undefined): TaxYearInputs {
  const raw = typeof json === 'string' ? JSON.parse(json || '{}') : (json ?? {});
  return TaxYearInputs.parse(raw);
}

export const euroToCents = (e: number): number => Math.round(e * 100);
