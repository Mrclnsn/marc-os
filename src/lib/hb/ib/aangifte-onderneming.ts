import type { AppContext } from '../context';
import { kia, onderneming, type Onderneming } from './calculate';
import { type BalanceLedger, type LedgerInfo, type PlLine, priveLedgers, type PriveRichting, storedMoneybirdYear } from './moneybird';
import { paramsFor } from './params';
import { getInputs } from './service';

/**
 * The fields of the Belastingdienst return for an ondernemer (winst-en-verliesrekening, balans,
 * KIA, privé, niet-aftrekbare kosten, toelaatbare reserves), filled from the last Moneybird fetch.
 *
 * Every ledger account goes to one field: Marc's own choice first (bd_mapping), then its RGS code in
 * Moneybird (taxonomy_item.code), then the Moneybird account type and the name. Amounts in whole
 * euros per field, as on the return; totals are the sum of the rounded fields.
 *
 * TE CONTROLEREN: the RGS prefixes below follow RGS 3.5 as far as known; check them against the own
 * administration (the page shows per field which ledger accounts it holds and how they were placed).
 */

export type Side = 'baat' | 'last';
export type WvSection = 'opbrengsten' | 'inkoop' | 'personeel' | 'afschrijvingen' | 'waardeveranderingen' | 'overig' | 'financieel' | 'buitengewoon';
export type BalansSide = 'activa' | 'passiva';

export interface WvField {
  key: string;
  section: WvSection;
  label: string;
  /** baat raises the profit, last lowers it (entered as a positive amount on the return). */
  side: Side;
}
export interface BalansField {
  key: string;
  side: BalansSide;
  group: string;
  label: string;
}

export const WV_SECTIONS: { key: WvSection; title: string }[] = [
  { key: 'opbrengsten', title: 'Opbrengsten' },
  { key: 'inkoop', title: 'Inkoopkosten en uitbesteed werk' },
  { key: 'personeel', title: 'Personeelskosten' },
  { key: 'afschrijvingen', title: 'Afschrijvingen' },
  { key: 'waardeveranderingen', title: 'Waardeveranderingen' },
  { key: 'overig', title: 'Overige bedrijfskosten' },
  { key: 'financieel', title: 'Financiële baten en lasten' },
  { key: 'buitengewoon', title: 'Buitengewone baten en lasten' },
];

const wv = (section: WvSection, side: Side, list: [string, string][]): WvField[] => list.map(([key, label]) => ({ key, section, side, label }));

/** Exactly the fields of the online aangifte 2025 (checked in Marc's concept, 21-10), in their order. */
export const WV_FIELDS: WvField[] = [
  ...wv('opbrengsten', 'baat', [
    ['omzet', 'Opbrengsten uit leveringen en diensten'],
    ['loonOpbrengsten', 'Loon dat bij de opbrengsten van deze onderneming hoort'],
    ['voorraadmutatie', 'Wijziging in voorraden gereed product en onderhanden werk'],
    ['geactiveerd', 'Geactiveerde productie voor het eigen bedrijf'],
    ['overigeOpbrengsten', 'Overige opbrengsten'],
  ]),
  ...wv('inkoop', 'last', [
    ['inkoopwaarde', 'Kosten van grond- en hulpstoffen en inkoopprijs van de verkopen'],
    ['uitbesteed', 'Kosten van uitbesteed werk en andere externe kosten'],
  ]),
  ...wv('personeel', 'last', [
    ['lonen', 'Lonen en salarissen'],
    ['sociaal', 'Sociale lasten'],
    ['pensioen', 'Pensioenlasten'],
    ['overigPersoneel', 'Overige personeelskosten'],
  ]),
  ...wv('personeel', 'baat', [['uitkeringenSubsidies', 'Ontvangen uitkeringen en subsidies']]),
  ...wv('afschrijvingen', 'last', [
    ['afsGoodwill', 'Goodwill'],
    ['afsImmaterieel', 'Overige immateriële vaste activa'],
    ['afsGebouwen', 'Gebouwen en terreinen'],
    ['afsMachines', 'Machines en installaties'],
    ['afsAnder', 'Overige materiële vaste activa'],
  ]),
  ...wv('waardeveranderingen', 'last', [
    ['wvVast', 'Overige waardeveranderingen van immateriële en materiële vaste activa'],
    ['wvVlottend', 'Bijzondere waardeveranderingen van vlottende activa'],
  ]),
  ...wv('overig', 'last', [
    ['auto', 'Auto- en transportkosten'],
    ['huisvesting', 'Huisvestingskosten'],
    ['onderhoud', 'Onderhoudskosten van overige materiële vaste activa'],
    ['verkoop', 'Verkoopkosten'],
    ['anderKosten', 'Andere kosten'],
  ]),
  ...wv('financieel', 'baat', [
    ['rentebaten', 'Opbrengsten banktegoeden'],
    ['dividend', 'Ontvangen dividend'],
    ['kwijtschelding', 'Kwijtscheldingswinst'],
    ['wvVorderingen', 'Waardeverandering van vorderingen'],
    ['wvEffecten', 'Waardeverandering van effecten'],
    ['finVorderingen', 'Opbrengsten van overige vorderingen'],
  ]),
  ...wv('financieel', 'last', [['rentelasten', 'Betaalde rente en andere kosten van schulden']]),
  ...wv('buitengewoon', 'baat', [
    ['terugkeerPositief', 'Opheffing positieve terugkeerreserve'],
    ['boekwinst', 'Boekwinst op activa'],
    ['overigeBaten', 'Overige buitengewone baten'],
  ]),
  ...wv('buitengewoon', 'last', [
    ['afboekingHir', 'Afboeking herinvesteringsreserve op gekochte activa'],
    ['terugkeerNegatief', 'Opheffing negatieve terugkeerreserve'],
    ['boekverlies', 'Boekverlies op activa'],
    ['overigeLasten', 'Overige buitengewone lasten'],
  ]),
];

const bal = (side: BalansSide, group: string, list: [string, string][]): BalansField[] => list.map(([key, label]) => ({ key, side, group, label }));

export const BALANS_FIELDS: BalansField[] = [
  ...bal('activa', 'Immateriële vaste activa', [
    ['goodwill', 'Goodwill'],
    ['immaterieel', 'Overige immateriële vaste activa'],
  ]),
  ...bal('activa', 'Materiële vaste activa', [
    ['gebouwen', 'Gebouwen en terreinen'],
    ['machines', 'Machines en installaties'],
    ['bedrijfsmiddelen', 'Andere vaste bedrijfsmiddelen'],
  ]),
  ...bal('activa', 'Financiële vaste activa', [['financieleVa', 'Financiële vaste activa']]),
  ...bal('activa', 'Vlottende activa', [
    ['voorraden', 'Voorraden, zonder onderhanden werk'],
    ['onderhanden', 'Onderhanden werk'],
    ['vorderingBtw', 'Vordering omzetbelasting'],
    ['debiteuren', 'Vorderingen op handelsdebiteuren'],
    ['vorderingen', 'Overige vorderingen'],
    ['effecten', 'Effecten'],
    ['liquide', 'Liquide middelen'],
  ]),
  ...bal('passiva', 'Eigen vermogen', [['ondernemingsvermogen', 'Ondernemingsvermogen']]),
  ...bal('passiva', 'Fiscale reserves', [
    ['herinvestering', 'Herinvesteringsreserve'],
    ['kostenegalisatie', 'Kostenegalisatiereserve'],
    ['oudedagsreserve', 'Oudedagsreserve'],
  ]),
  ...bal('passiva', 'Voorzieningen', [['voorzieningen', 'Voorzieningen']]),
  ...bal('passiva', 'Schulden', [
    ['langlopend', 'Langlopende schulden'],
    ['leveranciers', 'Schulden aan leveranciers en handelskredieten'],
    ['loonheffingen', 'Schulden loonheffingen'],
    ['omzetbelasting', 'Schulden omzetbelasting'],
    ['kortlopend', 'Overige kortlopende schulden'],
  ]),
];

const WV_KEYS = new Set(WV_FIELDS.map((f) => f.key));
const BALANS_KEYS = new Set(BALANS_FIELDS.map((f) => f.key));

export type How = 'eigen keuze' | 'RGS' | 'soort en naam';

// --- automatic placement -------------------------------------------------------------------------

const AUTO = /(auto|brandstof|benzine|diesel|laadkosten|lease|wegenbelasting|motorrijtuig|parkeer|tol|vervoer|transport|reiskosten|ov-|trein|kilometer)/i;
const HUIS = /(huur|huisvesting|energie|elektra|gas\b|water|kantoorruimte|werkplek|schoonmaak|gemeentelijke|onroerende)/i;
const VERKOOP = /(reclame|marketing|advertent|website|representatie|relatiegeschenk|verkoop|acquisitie|beurs|sponsor)/i;
const ONDERHOUD = /(onderhoud|reparatie|gereedschap|kleine aanschaf|machine)/i;
const GEBOUW = /(gebouw|pand|terrein|grond|verbouwing)/i;
const MACHINE = /(machine|installatie)/i;
const GOODWILL = /goodwill/i;
const IMMAT = /(immateri|software|licentie|ontwikkelingskosten|octrooi|merk)/i;
const LIQUIDE = /(bank|kas\b|kasgeld|rekening.?courant|spaar|paypal|stripe|mollie|betaalrekening|zakelijke rekening)/i;

function fromRgs(code: string, name: string, effect: number): string | null {
  const c = code;
  const p = (x: string) => c.startsWith(x);
  // Winst-en-verliesrekening
  if (p('WOmz')) return 'omzet';
  if (p('WWiv')) return 'voorraadmutatie';
  if (p('WAkt') || p('WGep')) return 'geactiveerd';
  if (p('WOvb') || p('WOvo') || p('WOvt')) return 'overigeOpbrengsten';
  if (p('WKpr')) return /(uitbesteed|onderaanneming|derden|inhuur|freelance)/i.test(name) || p('WKprKuw') || p('WKprUit') ? 'uitbesteed' : 'inkoopwaarde';
  if (p('WPerLes')) return 'lonen';
  if (p('WPerSol')) return 'sociaal';
  if (p('WPerPen')) return 'pensioen';
  if (p('WPer')) return 'overigPersoneel';
  if (p('WAfsAiv') || p('WAfsImm')) return GOODWILL.test(name) ? 'afsGoodwill' : 'afsImmaterieel';
  if (p('WAfs')) return GOODWILL.test(name) ? 'afsGoodwill' : GEBOUW.test(name) ? 'afsGebouwen' : MACHINE.test(name) ? 'afsMachines' : IMMAT.test(name) ? 'afsImmaterieel' : 'afsAnder';
  if (p('WWvv') || p('WWvi') || p('WWvm') || p('WWvr') || p('WBwv')) return /(vlottend|voorraad|debiteur|vordering)/i.test(name) ? 'wvVlottend' : 'wvVast';
  if (p('WBedAut') || p('WBedTra') || p('WBedVer')) return 'auto';
  if (p('WBedHui')) return 'huisvesting';
  if (p('WBedOnd') || p('WBedEem') || p('WBedExp')) return 'onderhoud';
  if (p('WBedVkk') || p('WBedVko')) return 'verkoop';
  if (p('WBed') || p('WBel')) return 'anderKosten';
  if (p('WFbe') || p('WFin')) return financieel(name, effect);
  if (p('WBui') || p('WBbl')) return buitengewoon(name, effect);
  // Balans
  if (p('BIva')) return GOODWILL.test(name) || p('BIvaGoo') ? 'goodwill' : 'immaterieel';
  if (p('BMvaBeg') || p('BMvaTer') || p('BMvaBou')) return 'gebouwen';
  if (p('BMvaMei') || p('BMvaMac')) return 'machines';
  if (p('BMva') || p('BVas')) return GEBOUW.test(name) ? 'gebouwen' : MACHINE.test(name) ? 'machines' : 'bedrijfsmiddelen';
  if (p('BFva')) return 'financieleVa';
  if (p('BVrdOnd') || p('BPro')) return 'onderhanden';
  if (p('BVrd')) return /onderhanden/i.test(name) ? 'onderhanden' : 'voorraden';
  if (p('BVor')) return 'vorderingen';
  if (p('BEff')) return 'effecten';
  if (p('BLim')) return 'liquide';
  if (p('BEiv')) return reserve(name) ?? 'ondernemingsvermogen';
  if (p('BVrz')) return 'voorzieningen';
  if (p('BLas')) return 'langlopend';
  if (p('BSch')) return 'kortlopend';
  return null;
}

function financieel(name: string, effect: number): string {
  if (/(waarde|koers)/i.test(name)) return /(effect|aandel|obligatie)/i.test(name) ? 'wvEffecten' : 'wvVorderingen';
  if (/kwijtschel/i.test(name)) return 'kwijtschelding';
  if (/dividend/i.test(name) && effect >= 0) return 'dividend';
  if (/(lening|vordering)/i.test(name) && effect >= 0) return 'finVorderingen';
  return effect >= 0 ? 'rentebaten' : 'rentelasten';
}
function buitengewoon(name: string, effect: number): string {
  if (/boekwinst/i.test(name)) return 'boekwinst';
  if (/boekverlies/i.test(name)) return 'boekverlies';
  return effect >= 0 ? 'overigeBaten' : 'overigeLasten';
}
function reserve(name: string): string | null {
  if (/herinvestering/i.test(name)) return 'herinvestering';
  if (/(kostenegalisatie|egalisatie)/i.test(name)) return 'kostenegalisatie';
  if (/oudedag/i.test(name)) return 'oudedagsreserve';
  return null;
}

const BTW = /(btw|omzetbelasting|vat\b)/i;
/** Splits receivables and short-term debts into the lines the return asks for (21-10). */
function refineBalans(field: string, name: string, rgs: string | null): string {
  if (field === 'vorderingen') {
    if (BTW.test(name) || rgs?.startsWith('BVorBtw')) return 'vorderingBtw';
    if (/debiteur/i.test(name) || rgs?.startsWith('BVorDeb')) return 'debiteuren';
    return 'vorderingen';
  }
  if (field === 'kortlopend') {
    if (BTW.test(name) || rgs?.startsWith('BSchBtw') || rgs?.startsWith('BSchOmz')) return 'omzetbelasting';
    if (/loonheffing/i.test(name) || rgs?.startsWith('BSchLhe') || rgs?.startsWith('BSchLoo')) return 'loonheffingen';
    if (/(crediteur|leverancier|handelskrediet)/i.test(name) || rgs?.startsWith('BSchCre') || rgs?.startsWith('BSchSam')) return 'leveranciers';
    return 'kortlopend';
  }
  return field;
}

/** Without RGS: the Moneybird group (P&L) or balance section, then words in the name. */
function fromTypeAndName(group: string, name: string, effect: number): string {
  switch (group) {
    case 'revenue':
      return /(overig|subsidie|vergoeding|bonus|doorberekend)/i.test(name) ? 'overigeOpbrengsten' : 'omzet';
    case 'direct_costs':
      return /(uitbesteed|onderaanneming|derden|inhuur|freelance)/i.test(name) ? 'uitbesteed' : 'inkoopwaarde';
    case 'expenses':
    case 'other_income_expenses': {
      if (/afschrijving/i.test(name)) return GOODWILL.test(name) ? 'afsGoodwill' : GEBOUW.test(name) ? 'afsGebouwen' : MACHINE.test(name) ? 'afsMachines' : IMMAT.test(name) ? 'afsImmaterieel' : 'afsAnder';
      if (/(boekwinst|boekverlies|buitengewo)/i.test(name)) return buitengewoon(name, effect);
      if (/(rente|dividend|financier)/i.test(name)) return financieel(name, effect);
      if (/(loon|lonen|salaris)/i.test(name)) return 'lonen';
      if (/sociale lasten/i.test(name)) return 'sociaal';
      if (/(personeel|kantine|werkkleding|opleiding personeel)/i.test(name)) return 'overigPersoneel';
      if (AUTO.test(name)) return 'auto';
      if (HUIS.test(name)) return 'huisvesting';
      if (VERKOOP.test(name)) return 'verkoop';
      if (ONDERHOUD.test(name)) return 'onderhoud';
      if (group === 'other_income_expenses' && effect > 0) return 'overigeOpbrengsten';
      return 'anderKosten';
    }
    case 'non_current_assets':
      return GOODWILL.test(name) ? 'goodwill' : IMMAT.test(name) ? 'immaterieel' : GEBOUW.test(name) ? 'gebouwen' : MACHINE.test(name) ? 'machines' : /(lening|deelneming|financi)/i.test(name) ? 'financieleVa' : 'bedrijfsmiddelen';
    case 'current_assets':
      return /onderhanden/i.test(name) ? 'onderhanden' : /voorraad/i.test(name) ? 'voorraden' : /effect/i.test(name) ? 'effecten' : LIQUIDE.test(name) ? 'liquide' : 'vorderingen';
    case 'equity':
    case 'open_years':
      return reserve(name) ?? 'ondernemingsvermogen';
    case 'provisions':
      return reserve(name) ?? 'voorzieningen';
    case 'non_current_liabilities':
      return 'langlopend';
    case 'current_liabilities':
      return 'kortlopend';
    default:
      return effect >= 0 ? 'overigeOpbrengsten' : 'anderKosten';
  }
}

const GROUP_KEY: Record<string, string> = { Omzet: 'revenue', 'Directe kosten': 'direct_costs', Kosten: 'expenses', 'Overige baten en lasten': 'other_income_expenses' };

// --- mapping overrides -----------------------------------------------------------------------------

export class MappingError extends Error {}

export async function mappings(ctx: AppContext): Promise<Map<string, string>> {
  const rows = await ctx.db.prepare('SELECT ledger_id, field FROM bd_mapping').all() as { ledger_id: string; field: string }[];
  return new Map(rows.map((r) => [r.ledger_id, r.field]));
}

/** Marc's choice for a ledger account; null puts it back on the automatic placement. */
export async function setMapping(ctx: AppContext, year: number, ledgerId: string, field: string | null): Promise<void> {
  if (field === null) {
    await ctx.db.prepare('DELETE FROM bd_mapping WHERE ledger_id = ?').run(ledgerId);
    return;
  }
  const mb = await storedMoneybirdYear(ctx, year);
  const inWv = mb?.lines.some((l) => l.ledgerId === ledgerId) ?? false;
  const inBalans = [...(mb?.balanceLedgers?.begin ?? []), ...(mb?.balanceLedgers?.end ?? [])].some((b) => b.ledgerId === ledgerId);
  if (!inWv && !inBalans) throw new MappingError('Deze grootboekrekening staat niet in de opgehaalde cijfers van dit jaar.');
  if (inWv && !WV_KEYS.has(field)) throw new MappingError('Kies een veld van de winst-en-verliesrekening.');
  if (!inWv && !BALANS_KEYS.has(field)) throw new MappingError('Kies een veld van de balans.');
  await ctx.db
    .prepare(`INSERT INTO bd_mapping (ledger_id, field, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(ledger_id) DO UPDATE SET field = excluded.field, updated_at = excluded.updated_at`)
    .run(ledgerId, field);
}

// --- the overview --------------------------------------------------------------------------------

export interface Source {
  ledgerId: string | null;
  name: string;
  cents: number;
  how: How;
  rgs: string | null;
}
export interface WvFieldOut extends WvField {
  euro: number;
  sources: Source[];
}
export interface BalansFieldOut extends BalansField {
  begin: number;
  end: number;
  sources: { ledgerId: string; name: string; begin: number; end: number; how: How; rgs: string | null }[];
}
export interface Check {
  ok: boolean;
  tekst: string;
}

const euro = (cents: number) => Math.round(cents / 100);

export interface OndernemingAangifte {
  year: number;
  available: boolean;
  reason?: string;
  administration?: string;
  fetchedAt?: string;
  /** The fetch is from before the field overview: no ledger ids or balance per ledger. */
  needsRefetch?: boolean;
  wv?: {
    sections: { key: WvSection; title: string; fields: WvFieldOut[]; totaal: number }[];
    /** Saldo winst-en-verliesrekening (whole euros). */
    saldo: number;
    moneybird: number;
  };
  balans?: null | {
    activa: { groups: { group: string; fields: BalansFieldOut[] }[]; begin: number; end: number };
    passiva: { groups: { group: string; fields: BalansFieldOut[] }[]; begin: number; end: number };
  };
  kia?: { investeringen: number; aftrek: number; bron: 'kia' | 'handmatig' | 'geen'; items: { name: string; date: string; euro: number }[]; teKlein: { name: string; euro: number }[] };
  prive?: null | {
    vermogenBegin: number;
    vermogenEind: number;
    winst: number;
    /** Onttrekkingen minus stortingen according to the change of the equity (EV begin + winst − EV eind). */
    saldo: number;
    /** Privéonttrekkingen in geld and overige privéstortingen (whole euros); together they give the saldo. */
    onttrekkingen: number;
    stortingen: number;
    /** 'moneybird': from debit and credit of the privé ledger accounts; 'saldo': only the balance was known. */
    splitsing: 'moneybird' | 'saldo';
    /** Saldo minus (onttrekkingen − stortingen) when the privé ledger accounts do not explain the saldo. */
    verschil: number;
    bijtellingAuto: number;
    priveRekeningen: { name: string; mutatie: number; onttrekking: number; storting: number }[];
  };
  nietAftrekbaar?: { regels: { omschrijving: string; euro: number }[]; totaal: number; ingevuld: boolean };
  reserves?: { regels: { label: string; begin: number; end: number; mutatie: number }[] };
  winst?: Onderneming | null;
  ledgers?: { id: string | null; name: string; where: 'wv' | 'balans'; field: string; how: How; rgs: string | null; euro: number }[];
  checks?: Check[];
  fields?: { wv: { key: string; label: string; section: string }[]; balans: { key: string; label: string; group: string }[] };
}

export interface PriveRekening {
  name: string;
  richting: PriveRichting;
  /** Change on the balance over the year (cents, credit positive), or null without a balance. */
  mutatie: number | null;
  /** Year totals from the general ledger (only fetched for a general privé account). */
  debit?: number;
  credit?: number;
}

/**
 * Privéonttrekkingen and privéstortingen separately (Marc, 25-10: "netter is de onttrekkingen en
 * stortingen los"). An account for one direction ("Onttrekkingen …", "Stortingen …", or by RGS) gives
 * its change on the balance, corrections included; a general "Privé" account gives debit as
 * onttrekking and credit as storting from the general ledger (without those, its net change).
 * A rounding difference of at most € 1 with the saldo goes into the onttrekkingen, so the two fields
 * add up to the saldo. Without privé accounts only the saldo is known, on the side it is on.
 */
export function splitPrive(rekeningen: PriveRekening[], saldo: number) {
  const perRekening: { name: string; onttrekking: number; storting: number; mutatie: number }[] = [];
  let ontt = 0;
  let stort = 0;
  for (const r of rekeningen) {
    const gl = r.debit !== undefined && r.credit !== undefined;
    const net = r.mutatie ?? (gl ? r.credit! - r.debit! : 0);
    let o = 0;
    let s = 0;
    if (r.richting === 'storting') s = net;
    else if (r.richting === 'onttrekking') o = -net;
    else if (gl && (r.debit || r.credit)) {
      o = r.debit!;
      s = r.credit!;
    } else if (net > 0) s = net;
    else o = -net;
    if (o === 0 && s === 0) continue;
    perRekening.push({ name: r.name, onttrekking: euro(o), storting: euro(s), mutatie: euro(net) });
    ontt += o;
    stort += s;
  }
  if (!perRekening.length) {
    return { onttrekkingen: Math.max(0, saldo), stortingen: Math.max(0, -saldo), splitsing: 'saldo' as const, verschil: 0, perRekening };
  }
  const stortingen = euro(stort);
  let onttrekkingen = euro(ontt);
  let verschil = saldo - (onttrekkingen - stortingen);
  if (Math.abs(verschil) <= 1) {
    onttrekkingen += verschil;
    verschil = 0;
  }
  return { onttrekkingen, stortingen, splitsing: 'moneybird' as const, verschil, perRekening };
}

export async function ondernemingAangifte(ctx: AppContext, year: number): Promise<OndernemingAangifte> {
  const mb = await storedMoneybirdYear(ctx, year);
  if (!mb) return { year, available: false, reason: 'Haal eerst de jaarcijfers op uit Moneybird (Voorinvullen → Onderneming).' };
  const own = await mappings(ctx);
  const info = new Map<string, LedgerInfo>(mb.ledgers.map((l) => [l.id, l]));
  const checks: Check[] = [];

  // Sign of "Overige baten en lasten": choose the one that makes the lines add up to the net profit.
  const sum = (g: string) => mb.lines.filter((l) => l.group === g).reduce((t, l) => t + l.cents, 0);
  const base = sum('Omzet') - sum('Directe kosten') - sum('Kosten');
  const other = mb.lines.filter((l) => !['Omzet', 'Directe kosten', 'Kosten'].includes(l.group)).reduce((t, l) => t + l.cents, 0);
  const rest = mb.netProfit - base;
  const otherSign = other !== 0 && Math.abs(rest - other) < Math.abs(rest + other) ? 1 : -1;
  const effect = (l: PlLine) => (l.group === 'Omzet' ? l.cents : l.group === 'Directe kosten' || l.group === 'Kosten' ? -l.cents : otherSign * l.cents);

  const place = (ledgerId: string | null, name: string, group: string, eff: number, where: 'wv' | 'balans'): { field: string; how: How; rgs: string | null } => {
    const li = ledgerId ? info.get(ledgerId) : undefined;
    const keys = where === 'wv' ? WV_KEYS : BALANS_KEYS;
    const mine = ledgerId ? own.get(ledgerId) : undefined;
    if (mine && keys.has(mine)) return { field: mine, how: 'eigen keuze', rgs: li?.rgs ?? null };
    const fix = (f: string) => (where === 'balans' ? refineBalans(f, name, li?.rgs ?? null) : f);
    if (li?.rgs) {
      const f = fromRgs(li.rgs, name, eff);
      if (f && keys.has(fix(f))) return { field: fix(f), how: 'RGS', rgs: li.rgs };
    }
    return { field: fix(fromTypeAndName(li?.type && where === 'wv' ? li.type : group, name, eff)), how: 'soort en naam', rgs: li?.rgs ?? null };
  };

  // Winst-en-verliesrekening
  const wvSources = new Map<string, Source[]>();
  const ledgersOut: NonNullable<OndernemingAangifte['ledgers']> = [];
  for (const l of mb.lines) {
    const eff = effect(l);
    const p = place(l.ledgerId ?? null, l.name, GROUP_KEY[l.group] ?? l.group, eff, 'wv');
    const field = WV_FIELDS.find((f) => f.key === p.field)!;
    const cents = field.side === 'baat' ? eff : -eff;
    wvSources.set(p.field, [...(wvSources.get(p.field) ?? []), { ledgerId: l.ledgerId ?? null, name: l.name, cents, how: p.how, rgs: p.rgs }]);
    ledgersOut.push({ id: l.ledgerId ?? null, name: l.name, where: 'wv', field: p.field, how: p.how, rgs: p.rgs, euro: euro(cents) });
  }
  const sections = WV_SECTIONS.map((s) => {
    const fields = WV_FIELDS.filter((f) => f.section === s.key).map((f) => {
      const sources = (wvSources.get(f.key) ?? []).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
      return { ...f, sources, euro: euro(sources.reduce((t, x) => t + x.cents, 0)) };
    });
    // Total as on the return: the sum of the fields; a section with baten and lasten shows the balance.
    // As the portal totals them: cost sections as lasten minus baten (personeel: minus uitkeringen en
    // subsidies); opbrengsten, financiële en buitengewone baten en lasten as baten minus lasten.
    const costSection = !['opbrengsten', 'financieel', 'buitengewoon'].includes(s.key);
    const totaal = fields.reduce((t, f) => t + ((f.side === 'last') === costSection ? f.euro : -f.euro), 0);
    return { key: s.key, title: s.title, fields, totaal };
  });
  const saldo = sections.flatMap((s) => s.fields).reduce((t, f) => t + (f.side === 'baat' ? f.euro : -f.euro), 0);
  const mbEuro = euro(mb.netProfit);
  checks.push(
    Math.abs(saldo - mbEuro) <= 2
      ? { ok: true, tekst: `Het saldo van de winst-en-verliesrekening (€ ${saldo.toLocaleString('nl-NL')}) sluit aan op de nettowinst in Moneybird${saldo !== mbEuro ? ' (verschil alleen door afronding op hele euro’s)' : ''}.` }
      : { ok: false, tekst: `Het saldo van de velden (€ ${saldo.toLocaleString('nl-NL')}) wijkt af van de nettowinst in Moneybird (€ ${mbEuro.toLocaleString('nl-NL')}). Haal de cijfers opnieuw op; blijft het verschil, dan mist het rapport een groep.` },
  );

  // Balans
  let balans: OndernemingAangifte['balans'] = null;
  if (mb.balanceLedgers) {
    const per = new Map<string, { name: string; begin: number; end: number; section: string }>();
    for (const [when, list] of [['begin', mb.balanceLedgers.begin], ['end', mb.balanceLedgers.end]] as const) {
      for (const b of list) {
        const cur = per.get(b.ledgerId) ?? { name: info.get(b.ledgerId)?.name ?? b.name ?? `Grootboek ${b.ledgerId}`, begin: 0, end: 0, section: b.section };
        cur[when] += b.cents;
        per.set(b.ledgerId, cur);
      }
    }
    const bSources = new Map<string, BalansFieldOut['sources']>();
    for (const [id, v] of per) {
      const p = place(id, v.name, v.section, 0, 'balans');
      bSources.set(p.field, [...(bSources.get(p.field) ?? []), { ledgerId: id, name: v.name, begin: v.begin, end: v.end, how: p.how, rgs: p.rgs }]);
      ledgersOut.push({ id, name: v.name, where: 'balans', field: p.field, how: p.how, rgs: p.rgs, euro: euro(v.end) });
      if (v.end < 0 && p.field === 'liquide') checks.push({ ok: false, tekst: `${v.name} staat op 31-12 negatief (€ ${euro(v.end).toLocaleString('nl-NL')}): een rood staande rekening hoort bij de kortlopende schulden. Kies daarvoor “Kortlopende schulden” bij de grootboekrekening.` });
    }
    const side = (s: BalansSide) => {
      const fields = BALANS_FIELDS.filter((f) => f.side === s).map((f) => {
        const sources = bSources.get(f.key) ?? [];
        return { ...f, sources, begin: euro(sources.reduce((t, x) => t + x.begin, 0)), end: euro(sources.reduce((t, x) => t + x.end, 0)) };
      });
      const groups = [...new Set(fields.map((f) => f.group))].map((g) => ({ group: g, fields: fields.filter((f) => f.group === g) }));
      return { groups, begin: fields.reduce((t, f) => t + f.begin, 0), end: fields.reduce((t, f) => t + f.end, 0) };
    };
    balans = { activa: side('activa'), passiva: side('passiva') };
    for (const [label, a, p] of [
      [`1 januari ${year}`, balans.activa.begin, balans.passiva.begin],
      [`31 december ${year}`, balans.activa.end, balans.passiva.end],
    ] as const) {
      checks.push(Math.abs(a - p) <= 3 ? { ok: true, tekst: `Balans ${label}: activa en passiva zijn gelijk (€ ${a.toLocaleString('nl-NL')}).` } : { ok: false, tekst: `Balans ${label}: activa € ${a.toLocaleString('nl-NL')}, passiva € ${p.toLocaleString('nl-NL')}. Controleer de balans in Moneybird.` });
    }
    // The totals Moneybird itself reports: the fields must add up to them.
    const t = mb.balanceLedgers.totals;
    if (t) {
      for (const [label, when] of [[`1 januari ${year}`, 'begin'], [`31 december ${year}`, 'end']] as const) {
        const want = t[when].debit;
        if (want === null) continue;
        const got = balans.activa[when];
        if (Math.abs(got - euro(want)) > 3) checks.push({ ok: false, tekst: `Balans ${label}: de velden geven activa € ${got.toLocaleString('nl-NL')}, Moneybird zelf € ${euro(want).toLocaleString('nl-NL')}. De app leest de balans niet goed; vul de balans over uit Moneybird en meld het.` });
      }
    }
  } else {
    checks.push({ ok: false, tekst: 'Geen balans opgehaald: het Moneybird-token mist de rechten voor de balans, of de cijfers zijn opgehaald vóór dit overzicht. Haal ze opnieuw op.' });
  }

  // Fiscal corrections and the profit calculation (from Aanvullen).
  const { inputs } = await getInputs(ctx, year);
  const params = paramsFor(year).ondernemer;
  const winst = onderneming(params, inputs.onderneming);
  const c = winst?.correcties ?? null;

  // Privé: what the change of the equity says, after the profit.
  let prive: OndernemingAangifte['prive'] = null;
  if (balans) {
    const ev = (w: 'begin' | 'end') => balans!.passiva.groups.find((g) => g.group === 'Eigen vermogen')!.fields.reduce((t, f) => t + f[w], 0);
    const vermogenBegin = ev('begin');
    const vermogenEind = ev('end');
    const saldo = vermogenBegin + mbEuro - vermogenEind;
    const cents = (list: BalanceLedger[] | undefined, id: string) => (list ?? []).filter((l) => l.ledgerId === id).reduce((t, l) => t + (l.side === 'credit' ? l.cents : -l.cents), 0);
    const bl = mb.balanceLedgers;
    const rekeningen: PriveRekening[] = priveLedgers(mb.ledgers).map(({ ledger, richting }) => {
      const gl = mb.priveMovements?.find((m) => m.ledgerId === ledger.id);
      return { name: ledger.name, richting, mutatie: bl ? cents(bl.end, ledger.id) - cents(bl.begin, ledger.id) : null, ...(gl ? { debit: gl.debit, credit: gl.credit } : {}) };
    });
    const split = splitPrive(rekeningen, saldo);
    const priveRekeningen = split.perRekening;
    prive = { vermogenBegin, vermogenEind, winst: mbEuro, saldo, onttrekkingen: split.onttrekkingen, stortingen: split.stortingen, splitsing: split.splitsing, verschil: split.verschil, bijtellingAuto: c ? euro(c.bijtellingAuto) : 0, priveRekeningen };
    if (split.splitsing === 'saldo' && saldo !== 0) checks.push({ ok: false, tekst: mb.ledgers.length ? 'Privé: in Moneybird is geen privérekening met boekingen herkend (eigen vermogen met RGS privé-opnamen of -stortingen, of "privé", "onttrekkingen" of "stortingen" in de naam). Alleen het saldo is bekend.' : 'Privé: alleen het saldo van onttrekkingen en stortingen is bekend. Haal de cijfers opnieuw op uit Moneybird om ze apart te zien.' });
    if (split.verschil !== 0) checks.push({ ok: false, tekst: `Privé: de privérekeningen in Moneybird geven onttrekkingen € ${split.onttrekkingen.toLocaleString('nl-NL')} en stortingen € ${split.stortingen.toLocaleString('nl-NL')}, per saldo € ${(split.onttrekkingen - split.stortingen).toLocaleString('nl-NL')}; de vermogensvergelijking geeft € ${saldo.toLocaleString('nl-NL')}. Controleer boekingen op het eigen vermogen buiten de privérekeningen (verschil € ${split.verschil.toLocaleString('nl-NL')}).` });
  }

  // Niet-aftrekbare kosten en lasten.
  const regels: { omschrijving: string; euro: number }[] = [];
  if (c) {
    if (c.gemengdBijtelling) regels.push({ omschrijving: `Gemengde kosten (voedsel, drank, representatie, congressen): ${c.gemengdMethode === '80' ? 'niet-aftrekbaar deel volgens de 80%-regeling' : 'kosten tot de drempel'}`, euro: euro(c.gemengdBijtelling) });
    for (const l of c.overige) regels.push({ omschrijving: l.omschrijving.replace(/^Moneybird: /, ''), euro: euro(l.bedrag) });
  }
  const nietAftrekbaar = { regels, totaal: regels.reduce((t, r) => t + r.euro, 0), ingevuld: c !== null };

  // KIA.
  const v = mb.voorstel;
  const investeringen = c ? c.investeringen : v.investeringen.cents;
  const aftrek = c ? c.investeringsaftrek : kia(params.kia, investeringen);
  const kiaOut = {
    investeringen: euro(investeringen),
    aftrek: euro(aftrek),
    bron: (c?.investeringsaftrekBron ?? (aftrek > 0 ? 'kia' : null) ?? 'geen') as 'kia' | 'handmatig' | 'geen',
    items: v.investeringen.items.map((i) => ({ name: i.name, date: i.date, euro: euro(i.cents) })),
    teKlein: v.investeringen.teKlein.map((i) => ({ name: i.name, euro: euro(i.cents) })),
  };

  // Toelaatbare reserves (from the balance).
  const reserves = {
    regels: (balans?.passiva.groups.find((g) => g.group === 'Fiscale reserves')?.fields ?? []).filter((f) => f.begin || f.end).map((f) => ({ label: f.label, begin: f.begin, end: f.end, mutatie: f.end - f.begin })),
  };

  if (!c) checks.push({ ok: false, tekst: 'De fiscale correcties (gemengde kosten, bijtelling auto, KIA) staan nog niet op Aanvullen: kies daar “Opnieuw invullen uit Moneybird” of vul ze in.' });
  else if (euro(c.commercieleWinst) !== mbEuro) checks.push({ ok: false, tekst: `De commerciële winst op Aanvullen (€ ${euro(c.commercieleWinst).toLocaleString('nl-NL')}) is niet de nettowinst uit Moneybird (€ ${mbEuro.toLocaleString('nl-NL')}). Vul opnieuw in uit Moneybird als de cijfers zijn bijgewerkt.` });
  const viaNaam = ledgersOut.filter((l) => l.how === 'soort en naam' && l.euro !== 0);
  if (viaNaam.length) checks.push({ ok: false, tekst: `${viaNaam.length} grootboekrekening${viaNaam.length === 1 ? '' : 'en'} zonder RGS-code in Moneybird, geplaatst op soort en naam: controleer ze hieronder (${viaNaam.slice(0, 5).map((l) => l.name).join(', ')}${viaNaam.length > 5 ? ', …' : ''}).` });
  const needsRefetch = mb.lines.some((l) => !l.ledgerId) || (mb.ledgers.length === 0 && mb.lines.length > 0);
  if (needsRefetch) checks.unshift({ ok: false, tekst: 'Deze cijfers zijn opgehaald vóór het veldenoverzicht: haal ze opnieuw op uit Moneybird voor de indeling per grootboekrekening en de balans.' });

  return {
    year,
    available: true,
    administration: mb.administration,
    fetchedAt: mb.fetchedAt,
    needsRefetch,
    wv: { sections, saldo, moneybird: mbEuro },
    balans,
    kia: kiaOut,
    prive,
    nietAftrekbaar,
    reserves,
    winst,
    ledgers: ledgersOut.sort((a, b) => a.where.localeCompare(b.where) * -1 || Math.abs(b.euro) - Math.abs(a.euro)),
    checks,
    fields: { wv: WV_FIELDS.map((f) => ({ key: f.key, label: f.label, section: WV_SECTIONS.find((s) => s.key === f.section)!.title })), balans: BALANS_FIELDS.map((f) => ({ key: f.key, label: f.label, group: `${f.side === 'activa' ? 'Activa' : 'Passiva'} · ${f.group}` })) },
  };
}
