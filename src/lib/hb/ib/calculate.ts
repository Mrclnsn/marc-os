import { IB_TAGS, type IbTag } from '../constants';
import { nameKey } from '../suggest/keys';
import { findPeriod, onFirstJanuary, presence } from '../accounts/periods';
import { floorEuros, pct } from '../money';
import type { Collected, TaggedItem } from './collect';
import { DOCUMENT_FIELDS, type DocumentField } from './documents';
import { euroToCents, type TaxYearInputs } from './inputs';
import type { YearParams, ZorgDrempel } from './params';

/**
 * Pure calculation of the IB overview. Amounts in cents unless the name ends in "Euro".
 * This prepares the return; it does not replace the Belastingdienst's own calculation
 * (no tax brackets, heffingskortingen or box 2).
 */

export type CheckStatus = 'ok' | 'todo' | 'let-op';
export interface CheckItem {
  status: CheckStatus;
  tekst: string;
}

export interface Box3Line {
  bron: 'firefly' | 'handmatig' | 'waardering';
  omschrijving: string;
  /** 'uitsluiten': shown for completeness (lijfrente, banksparen), not counted in box 3. */
  soort: 'bank' | 'overig' | 'schuld' | 'uitsluiten';
  saldo: number; // full balance, positive
  aandeelPct: number;
  telt: number; // counted amount = saldo × aandeel (0 for 'uitsluiten')
  /** IBAN of a Firefly account (a Dutch IBAN is usually vooraf ingevuld). */
  iban?: string | null;
  /** Kind of possession of a manual line (crypto, uitgeleend, …). */
  subsoort?: string | null;
}

/** From the commercial profit (accounts) to the fiscal profit. Cents. */
export interface WinstCorrecties {
  commercieleWinst: number;
  gemengdeKosten: number;
  /** Method used and the non-deductible part it gives; the other method for comparison. */
  gemengdMethode: '80' | 'drempel';
  gemengdBijtelling: number;
  gemengdAlternatief: number;
  gemengdGekozen: 'gunstigst' | '80' | 'drempel';
  bijtellingAuto: number;
  overige: { omschrijving: string; bedrag: number }[];
  overigeTotaal: number;
  investeringen: number;
  investeringsaftrek: number;
  investeringsaftrekBron: 'kia' | 'handmatig' | null;
  fiscaleWinst: number;
}

/** Kleinschaligheidsinvesteringsaftrek on the total qualifying investments (cents). */
export function kia(p: YearParams['ondernemer']['kia'], investeringen: number): number {
  if (investeringen <= p.min || investeringen > p.upper3) return 0;
  if (investeringen <= p.upper1) return Math.round((investeringen * p.pct) / 100);
  if (investeringen <= p.upper2) return p.flat;
  return Math.max(0, p.flat - Math.round(((investeringen - p.upper2) * p.afbouwPct) / 100));
}

export function winstCorrecties(p: YearParams['ondernemer'], c: TaxYearInputs['onderneming']['correcties']): WinstCorrecties | null {
  if (c.commercieleWinst === null) return null;
  const commercieel = euroToCents(c.commercieleWinst);
  const kosten = euroToCents(c.gemengdeKosten);
  const via80 = Math.round((kosten * p.gemengdPct) / 100);
  const viaDrempel = Math.min(kosten, p.gemengdDrempel);
  const methode: '80' | 'drempel' = c.gemengdMethode === 'gunstigst' ? (via80 <= viaDrempel ? '80' : 'drempel') : c.gemengdMethode;
  const gemengdBijtelling = methode === '80' ? via80 : viaDrempel;
  const overige = c.overige.map((l) => ({ omschrijving: l.omschrijving, bedrag: euroToCents(l.bedrag) }));
  const overigeTotaal = overige.reduce((t, l) => t + l.bedrag, 0);
  const investeringen = euroToCents(c.investeringen);
  const handmatig = c.investeringsaftrek !== null ? euroToCents(c.investeringsaftrek) : null;
  const investeringsaftrek = handmatig ?? kia(p.kia, investeringen);
  const bijtellingAuto = euroToCents(c.bijtellingAuto);
  return {
    commercieleWinst: commercieel,
    gemengdeKosten: kosten,
    gemengdMethode: methode,
    gemengdBijtelling,
    gemengdAlternatief: methode === '80' ? viaDrempel : via80,
    gemengdGekozen: c.gemengdMethode,
    bijtellingAuto,
    overige,
    overigeTotaal,
    investeringen,
    investeringsaftrek,
    investeringsaftrekBron: handmatig !== null ? 'handmatig' : investeringsaftrek > 0 ? 'kia' : null,
    fiscaleWinst: commercieel + gemengdBijtelling + bijtellingAuto + overigeTotaal - investeringsaftrek,
  };
}

export interface Onderneming {
  /** Corrections from the commercial to the fiscal profit, when the commercial profit was entered. */
  correcties: WinstCorrecties | null;
  winst: number;
  urencriterium: boolean;
  uren: number | null;
  zelfstandigenaftrek: number;
  startersaftrek: number;
  ondernemersaftrek: number;
  /** Part of the ondernemersaftrek that did not fit in the profit (carried forward, not calculated). */
  nietBenut: number;
  mkbWinstvrijstelling: number;
  belastbareWinst: number;
}

/**
 * Belastbare winst uit onderneming (whole euros, as on the return): fiscale winst − ondernemersaftrek
 * (zelfstandigenaftrek + startersaftrek, only with the urencriterium, at most the profit) −
 * MKB-winstvrijstelling (pct of the profit after ondernemersaftrek, also on a loss).
 */
export function onderneming(p: YearParams['ondernemer'], o: TaxYearInputs['onderneming']): Onderneming | null {
  const correcties = winstCorrecties(p, o.correcties);
  const fiscaal = correcties ? correcties.fiscaleWinst / 100 : o.winst;
  if (fiscaal === null) return null;
  const winstE = Math.trunc(fiscaal);
  const zelf = o.urencriterium ? p.zelfstandigenaftrek / 100 : 0;
  const starters = o.urencriterium && o.starter ? p.startersaftrek / 100 : 0;
  const voluit = zelf + starters;
  const aftrek = Math.max(0, Math.min(voluit, winstE));
  const na = winstE - aftrek;
  const mkb = Math.trunc((na * p.mkbPct) / 100);
  return {
    correcties,
    winst: winstE * 100,
    urencriterium: o.urencriterium,
    uren: o.uren,
    zelfstandigenaftrek: Math.min(zelf, aftrek) * 100,
    startersaftrek: Math.max(0, aftrek - zelf) * 100,
    ondernemersaftrek: aftrek * 100,
    nietBenut: (voluit - aftrek) * 100,
    mkbWinstvrijstelling: mkb * 100,
    belastbareWinst: (na - mkb) * 100,
  };
}

/** Jaarruimte calculator (lijfrente), amounts in cents. */
export interface Jaarruimte {
  inkomen: number | null;
  inkomenBron: 'invoer' | 'vorig jaar' | null;
  premiegrondslag: number | null;
  factorA: number | null;
  /** null while income or factor A is missing. */
  jaarruimte: number | null;
  onbenut: number;
  maxReservering: number;
  /** Reserveringsruimte that can be used this year: min(onbenut, maximum). */
  reserveringBruikbaar: number;
  benutJaarruimte: number;
  benutReservering: number;
  /** Jaarruimte left unused this year: carries into the reserveringsruimte of later years. */
  nietBenut: number | null;
}

export type ComparisonKey = keyof TaxYearInputs['vergelijking'];

/** One line of the trial against the filed return. Every comparable line is listed, filled in or not. */
export interface ComparisonLine {
  key: ComparisonKey;
  groep: 'Box 1' | 'Eigen woning' | 'Persoonsgebonden aftrek' | 'Inkomensvoorzieningen' | 'Voorheffingen' | 'Box 3';
  post: string;
  toelichting: string;
  berekendEuro: number | null;
  ingediendEuro: number | null;
  verschilEuro: number | null;
  /** null = not filled in yet (no comparison). */
  ok: boolean | null;
}

export interface Comparison {
  post: string;
  berekendEuro: number | null;
  ingediendEuro: number;
  verschilEuro: number | null;
  ok: boolean;
}

export interface IbReport {
  year: number;
  generatedAt: string;
  fiscalPartner: boolean;
  coverage: Collected['coverage'];
  coverageComplete: boolean;
  ledgerStart: string;

  /** Winst uit onderneming from the annual accounts, with ondernemersaftrek and MKB-winstvrijstelling (cents, whole euros). */
  onderneming: Onderneming | null;

  inkomen: {
    loon: { omschrijving: string; bedrag: number; loonheffing: number }[];
    loonheffing: number;
    /** Belastbare winst: from the calculation when `onderneming` is set, else the amount entered directly. */
    winstUitOnderneming: number | null;
    overig: { omschrijving: string; bedrag: number }[];
    totaalBekend: number;
  };

  eigenWoning: null | {
    wozWaarde: number | null;
    forfait: number | null;
    renteFirefly: number;
    renteJaaropgave: number | null;
    renteGebruikt: number;
    renteBron: 'jaaropgave' | 'firefly';
    overigeKosten: number;
    /** forfait − aftrekbare kosten; positive = addition to income before Hillen. */
    verschil: number | null;
    hillenAftrek: number;
    /** Result for box 1: positive = income, negative = deduction. Whole euros. */
    saldoEuro: number | null;
  };

  giften: {
    eenmaligFirefly: number;
    eenmaligExtra: number;
    eenmaligTotaal: number;
    periodiek: number;
    drempel: number | null;
    maximum: number | null;
    aftrekEenmalig: number | null;
    aftrekEuro: number | null;
  };

  zorgkosten: {
    firefly: number;
    extra: number;
    vergoed: number;
    totaal: number;
    drempel: number | null;
    aftrekEuro: number | null;
  };

  lijfrente: {
    firefly: number;
    extra: number;
    totaal: number;
    /** Ruimte that limits the deduction (fixed amount, or jaarruimte + usable reserveringsruimte), or null if unknown. */
    ruimte: number | null;
    ruimteBron: 'handmatig' | 'rekenhulp' | null;
    rekenhulp: Jaarruimte;
    aftrekEuro: number;
  };
  dividend: {
    brutoFirefly: number;
    extraBruto: number;
    bruto: number;
    belastingFirefly: number;
    extraBelasting: number;
    belasting: number;
    /** As a credit on the return, whole euros. */
    belastingEuro: number;
  };
  alimentatie: { firefly: number; extra: number; totaalEuro: number };

  box3: {
    peildatum: string;
    bronFirefly: boolean;
    regels: Box3Line[];
    bank: number;
    overig: number;
    schulden: number;
    schuldendrempel: number;
    aftrekbareSchulden: number;
    rendementsgrondslagEuro: number;
    heffingsvrijEuro: number;
    grondslagEuro: number;
    rendementBank: number;
    rendementOverig: number;
    rendementSchulden: number;
    belastbaarRendement: number;
    aandeelPct: number;
    voordeelEuro: number;
    belastingEuro: number;
    renteOntvangen: number;
    /** Interest + dividend received (tags), for the tegenbewijs hint. */
    werkelijkOntvangen: number;
    /** Not in box 3 (lijfrente, banksparen): sum of those lines. */
    uitgesloten: number;
  };

  /** Documents of the year per input field (names), and the fields with an amount but no document. */
  documenten: {
    totaal: number;
    perVeld: { veld: DocumentField; label: string; namen: string[] }[];
    zonderDocument: { veld: DocumentField; label: string }[];
  };

  /** Items from the old history (before the ledger start), per tag. */
  historie: null | {
    periode: { from: string | null; to: string | null };
    rekeningen: { name: string; from: string; to: string; count: number }[];
    open: number;
    bevestigd: number;
    afgewezen: number;
    perTag: Partial<Record<IbTag, { aantal: number; cents: number }>>;
  };

  totalen: {
    persoonsgebondenAftrekEuro: number | null;
  };

  vergelijking: Comparison[];
  /** All comparable lines for the trial screen (filled in or not), in return order. */
  proef: ComparisonLine[];
  checklist: CheckItem[];
  transacties: Record<IbTag, TaggedItem[]>;
  parameters: YearParams;
}

/** 2026-10-01 → 1-10-2026 for Dutch texts. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const nameKeyLocal = (n: string | null) => nameKey(n ?? '') ?? (n ?? '').toLowerCase();
const euroText = (cents: number) => `€ ${(cents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nl = (iso: string) => iso.split('-').reverse().map(Number).join('-');

/** Sum of the items that count (an item Marc marked "telt niet" is left out). */
const sum = (items: { cents: number; counts?: boolean }[]) => items.reduce((a, b) => a + (b.counts === false ? 0 : b.cents), 0);
const sumLines = (lines: { bedrag: number }[]) => lines.reduce((a, l) => a + euroToCents(l.bedrag), 0);

export function zorgDrempel(t: ZorgDrempel, drempelinkomen: number): number {
  if (drempelinkomen <= t.lowUpTo) return t.lowAmount;
  if (drempelinkomen <= t.midUpTo) return pct(drempelinkomen, t.midPct);
  return t.highBase + pct(drempelinkomen - t.midUpTo, t.highPct);
}

export function eigenwoningforfait(p: YearParams['eigenWoning'], woz: number): number {
  if (woz > p.villaFrom) return p.villaBase + pct(woz - p.villaFrom, p.villaPct);
  for (const b of p.brackets) if (woz <= b.upTo) return pct(woz, b.pct);
  return pct(woz, p.brackets[p.brackets.length - 1]!.pct);
}

export function calculate(params: YearParams, inputs: TaxYearInputs, data: Collected, now = new Date()): IbReport {
  const checklist: CheckItem[] = [];
  const check = (status: CheckStatus, tekst: string) => checklist.push({ status, tekst });
  const t = data.tagged;

  // --- coverage ------------------------------------------------------------------
  if (!data.coverage) {
    check('let-op', `Het huishoudboekje heeft geen transacties over ${data.year} (het begint op ${nl(data.ledgerStart)}). Alle bedragen komen uit de handmatige invoer.`);
  } else if (!data.coverageComplete) {
    check(
      'let-op',
      `Het huishoudboekje dekt ${data.year} alleen van ${nl(data.coverage.from)} tot en met ${nl(data.coverage.to)}. ${data.history ? 'Posten van daarvóór komen uit de Historie (zie hieronder) en de handmatige invoer.' : 'Vul giften, zorgkosten en andere posten van daarbuiten aan via de Historie (bankbestand of oude administratie) of de handmatige invoer (jaaropgaven).'}`,
    );
  } else {
    check('ok', `Het huishoudboekje dekt het hele jaar ${data.year}.`);
  }
  for (const p of params.provisional) check('let-op', p);

  // --- history before the ledger start ---------------------------------------------------
  const yStart = `${data.year}-01-01`;
  const beforeLedger = data.ledgerStart > yStart;
  let historie: IbReport['historie'] = null;
  if (data.history) {
    const h = data.history;
    const perTag: NonNullable<IbReport['historie']>['perTag'] = {};
    for (const tag of IB_TAGS) {
      const items = t[tag].filter((x) => x.source === 'historie');
      if (items.length) perTag[tag] = { aantal: items.length, cents: sum(items) };
    }
    historie = {
      periode: { from: h.import.period_from, to: h.import.period_to },
      rekeningen: h.import.accounts,
      open: h.open,
      bevestigd: h.confirmed,
      afgewezen: h.rejected,
      perTag,
    };
    const period = h.import.period_from && h.import.period_to ? `${nl(h.import.period_from)} t/m ${nl(h.import.period_to)}` : 'geen transacties';
    check('ok', `Historie ${data.year} uit de snapshot ingelezen (${period}): ${h.confirmed} posten bevestigd, ${h.rejected} afgewezen.`);
    if (h.open > 0) check('todo', `Historie ${data.year}: nog ${h.open} mogelijke IB-posten beoordelen (Aangifte → Historie).`);
    for (const a of data.accountGaps === null ? h.import.accounts : []) {
      if (a.from <= yStart) continue;
      const p = findPeriod(data.periods, a.iban, a.name);
      // No gap when the account was opened shortly before its first transaction in the snapshot.
      const from = p?.openedOn && p.openedOn > yStart ? p.openedOn : yStart;
      if (daysBetween(from, a.from) <= 31) {
        if (p?.openedOn && p.openedOn > yStart) check('ok', `Historie: ${a.name} is geopend op ${nl(p.openedOn)}; de snapshot dekt de rekening vanaf de opening.`);
        continue;
      }
      check(
        'let-op',
        p?.openedOn
          ? `Historie: ${a.name} staat pas vanaf ${nl(a.from)} in de snapshot (geopend ${nl(p.openedOn)}). Vul giften, zorgkosten en andere posten van daarvóór aan uit jaaropgaven of afschriften.`
          : `Historie: ${a.name} staat pas vanaf ${nl(a.from)} in de snapshot. Is de rekening toen geopend? Vul de openingsdatum in bij Rekeningen. Zo niet: vul giften, zorgkosten en andere posten van daarvóór aan uit jaaropgaven of afschriften.`,
      );
    }
  } else if (beforeLedger) {
    check('let-op', `Historie vóór ${nl(data.ledgerStart)} is nog niet ingelezen. Upload per rekening het bankbestand van dat jaar bij Aangifte → Historie, of vul die posten handmatig in.`);
  }
  // Per account: periods of the year that are neither in the ledger nor in the history.
  // One item for all accounts, so the checklist stays short.
  const gapped = (data.accountGaps ?? []).filter((g) => g.gaps.reduce((t, r) => t + Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1, 0) > 7);
  if (gapped.length) {
    const when = (g: (typeof gapped)[number]) => g.gaps.map((r) => `${nl(r.from)} t/m ${nl(r.to)}`).join(' en ');
    const noOpening = gapped.some((g) => !data.periods.find((p) => p.accountId === g.id)?.openedOn);
    const how = `Upload het bankbestand van dat jaar bij Aangifte → Historie (alleen voor de aangifte; komt niet in het huishoudboekje), dan doet de app voorstellen voor giften, zorgkosten en andere posten van die periode.${noOpening ? ' Bestond een rekening toen nog niet? Vul de openingsdatum in bij Rekeningen.' : ''}`;
    check(
      'let-op',
      gapped.length === 1
        ? `Transacties van ${gapped[0]!.name} ontbreken over ${when(gapped[0]!)}. ${how}`
        : `Transacties ontbreken van ${gapped.length} rekeningen: ${gapped.map((g) => `${g.name} (${when(g)})`).join('; ')}. ${how}`,
    );
  }
  if (data.openReviewInYear.uncategorized + data.openReviewInYear.ib_candidate > 0) {
    check(
      'todo',
      `Beoordeelwachtrij: nog ${data.openReviewInYear.ib_candidate} mogelijke IB-posten en ${data.openReviewInYear.uncategorized} transacties zonder categorie in ${data.year}.`,
    );
  }

  // --- partner and children ---------------------------------------------------------
  const partnerJaar = inputs.fiscalPartner || inputs.partner.soort === 'heel-jaar';
  if (inputs.partner.soort === 'deel') {
    check('let-op', `Fiscaal partner een deel van het jaar${inputs.partner.vanaf ? ` (vanaf ${nl(inputs.partner.vanaf)})` : ''}${inputs.partner.tot ? ` (tot ${nl(inputs.partner.tot)})` : ''}: je mag kiezen om het hele jaar fiscaal partner te zijn (dan verdeel je de gemeenschappelijke posten). De app rekent als alleenstaande.`);
  }
  for (const k of inputs.kinderen) {
    const age = data.year - Number(k.geboortedatum.slice(0, 4)) - (k.geboortedatum.slice(5) > '01-01' ? 1 : 0);
    if (age < 12 && k.zesMaandenOpAdres) check('let-op', `Kind ${k.naam} was op 1 januari jonger dan 12: je hebt mogelijk recht op de inkomensafhankelijke combinatiekorting (IACK) als je werkt. De Belastingdienst berekent die; vul het kind in bij Persoonlijke gegevens kinderen${k.coOuderschap ? ' (co-ouderschap aangeven)' : ''}.`);
  }

  // --- income (overview only) -------------------------------------------------------
  const loon = inputs.inkomen.loon;
  const ond = onderneming(params.ondernemer, inputs.onderneming);
  const winstUit = ond ? ond.belastbareWinst : inputs.inkomen.winstUitOnderneming !== null ? euroToCents(inputs.inkomen.winstUitOnderneming) : null;
  // Resultaat uit overige werkzaamheden and received alimentatie count as income too.
  const overigeWerk = inputs.inkomen.overigeWerkzaamheden.map((w) => ({ omschrijving: `Overige werkzaamheden: ${w.omschrijving}`, bedrag: Math.max(0, w.opbrengst - w.kosten) }));
  const overigeInkomsten = [
    ...inputs.inkomen.overig,
    ...overigeWerk,
    ...(inputs.inkomen.alimentatieOntvangen ? [{ omschrijving: 'Ontvangen partneralimentatie', bedrag: inputs.inkomen.alimentatieOntvangen }] : []),
  ];
  const totaalBekend = sumLines(loon) + (winstUit ?? 0) + sumLines(overigeInkomsten);
  for (const w of inputs.inkomen.overigeWerkzaamheden) if (w.kosten > w.opbrengst) check('let-op', `Overige werkzaamheden (${w.omschrijving}): de kosten zijn hoger dan de opbrengst; een negatief resultaat telt mee in de aangifte, de app rekent met € 0.`);
  if (loon.length === 0 && winstUit === null) {
    check('todo', 'Box 1-inkomen invullen: jaaropgaven loon/uitkering en de winst uit onderneming (Marc Lonsain Consultancy).');
  } else if (winstUit === null) {
    check('todo', 'Winst uit onderneming invullen: de fiscale winst uit de jaarcijfers van Marc Lonsain Consultancy (of 0 als er geen onderneming was).');
  }
  if (ond) {
    if (ond.urencriterium) {
      check(
        ond.uren !== null && ond.uren < 1225 ? 'todo' : 'let-op',
        `Urencriterium${ond.uren !== null ? ` (${ond.uren} uur)` : ''}: minstens 1.225 uur aan de onderneming, en naast loondienst meer dan de helft van je werktijd (tenzij je in een van de 5 jaren ervoor geen ondernemer was). Bewaar de urenregistratie.`,
      );
    } else {
      check('let-op', 'Geen zelfstandigenaftrek: het urencriterium is niet aangevinkt. Alleen de MKB-winstvrijstelling is toegepast.');
    }
    if (ond.nietBenut > 0) check('let-op', `Ondernemersaftrek: ${(ond.nietBenut / 100).toLocaleString('nl-NL')} euro past niet in de winst; dat deel is in latere jaren te verrekenen (niet berekend).`);
    if (ond.correcties) {
      const k = ond.correcties;
      if (!k.gemengdeKosten) check('let-op', 'Fiscale correcties: geen gemengde kosten ingevuld (eten en drinken, representatie, congressen). Klopt dat?');
      check('let-op', 'Fiscale correcties: controleer bijtelling auto, niet-aftrekbare kosten (boetes, privédeel telefoon/internet) en investeringen. De app rekent geen herinvesteringsreserve, EIA/MIA (vul die in als investeringsaftrek) of desinvesteringsbijtelling (als correctie).');
    } else {
      check('let-op', 'Winst: ingevuld als fiscale winst, zonder correcties in de app. Vul liever de commerciële winst in met de correcties (gemengde kosten, bijtelling auto, investeringsaftrek), dan staat de berekening in het rapport.');
    }
  }

  // --- eigen woning ------------------------------------------------------------------
  let eigenWoning: IbReport['eigenWoning'] = null;
  const renteFirefly = sum(t['ib-hypotheekrente']);
  if (inputs.eigenWoning.heeftEigenWoning || renteFirefly !== 0) {
    const ew = inputs.eigenWoning;
    const woz = ew.wozWaarde !== null ? euroToCents(ew.wozWaarde) : null;
    const daysInYear = new Date(Date.UTC(data.year, 1, 29)).getUTCMonth() === 1 ? 366 : 365;
    let forfait = woz !== null ? eigenwoningforfait(params.eigenWoning, woz) : null;
    if (forfait !== null && ew.dagen !== null && ew.dagen < daysInYear) forfait = Math.round((forfait * ew.dagen) / daysInYear);
    if (forfait !== null && ew.eigendomPct < 100) forfait = Math.round((forfait * ew.eigendomPct) / 100);
    const renteJaaropgave = ew.renteJaaropgave !== null ? euroToCents(ew.renteJaaropgave) : null;
    const renteGebruikt = renteJaaropgave ?? renteFirefly;
    const overigeKosten = euroToCents(ew.overigeKosten) + euroToCents(ew.financieringskosten);
    let verschil: number | null = null;
    let hillenAftrek = 0;
    let saldoEuro: number | null = null;
    if (forfait !== null) {
      // Forfait rounds down to whole euros on the return; costs round down too.
      const forfaitE = floorEuros(forfait);
      const kostenE = floorEuros(renteGebruikt) + floorEuros(overigeKosten);
      verschil = (forfaitE - kostenE) * 100;
      if (verschil > 0) hillenAftrek = Math.floor((verschil * params.eigenWoning.hillenPct) / 100 / 100) * 100;
      saldoEuro = (verschil - hillenAftrek) / 100;
    }
    eigenWoning = {
      wozWaarde: woz,
      forfait,
      renteFirefly,
      renteJaaropgave,
      renteGebruikt,
      renteBron: renteJaaropgave !== null ? 'jaaropgave' : 'firefly',
      overigeKosten,
      verschil,
      hillenAftrek,
      saldoEuro,
    };
    if (woz === null) check('todo', 'WOZ-waarde (peildatum 1 januari vorig jaar) invullen voor het eigenwoningforfait.');
    if (renteJaaropgave === null) {
      check(
        data.coverageComplete ? 'let-op' : 'todo',
        'Hypotheekrente: neem het bedrag van de jaaropgave van de hypotheekverstrekker over (betaalde rente volgens de bank kan afwijken).',
      );
    } else if (renteFirefly !== 0 && Math.abs(renteFirefly - renteJaaropgave) > 100) {
      check('let-op', `Hypotheekrente in het huishoudboekje (${(renteFirefly / 100).toFixed(2)}) wijkt af van de jaaropgave (${(renteJaaropgave / 100).toFixed(2)}). De jaaropgave is gebruikt.`);
    }
  }

  // --- giften -----------------------------------------------------------------------------
  const drempelinkomen = inputs.drempelinkomen !== null ? euroToCents(inputs.drempelinkomen) : null;
  const eenmaligFirefly = sum(t['ib-gift']);
  const eenmaligExtra = sumLines(inputs.giften.extraEenmalig);
  const eenmaligTotaal = eenmaligFirefly + eenmaligExtra;
  const periodiek = euroToCents(inputs.giften.periodiek);
  let gDrempel: number | null = null;
  let gMax: number | null = null;
  let gAftrekEenmalig: number | null = null;
  let giftenAftrekEuro: number | null = null;
  if (drempelinkomen !== null) {
    gDrempel = Math.max(pct(drempelinkomen, params.giften.drempelPct), params.giften.drempelMin);
    gMax = pct(drempelinkomen, params.giften.maxPct);
    gAftrekEenmalig = Math.min(Math.max(0, eenmaligTotaal - gDrempel), gMax);
    giftenAftrekEuro = floorEuros(gAftrekEenmalig + periodiek);
  } else if (eenmaligTotaal > 0 || periodiek > 0) {
    check('todo', 'Drempelinkomen invullen (verzamelinkomen vóór persoonsgebonden aftrek) om de giftenaftrek te berekenen.');
  }
  if (eenmaligTotaal > 0) {
    check('let-op', 'Giften: alleen giften aan ANBI\'s en steunstichtingen SBBI zijn aftrekbaar, met bewijs (afschrift/kwitantie). Controleer elke ib-gift.');
  }

  // Gifts: only to an ANBI (register), and the ones from last year that are missing now.
  if (data.anbi.loaded && data.anbi.notFound.length) {
    check(
      'let-op',
      `Giften die niet in het ANBI-register staan: ${data.anbi.notFound.slice(0, 8).map((g) => `${g.counterparty} (${euroText(g.cents)})`).join(', ')}${data.anbi.notFound.length > 8 ? ' …' : ''}. Alleen giften aan een ANBI (of een steunstichting SBBI) zijn aftrekbaar. Klopt de naam niet met het register, controleer dan de instelling op anbi.nl; anders op "telt niet".`,
    );
  } else if (!data.anbi.loaded && t['ib-gift'].some((g) => g.counts !== false)) {
    check('let-op', 'Giften: lees het ANBI-register in (Instellingen → ANBI-register), dan controleert de app of elke gift naar een ANBI gaat.');
  }
  if (data.previousGifts.length) {
    const now = new Set(t['ib-gift'].filter((g) => g.counts !== false).map((g) => nameKeyLocal(g.counterparty ?? g.description)));
    const gone = data.previousGifts.filter((p) => !now.has(nameKeyLocal(p.counterparty)) && p.cents >= 1_000);
    if (gone.length) {
      check('let-op', `Vorig jaar wel, dit jaar geen gift gevonden aan: ${gone.slice(0, 8).map((p) => `${p.counterparty} (vorig jaar ${euroText(p.cents)})`).join(', ')}. Gestopt, of ontbreekt er een betaling (andere rekening, contant)?`);
    }
  }

  // --- zorgkosten ----------------------------------------------------------------------
  const zFirefly = sum(t['ib-zorgkosten']);
  const zExtra = sumLines(inputs.zorgkosten.extra);
  const zVergoed = euroToCents(inputs.zorgkosten.vergoed);
  const zTotaal = Math.max(0, zFirefly + zExtra - zVergoed);
  let zDrempel: number | null = null;
  let zorgAftrekEuro: number | null = null;
  if (drempelinkomen !== null) {
    zDrempel = zorgDrempel(partnerJaar ? params.zorgkosten.partner : params.zorgkosten.single, drempelinkomen);
    zorgAftrekEuro = floorEuros(Math.max(0, zTotaal - zDrempel));
  } else if (zTotaal > 0) {
    check('todo', 'Drempelinkomen invullen om de aftrek specifieke zorgkosten te berekenen.');
  }
  const z = data.zorg;
  if (z.factuurNodig > 0) {
    check('todo', `Zorgkosten: ${z.factuurNodig} ${z.factuurNodig === 1 ? 'betaling' : 'betalingen'} zonder factuur of declaratie. Upload de factuur op Voorinvullen, of zet hem op "telt mee" met een toelichting (bijv. reiskosten).`);
  }
  if (z.zonderBewijs > 0) check('let-op', `Zorgkosten: ${z.zonderBewijs} ${z.zonderBewijs === 1 ? 'betaling telt' : 'betalingen tellen'} mee zonder factuur. Bewaar je berekening of bewijs.`);
  const afgewezen = z.declaraties.filter((d) => /afgewezen/i.test(d.regel.status ?? ''));
  if (afgewezen.length) {
    check('let-op', `Zorgkosten: ${afgewezen.length} afgewezen ${afgewezen.length === 1 ? 'declaratie' : 'declaraties'} (${afgewezen.map((d) => `${d.regel.datum ? nl(d.regel.datum) : '?'} ${d.regel.zorgverlener ?? ''}`.trim()).join(', ')}). Het overzicht noemt geen bedrag. Heb je de nota zelf betaald en is de zorg aftrekbaar, upload dan de factuur bij de betaling of vul het bedrag in bij Aanvullen.`);
  }
  const gekoppeld = z.declaraties.filter((d) => d.gekoppeld).length;
  if (gekoppeld > 0) check('ok', `Zorgkosten: ${gekoppeld} bankbetaling(en) gekoppeld aan het declaratieoverzicht; die tellen via de declaratie, niet dubbel.`);
  if (z.declaraties.length > 0 && zVergoed > 0) {
    check('let-op', 'Zorgkosten: de vergoedingen staan al in het declaratieoverzicht (alleen het niet-vergoede deel telt). "Ontvangen vergoedingen" trekt ze nog een keer af; laat dat veld leeg als het om dezelfde kosten gaat.');
  }
  if (zFirefly + zExtra > 0) {
    check(
      'let-op',
      z.declaraties.length
        ? 'Zorgkosten: controleer bij de declaratieregels of de zorg aftrekbaar is (eigen risico, eigen bijdragen en basispakketzorg tellen niet; de app laat die al weg waar het overzicht ze noemt).'
        : 'Zorgkosten: eigen risico, vergoede kosten en kosten die onder het basispakket vallen zijn niet aftrekbaar. Upload het declaratieoverzicht (de app koppelt het aan de bank), of vul ontvangen vergoedingen in.',
    );
    check('let-op', `Zorgkosten: de verhoging (40%, of 113% vanaf de AOW-leeftijd${inputs.aowLeeftijd ? ' — van toepassing' : ''}) voor genees-/hulpmiddelen en vervoer is niet berekend; controleer die in het aangifteprogramma.`);
  }

  // --- lijfrente / alimentatie -----------------------------------------------------------
  const lFirefly = sum(t['ib-lijfrente']);
  const lExtra = euroToCents(inputs.lijfrente.extra);
  const lTotaal = lFirefly + lExtra;
  const rekenhulp = jaarruimte(params.lijfrente, inputs.lijfrente.rekenhulp, data.previousYearIncome, lTotaal);
  const lHandmatig = inputs.lijfrente.ruimte !== null ? euroToCents(inputs.lijfrente.ruimte) : null;
  const lRekenhulp = rekenhulp.jaarruimte !== null ? rekenhulp.jaarruimte + rekenhulp.reserveringBruikbaar : null;
  const lRuimte = lHandmatig ?? lRekenhulp;
  const ruimteBron: IbReport['lijfrente']['ruimteBron'] = lHandmatig !== null ? 'handmatig' : lRekenhulp !== null ? 'rekenhulp' : null;
  const lijfrenteAftrekEuro = floorEuros(lRuimte !== null ? Math.min(lTotaal, lRuimte) : lTotaal);
  if (lTotaal > 0 && lRuimte === null) {
    check('todo', 'Lijfrente: vul de rekenhulp jaarruimte in (inkomen vorig jaar en factor A uit het UPO) of het bedrag uit het Hulpmiddel lijfrentepremie van de Belastingdienst; nu is de hele premie meegeteld.');
  }
  if (lTotaal > 0 && ruimteBron === 'rekenhulp') {
    check(
      'let-op',
      'Lijfrente: de jaarruimte komt uit de rekenhulp van de app. Controleer hem met het Hulpmiddel lijfrentepremie (winst = belastbare winst na ondernemersaftrek en MKB-winstvrijstelling; factor A van het UPO over het vorige jaar).',
    );
  }
  if (rekenhulp.inkomen !== null && rekenhulp.factorA === null) check('todo', 'Lijfrente: factor A invullen uit het UPO over het vorige jaar (0 als je geen pensioen opbouwde via een werkgever).');
  if (rekenhulp.nietBenut !== null && rekenhulp.nietBenut > 0 && rekenhulp.jaarruimte !== null) {
    check('ok', `Lijfrente: ${(rekenhulp.nietBenut / 100).toLocaleString('nl-NL', { style: 'currency', currency: 'EUR' })} jaarruimte ${data.year} blijft onbenut; die telt mee als reserveringsruimte in de ${params.lijfrente.reserveringsJaren} jaren daarna.`);
  }
  if (lTotaal > 0) check('let-op', 'Lijfrente: alleen premies voor een lijfrente die aan de fiscale eisen voldoet (verzekering of geblokkeerde rekening) zijn aftrekbaar. Een premie betaald tot en met 31 maart mag je ook aan het vorige jaar toerekenen; dat rekent de app niet.');

  const aFirefly = sum(t['ib-alimentatie']);
  const aExtra = euroToCents(inputs.alimentatie.extra);
  const alimentatieEuro = floorEuros(aFirefly + aExtra);

  // --- dividend ------------------------------------------------------------------------
  const dBrutoFirefly = sum(t['ib-dividend']);
  const dExtraBruto = euroToCents(inputs.dividend.extraBruto);
  const dBelastingFirefly = sum(t['ib-dividendbelasting']);
  const dExtraBelasting = euroToCents(inputs.dividend.extraBelasting);
  const dBelasting = Math.max(0, dBelastingFirefly + dExtraBelasting);
  const dBruto = dBrutoFirefly + dExtraBruto;
  const dividendbelastingEuro = floorEuros(dBelasting);
  if (dBruto > 0 && dBelasting === 0) check('let-op', 'Dividend ontvangen maar geen ingehouden dividendbelasting gevonden. Controleer het jaaroverzicht van de broker (tag ib-dividendbelasting of handmatig).');
  if (dBelasting > 0) {
    check('let-op', 'Dividendbelasting: alleen ingehouden Nederlandse dividendbelasting is voorheffing. Buitenlandse bronbelasting hoort bij de vermindering ter voorkoming van dubbele belasting (niet berekend).');
  }

  // --- box 3 --------------------------------------------------------------------------
  const regels: Box3Line[] = [];
  const hasBusiness = inputs.onderneming.correcties.commercieleWinst !== null || inputs.onderneming.winst !== null || inputs.inkomen.winstUitOnderneming !== null;
  if (data.balances) {
    for (const b of data.balances) {
      const per = data.periods.find((p) => p.accountId === b.id);
      if (per && !onFirstJanuary(presence(per, data.year))) continue;
      const cls = inputs.box3.rekeningen[b.id];
      const isLiability = b.type.startsWith('liabilit');
      const kind = data.accountKinds[b.id];
      // Zakelijk (eenmanszaak): ondernemingsvermogen, not box 3. Tegoed (cadeaukaart): not box 3. Kas:
      // contant geld counts only above the exemption, which the app does not know; the user enters it.
      const byKind: Box3Line['soort'] = kind === 'belegging' ? 'overig' : kind === 'lijfrente' || kind === 'zakelijk' || kind === 'tegoed' || kind === 'kas' ? 'uitsluiten' : 'bank';
      if (kind === 'zakelijk' && b.cents !== 0) check('let-op', `Box 3: ${b.name} is een zakelijke rekening en hoort bij het ondernemingsvermogen (balans, liquide middelen), niet in box 3. Staat hij vooraf ingevuld bij de bankrekeningen, haal hem daar weg.`);
      if (!kind && hasBusiness && !isLiability && /(zakelijk|business|bedrijf)/i.test(b.name)) check('let-op', `Box 3: ${b.name} lijkt een zakelijke rekening. Bij een eenmanszaak hoort die niet in box 3: zet de soort op "zakelijk" (Rekeningen).`);
      let soort: Box3Line['soort'] = cls?.soort ?? (isLiability ? (b.liabilityType === 'mortgage' ? 'uitsluiten' : 'schuld') : byKind);
      const aandeel = cls?.aandeel ?? 100;
      // Holdings of an investment account (not in Firefly): the valuation on the reference date.
      const val = data.valuations[b.id];
      if (kind === 'belegging') {
        if (val) {
          const vs: Box3Line['soort'] = soort === 'uitsluiten' ? 'uitsluiten' : 'overig';
          regels.push({ bron: 'waardering', omschrijving: `${b.name} — waarde beleggingen`, soort: vs, saldo: val.cents, aandeelPct: aandeel, telt: vs === 'uitsluiten' ? 0 : Math.round((val.cents * aandeel) / 100) });
        } else {
          check('todo', `Box 3: waarde van de beleggingen op ${nl(data.peildatum)} ontbreekt voor ${b.name} (Rekeningen → waarde op een datum, of uit het jaaroverzicht).`);
        }
      }
      if (b.cents === 0) continue;
      // Mortgages are box 1; other excluded liabilities are left out entirely.
      if (soort === 'uitsluiten' && isLiability) continue;
      const saldo = Math.abs(b.cents);
      // A negative asset balance (overdraft, credit card) is a debt.
      if (!isLiability && b.cents < 0 && soort !== 'uitsluiten') soort = 'schuld';
      regels.push({ bron: 'firefly', omschrijving: b.name, soort, saldo, aandeelPct: aandeel, telt: soort === 'uitsluiten' ? 0 : Math.round((saldo * aandeel) / 100), iban: b.iban ?? null });
    }
  }
  for (const m of data.manualAssets) {
    if (m.subkind === 'groen') check('let-op', `Box 3: ${m.description} is een groene belegging; daarvoor geldt een vrijstelling (per persoon). Vul hem in bij groene beleggingen; de app rekent de vrijstelling niet.`);
    regels.push({
      bron: 'handmatig',
      omschrijving: m.description,
      soort: m.kind,
      saldo: m.amount_cents,
      aandeelPct: m.share_pct,
      telt: m.kind === 'uitsluiten' ? 0 : Math.round((m.amount_cents * m.share_pct) / 100),
      subsoort: m.subkind ?? null,
    });
  }
  if (!data.balances) {
    check(
      regels.length ? 'let-op' : 'todo',
      `Box 3: Firefly heeft geen saldi op ${nl(data.peildatum)} (huishoudboekje begint op ${nl(data.ledgerStart)}). Vul alle rekeningen, beleggingen en schulden op 1 januari handmatig in (jaaropgaven van de banken).`,
    );
  } else {
    check('let-op', 'Box 3: rekeningen uit het huishoudboekje zijn standaard "banktegoed". Zet beleggingsrekeningen op "overig" en gezamenlijke rekeningen op het juiste aandeel.');
  }
  check('let-op', 'Box 3: rekeningen die niet in het huishoudboekje staan toevoegen (bijvoorbeeld een rekening zonder koppeling, beleggingen, vorderingen, contant geld boven de vrijstelling).');

  const persons = partnerJaar ? 2 : 1;
  const bank = regels.filter((r) => r.soort === 'bank').reduce((a, r) => a + r.telt, 0);
  const overig = regels.filter((r) => r.soort === 'overig').reduce((a, r) => a + r.telt, 0);

  // --- check against the vooraf ingevulde gegevens of the Belastingdienst ------------------------
  if (data.via.length) {
    const via = data.via.flatMap((v) => v.posten);
    const totalOf = (k: string) => via.filter((p) => p.key === k).reduce((a, p) => a + Math.abs(p.cents), 0);
    const has = (k: string) => via.some((p) => p.key === k);
    const ewRente = eigenWoning ? eigenWoning.renteGebruikt : 0;
    const compare: [string, string, number][] = [
      ['loon', 'Loon', inputs.inkomen.loon.reduce((a, l) => a + euroToCents(l.bedrag), 0)],
      ['loonheffing', 'Ingehouden loonheffing', inputs.inkomen.loon.reduce((a, l) => a + euroToCents(l.loonheffing), 0)],
      ['bank', `Banktegoeden op ${nl(data.peildatum)}`, regels.filter((r) => r.soort === 'bank').reduce((a, r) => a + r.saldo, 0)],
      ['woz', 'WOZ-waarde', inputs.eigenWoning.wozWaarde !== null ? euroToCents(inputs.eigenWoning.wozWaarde) : 0],
      ['hypotheekrente', 'Hypotheekrente', ewRente],
      ['dividendbelasting', 'Dividendbelasting', dBelasting],
    ];
    const diffs: string[] = [];
    let same = 0;
    for (const [k, label, app] of compare) {
      if (!has(k)) continue;
      const v = totalOf(k);
      if (Math.abs(v - app) <= 100) same++;
      else diffs.push(`${label}: vooraf ingevuld ${euroText(v)}, in de app ${euroText(app)}`);
    }
    if (diffs.length) check('let-op', `Vooraf ingevulde gegevens wijken af. ${diffs.join('; ')}. Kijk welke klopt (de Belastingdienst kan iets missen, of de app).`);
    else if (same) check('ok', `Vooraf ingevulde gegevens: ${same} ${same === 1 ? 'post komt' : 'posten komen'} overeen met de app.`);
  }
  const schulden = regels.filter((r) => r.soort === 'schuld').reduce((a, r) => a + r.telt, 0);
  const uitgesloten = regels.filter((r) => r.soort === 'uitsluiten').reduce((a, r) => a + Math.round((r.saldo * r.aandeelPct) / 100), 0);
  const schuldendrempel = params.box3.schuldendrempelPerPersoon * persons;
  const aftrekbareSchulden = Math.max(0, schulden - schuldendrempel);

  // Work in whole euros as the return does.
  const bankE = floorEuros(bank);
  const overigE = floorEuros(overig);
  const schuldE = floorEuros(aftrekbareSchulden);
  const rendementBank = pct(bankE * 100, params.box3.bankPct);
  const rendementOverig = pct(overigE * 100, params.box3.overigPct);
  const rendementSchulden = pct(schuldE * 100, params.box3.schuldPct);
  const belastbaarRendement = Math.max(0, rendementBank + rendementOverig - rendementSchulden);
  const rendementsgrondslagEuro = Math.max(0, bankE + overigE - schuldE);
  const heffingsvrijEuro = (params.box3.heffingsvrijPerPersoon * persons) / 100;
  const grondslagEuro = Math.max(0, rendementsgrondslagEuro - heffingsvrijEuro);
  const aandeelPct = rendementsgrondslagEuro > 0 ? Math.round((grondslagEuro / rendementsgrondslagEuro) * 10000) / 100 : 0;
  const voordeelEuro = floorEuros(pct(belastbaarRendement, aandeelPct));
  const belastingEuro = floorEuros(pct(voordeelEuro * 100, params.box3.tariefPct));
  const renteOntvangen = sum(t['ib-box3-rente']);
  const werkelijkOntvangen = renteOntvangen + dBruto;
  if (voordeelEuro > 0 && werkelijkOntvangen > 0 && werkelijkOntvangen < belastbaarRendement) {
    check(
      'let-op',
      'Box 3: het werkelijk ontvangen rendement lijkt lager dan het forfaitaire. Overweeg de tegenbewijsregeling (opgaaf werkelijk rendement) — let op: daarvoor telt ook koersresultaat mee.',
    );
  }
  if (partnerJaar) check('let-op', 'Fiscale partners: verdeel de box 3-grondslag en de persoonsgebonden aftrek in de aangifte zo gunstig mogelijk.');

  // --- documents (proof per input field) ------------------------------------------------------
  const docs = data.documents;
  const ewIn = inputs.eigenWoning;
  const hasValue: [DocumentField, boolean][] = [
    ['inkomen.loon', inputs.inkomen.loon.length > 0],
    ['inkomen.winst', winstUit !== null && winstUit !== 0],
    ['woning.woz', ewIn.heeftEigenWoning && ewIn.wozWaarde !== null],
    ['woning.rente', ewIn.heeftEigenWoning && ewIn.renteJaaropgave !== null],
    ['box3.bank', data.manualAssets.some((m) => m.kind === 'bank')],
    ['box3.overig', data.manualAssets.some((m) => m.kind === 'overig')],
    ['box3.schuld', data.manualAssets.some((m) => m.kind === 'schuld')],
    ['lijfrente.premie', lTotaal > 0],
    ['lijfrente.factorA', (inputs.lijfrente.rekenhulp.factorA ?? 0) > 0],
    ['dividend', dBruto > 0 || dBelasting > 0],
    ['zorgkosten', zFirefly + zExtra > 0],
  ];
  const zonderDocument = hasValue.filter(([f, v]) => v && !docs.perField[f]).map(([veld]) => ({ veld, label: DOCUMENT_FIELDS[veld] }));
  if (zonderDocument.length) {
    check('let-op', `Onderbouwing: nog geen document bij ${zonderDocument.map((z) => z.label).join(', ')} (Aangifte → Documenten).`);
  } else if (docs.total > 0) {
    check('ok', `Onderbouwing: ${docs.total} document${docs.total === 1 ? '' : 'en'} bij ${data.year}; elke ingevulde post heeft een document.`);
  }
  const nodig = data.missingDocuments.filter((m) => m.need === 'nodig');
  if (nodig.length) check('todo', `Benodigde stukken: nog ${nodig.length} nodig (${nodig.map((m) => m.title).join('; ')}). Upload ze bij Aangifte → Documenten, of zet ze op "niet van toepassing".`);
  for (const m of docs.missingFromLastYear) {
    check('todo', `Jaaropgave ${m.sender}: vorig jaar wel een document, voor ${data.year} nog niet.`);
  }
  const perVeld = (Object.keys(docs.namesPerField) as DocumentField[])
    .filter((f) => f in DOCUMENT_FIELDS)
    .map((veld) => ({ veld, label: DOCUMENT_FIELDS[veld], namen: docs.namesPerField[veld] ?? [] }))
    .sort((a, b) => Object.keys(DOCUMENT_FIELDS).indexOf(a.veld) - Object.keys(DOCUMENT_FIELDS).indexOf(b.veld));

  // --- totals and comparison -------------------------------------------------------------
  const pga =
    giftenAftrekEuro === null || zorgAftrekEuro === null
      ? null
      : giftenAftrekEuro + zorgAftrekEuro + alimentatieEuro;

  const v = inputs.vergelijking;
  const ew = eigenWoning;
  const lines: [ComparisonKey, ComparisonLine['groep'], string, string, number | null, boolean][] = [
    // [key, group, label, explanation, calculated, shown even when not applicable]
    ['loon', 'Box 1', 'Loon', 'Fiscaal loon van de jaaropgaven', floorEuros(sumLines(loon)), loon.length > 0],
    ['belastbareWinst', 'Box 1', 'Belastbare winst uit onderneming', 'Na ondernemersaftrek en MKB-winstvrijstelling', winstUit !== null ? Math.trunc(winstUit / 100) : null, winstUit !== null],
    ['eigenWoningForfait', 'Eigen woning', 'Eigenwoningforfait', 'WOZ-waarde × percentage van het jaar', ew?.forfait != null ? floorEuros(ew.forfait) : null, Boolean(ew)],
    ['eigenWoningKosten', 'Eigen woning', 'Aftrekbare kosten eigen woning', 'Betaalde hypotheekrente plus overige kosten', ew ? floorEuros(ew.renteGebruikt) + floorEuros(ew.overigeKosten) : null, Boolean(ew)],
    ['hillenAftrek', 'Eigen woning', 'Aftrek geen of geringe eigenwoningschuld', 'Hillen: alleen als het forfait hoger is dan de kosten', ew ? ew.hillenAftrek / 100 : null, Boolean(ew)],
    ['eigenWoningSaldo', 'Eigen woning', 'Saldo eigen woning', 'Forfait min kosten en Hillen (negatief = aftrek)', ew?.saldoEuro ?? null, Boolean(ew)],
    ['giftenAftrek', 'Persoonsgebonden aftrek', 'Giftenaftrek', 'Eenmalig boven de drempel plus periodiek', giftenAftrekEuro, true],
    ['zorgkostenAftrek', 'Persoonsgebonden aftrek', 'Specifieke zorgkosten', 'Boven de drempel, zonder de verhoging', zorgAftrekEuro, true],
    ['alimentatie', 'Persoonsgebonden aftrek', 'Partneralimentatie', 'Betaald, uit Firefly en handmatig', alimentatieEuro, alimentatieEuro > 0],
    ['lijfrenteAftrek', 'Inkomensvoorzieningen', 'Lijfrentepremie', 'Beperkt tot de jaarruimte', lijfrenteAftrekEuro, lTotaal > 0],
    ['dividendbelasting', 'Voorheffingen', 'Ingehouden dividendbelasting', 'Nederlandse dividendbelasting, uit tags en handmatig', dividendbelastingEuro, dBelasting > 0],
    ['box3Banktegoeden', 'Box 3', 'Bank- en spaartegoeden', `Op ${nl(data.peildatum)}, naar aandeel`, bankE, true],
    ['box3OverigeBezittingen', 'Box 3', 'Overige bezittingen', 'Beleggingen en andere bezittingen', overigE, overigE > 0],
    ['box3Schulden', 'Box 3', 'Schulden', 'Vóór de drempel', floorEuros(schulden), schulden > 0],
    ['box3Rendementsgrondslag', 'Box 3', 'Rendementsgrondslag', 'Bezittingen min aftrekbare schulden', rendementsgrondslagEuro, true],
    ['box3Grondslag', 'Box 3', 'Grondslag sparen en beleggen', 'Rendementsgrondslag min heffingsvrij vermogen', grondslagEuro, true],
    ['box3Voordeel', 'Box 3', 'Voordeel uit sparen en beleggen', 'Forfaitair rendement × aandeel in de grondslag', voordeelEuro, true],
    ['box3Belasting', 'Box 3', 'Belasting box 3', `${params.box3.tariefPct}% van het voordeel`, belastingEuro, true],
  ];
  const proef: ComparisonLine[] = [];
  const vergelijking: Comparison[] = [];
  for (const [key, groep, post, toelichting, berekend, relevant] of lines) {
    const ingediend = v[key];
    if (!relevant && ingediend === undefined) continue;
    const verschil = berekend === null || ingediend === undefined ? null : Math.round((berekend - ingediend) * 100) / 100;
    const ok = ingediend === undefined ? null : verschil !== null && Math.abs(verschil) <= 1;
    proef.push({ key, groep, post, toelichting, berekendEuro: berekend, ingediendEuro: ingediend ?? null, verschilEuro: verschil, ok });
    if (ingediend !== undefined) {
      vergelijking.push({ post, berekendEuro: berekend, ingediendEuro: ingediend, verschilEuro: verschil, ok: ok === true });
    }
  }
  if (vergelijking.length) {
    const bad = vergelijking.filter((c) => !c.ok);
    check(bad.length ? 'let-op' : 'ok', bad.length ? `Vergelijking met de ingediende aangifte: ${bad.length} van ${vergelijking.length} posten wijken af.` : `Vergelijking met de ingediende aangifte: alle ${vergelijking.length} posten kloppen (±€ 1).`);
  }

  // order: todo first, then let-op, then ok
  const order: Record<CheckStatus, number> = { todo: 0, 'let-op': 1, ok: 2 };
  checklist.sort((a, b) => order[a.status] - order[b.status]);

  return {
    year: data.year,
    generatedAt: now.toISOString(),
    fiscalPartner: inputs.fiscalPartner,
    coverage: data.coverage,
    coverageComplete: data.coverageComplete,
    ledgerStart: data.ledgerStart,
    onderneming: ond,
    inkomen: {
      loon: loon.map((l) => ({ omschrijving: l.omschrijving, bedrag: euroToCents(l.bedrag), loonheffing: euroToCents(l.loonheffing) })),
      loonheffing: loon.reduce((a, l) => a + euroToCents(l.loonheffing), 0),
      winstUitOnderneming: winstUit,
      overig: overigeInkomsten.map((l) => ({ omschrijving: l.omschrijving, bedrag: euroToCents(l.bedrag) })),
      totaalBekend,
    },
    eigenWoning,
    giften: {
      eenmaligFirefly,
      eenmaligExtra,
      eenmaligTotaal,
      periodiek,
      drempel: gDrempel,
      maximum: gMax,
      aftrekEenmalig: gAftrekEenmalig,
      aftrekEuro: giftenAftrekEuro,
    },
    zorgkosten: { firefly: zFirefly, extra: zExtra, vergoed: zVergoed, totaal: zTotaal, drempel: zDrempel, aftrekEuro: zorgAftrekEuro },
    lijfrente: { firefly: lFirefly, extra: lExtra, totaal: lTotaal, ruimte: lRuimte, ruimteBron, rekenhulp, aftrekEuro: lijfrenteAftrekEuro },
    dividend: {
      brutoFirefly: dBrutoFirefly,
      extraBruto: dExtraBruto,
      bruto: dBruto,
      belastingFirefly: dBelastingFirefly,
      extraBelasting: dExtraBelasting,
      belasting: dBelasting,
      belastingEuro: dividendbelastingEuro,
    },
    alimentatie: { firefly: aFirefly, extra: aExtra, totaalEuro: alimentatieEuro },
    box3: {
      peildatum: data.peildatum,
      bronFirefly: data.balances !== null,
      regels,
      bank,
      overig,
      schulden,
      schuldendrempel,
      aftrekbareSchulden,
      rendementsgrondslagEuro,
      heffingsvrijEuro,
      grondslagEuro,
      rendementBank,
      rendementOverig,
      rendementSchulden,
      belastbaarRendement,
      aandeelPct,
      voordeelEuro,
      belastingEuro,
      renteOntvangen,
      werkelijkOntvangen,
      uitgesloten,
    },
    documenten: { totaal: docs.total, perVeld, zonderDocument },
    historie,
    totalen: { persoonsgebondenAftrekEuro: pga },
    vergelijking,
    proef,
    checklist,
    transacties: data.tagged,
    parameters: params,
  };
}

/**
 * Jaarruimte (art. 3.127 Wet IB 2001): pct × premiegrondslag − multiplier × factor A, where the
 * premiegrondslag is min(income of the previous year, aftoppingsgrens) − franchise. Premium above
 * the jaarruimte may use the reserveringsruimte (unused jaarruimte of the previous years) up to the
 * yearly maximum. The FOR (oudedagsreserve) no longer exists, so it does not reduce the jaarruimte.
 */
export function jaarruimte(
  p: YearParams['lijfrente'],
  r: TaxYearInputs['lijfrente']['rekenhulp'],
  previousYearIncome: number | null,
  premie: number,
): Jaarruimte {
  const own = r.inkomenVorigJaar !== null ? euroToCents(r.inkomenVorigJaar) : null;
  const inkomen = own ?? previousYearIncome;
  const inkomenBron: Jaarruimte['inkomenBron'] = own !== null ? 'invoer' : previousYearIncome !== null ? 'vorig jaar' : null;
  const factorA = r.factorA !== null ? euroToCents(r.factorA) : null;
  const premiegrondslag = inkomen !== null ? Math.max(0, Math.min(inkomen, p.aftoppingsgrens) - p.franchise) : null;
  let ruimte: number | null = null;
  if (premiegrondslag !== null && factorA !== null) {
    ruimte = Math.max(0, Math.round((premiegrondslag * p.pct) / 100 - factorA * p.factorAMultiplier));
    ruimte = Math.min(ruimte, p.maxJaarruimte);
  }
  const onbenut = euroToCents(r.onbenut);
  const reserveringBruikbaar = Math.min(onbenut, p.maxReserveringsruimte);
  const benutJaarruimte = ruimte !== null ? Math.min(premie, ruimte) : 0;
  const benutReservering = ruimte !== null ? Math.min(Math.max(0, premie - ruimte), reserveringBruikbaar) : 0;
  return {
    inkomen,
    inkomenBron,
    premiegrondslag,
    factorA,
    jaarruimte: ruimte,
    onbenut,
    maxReservering: p.maxReserveringsruimte,
    reserveringBruikbaar,
    benutJaarruimte,
    benutReservering,
    nietBenut: ruimte !== null ? ruimte - benutJaarruimte : null,
  };
}
