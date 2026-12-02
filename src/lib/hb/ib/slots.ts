import type { AppContext } from '../context';
import { nameKey } from '../suggest/keys';
import type { AccountKind } from './collect';
import { type DocumentField, type DocumentKind, listDocuments, type DocumentView } from './documents';
import { parseInputs, type TaxYearInputs } from './inputs';
import { periodMap, presence, type YearPresence } from '../accounts/periods';
import { extractsForYear } from './extract/store';

const nlDate = (iso: string) => iso.split('-').reverse().map(Number).join('-');

/**
 * Required documents per tax year (Aangifte → Documenten → Benodigde stukken): everything the
 * return needs that does not come in through a bank link. The list follows from the own accounts
 * (one annual statement per bank account, one per investment account), the situation of the year
 * (employment, business, home, ...) and the input. Each slot can be uploaded directly, or marked
 * "niet van toepassing". Documents uploaded without a slot are matched on kind and sender.
 */

export const SITUATION_KEYS = ['loondienst', 'onderneming', 'eigenWoning', 'beleggingen', 'lijfrente', 'zorgkosten', 'giften', 'schulden'] as const;
export type SituationKey = (typeof SITUATION_KEYS)[number];

export const SITUATION_LABEL: Record<SituationKey, string> = {
  loondienst: 'Loon of uitkering',
  onderneming: 'Eigen onderneming',
  eigenWoning: 'Eigen woning',
  beleggingen: 'Beleggingen',
  lijfrente: 'Lijfrente of banksparen',
  zorgkosten: 'Zorgkosten aftrekken',
  giften: 'Giften aftrekken',
  schulden: 'Schulden (bijv. studieschuld)',
};

export interface Slot {
  key: string;
  group: 'Inkomen' | 'Bank en beleggingen' | 'Woning' | 'Aftrekposten' | 'Belastingdienst';
  title: string;
  /** What the document is used for. */
  why: string;
  /** Where to get it. */
  where: string;
  need: 'nodig' | 'aanbevolen';
  kind: DocumentKind;
  sender: string;
  fields: DocumentField[];
  status: 'aanwezig' | 'ontbreekt' | 'nvt';
  documents: { id: number; filename: string; sender: string }[];
  skipNote: string | null;
}

export interface Situation {
  /** Effective value: Marc's choice, else derived from the input and the accounts. */
  value: Record<SituationKey, boolean>;
  /** Only what Marc set explicitly. */
  set: Partial<Record<SituationKey, boolean>>;
}

const BANK_CODES: Record<string, string> = {
  RABO: 'Rabobank',
  ABNA: 'ABN AMRO',
  KNAB: 'Knab',
  NNBA: 'Nationale-Nederlanden',
  INGB: 'ING',
  ASNB: 'ASN Bank',
  SNSB: 'SNS',
  RBRB: 'RegioBank',
  TRIO: 'Triodos Bank',
  BUNQ: 'bunq',
  REVO: 'Revolut',
  FVLB: 'Van Lanschot',
};

/** Bank name from a Dutch IBAN (NLkk BBBB …). */
export function bankFromIban(iban: string | null | undefined): string | null {
  const m = /^NL\d{2}([A-Z]{4})/.exec((iban ?? '').replace(/\s+/g, '').toUpperCase());
  return m ? (BANK_CODES[m[1]!] ?? null) : null;
}

const slug = (s: string) => (nameKey(s) ?? s.toLowerCase()).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

/** Does a document's sender plausibly belong to this slot's sender/name? */
function sameSource(doc: DocumentView, ...names: (string | null)[]): boolean {
  const d = norm(doc.sender + ' ' + (doc.title ?? ''));
  return names.some((n) => {
    if (!n) return false;
    const first = norm(n).split(' ')[0];
    return Boolean(first && first.length >= 3 && d.includes(first));
  });
}

export async function getSituationSet(ctx: AppContext, year: number): Promise<Partial<Record<SituationKey, boolean>>> {
  const rows = await ctx.db.prepare('SELECT key, value FROM tax_situation WHERE year = ?').all(year) as { key: SituationKey; value: number }[];
  return Object.fromEntries(rows.filter((r) => (SITUATION_KEYS as readonly string[]).includes(r.key)).map((r) => [r.key, r.value === 1]));
}

export async function setSituation(ctx: AppContext, year: number, key: SituationKey, value: boolean | null): Promise<void> {
  if (value === null) await ctx.db.prepare('DELETE FROM tax_situation WHERE year = ? AND key = ?').run(year, key);
  else
    await ctx.db
      .prepare(`INSERT INTO tax_situation (year, key, value) VALUES (?, ?, ?) ON CONFLICT(year, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`)
      .run(year, key, value ? 1 : 0);
}

export async function setSkip(ctx: AppContext, year: number, slot: string, skip: boolean, note: string | null): Promise<void> {
  if (!skip) await ctx.db.prepare('DELETE FROM tax_document_skip WHERE year = ? AND slot = ?').run(year, slot);
  else
    await ctx.db
      .prepare(`INSERT INTO tax_document_skip (year, slot, note) VALUES (?, ?, ?) ON CONFLICT(year, slot) DO UPDATE SET note = excluded.note`)
      .run(year, slot, note);
}

interface OwnAccount {
  id: string;
  name: string;
  iban: string | null;
  kind: AccountKind | null;
  /** Bank name from the bank link, if any. */
  bank?: string | null;
  /** Presence in the year from the opening/closing date (absent = unknown, counts as the whole year). */
  presence?: YearPresence;
  openedOn?: string | null;
  closedOn?: string | null;
}

export interface SlotContext {
  year: number;
  inputs: TaxYearInputs;
  manualAssets: { kind: string; description: string }[];
  accounts: OwnAccount[];
  /** Banks with a manual import (e.g. NN) whose accounts are not (yet) in Firefly. */
  manualBanks: string[];
  documents: DocumentView[];
  skips: Map<string, string | null>;
  situationSet: Partial<Record<SituationKey, boolean>>;
  /** IBANs found in uploaded (read) bank statements, per document id: one statement can cover several accounts. */
  statementIbans?: Map<number, string[]>;
}

/** Pure: builds the slot list from what is known about the year. */
export function buildSlots(c: SlotContext): { situation: Situation; slots: Slot[] } {
  const i = c.inputs;
  const y = c.year;
  const derived: Record<SituationKey, boolean> = {
    loondienst: i.inkomen.loon.length > 0,
    onderneming: i.onderneming.winst !== null || i.inkomen.winstUitOnderneming !== null,
    eigenWoning: i.eigenWoning.heeftEigenWoning,
    beleggingen: c.accounts.some((a) => a.kind === 'belegging') || c.manualAssets.some((m) => m.kind === 'overig') || i.dividend.extraBruto > 0 || i.dividend.extraBelasting > 0,
    lijfrente: c.accounts.some((a) => a.kind === 'lijfrente') || c.manualAssets.some((m) => m.kind === 'uitsluiten') || i.lijfrente.extra > 0 || i.lijfrente.rekenhulp.factorA !== null,
    zorgkosten: i.zorgkosten.extra.length > 0 || i.zorgkosten.vergoed > 0,
    giften: i.giften.periodiek > 0 || i.giften.extraEenmalig.length > 0,
    schulden: c.manualAssets.some((m) => m.kind === 'schuld'),
  };
  const value = { ...derived, ...c.situationSet } as Record<SituationKey, boolean>;
  const slots: Omit<Slot, 'status' | 'documents' | 'skipNote'>[] = [];
  const add = (s: Omit<Slot, 'status' | 'documents' | 'skipNote'>) => {
    if (!slots.some((x) => x.key === s.key)) slots.push(s);
  };

  // --- Inkomen -----------------------------------------------------------------------------
  if (value.loondienst) {
    const lines = i.inkomen.loon.filter((l) => l.omschrijving.trim() && l.omschrijving !== 'Zonder omschrijving');
    if (lines.length === 0) {
      add({ key: 'loon', group: 'Inkomen', title: `Jaaropgave ${y} werkgever of uitkeringsinstantie`, why: 'Loon en ingehouden loonheffing', where: 'Werkgever of salarisportaal; staat ook in Mijn Belastingdienst', need: 'nodig', kind: 'loon', sender: '', fields: ['inkomen.loon'] });
    }
    for (const l of lines) {
      add({ key: `loon:${slug(l.omschrijving)}`, group: 'Inkomen', title: `Jaaropgave ${y} ${l.omschrijving}`, why: 'Loon en ingehouden loonheffing', where: 'Werkgever of salarisportaal', need: 'nodig', kind: 'loon', sender: l.omschrijving, fields: ['inkomen.loon'] });
    }
  }
  if (value.onderneming) {
    add({
      key: 'onderneming:jaarcijfers',
      group: 'Inkomen',
      title: `Jaarcijfers ${y} onderneming (winst-en-verliesrekening en balans)`,
      why: 'Fiscale winst; de balans voor het ondernemingsvermogen (zakelijke rekening hoort niet in box 3)',
      where: 'Moneybird: Invoer → Ophalen uit Moneybird (koppeling). Ander pakket: Rapportages, als PDF of Excel',
      need: 'nodig',
      kind: 'onderneming',
      sender: '',
      fields: ['inkomen.winst'],
    });
    add({
      key: 'onderneming:uren',
      group: 'Inkomen',
      title: `Urenregistratie ${y}`,
      why: 'Bewijs voor het urencriterium (zelfstandigenaftrek): 1.225 uur, en naast loondienst meer dan de helft van je werktijd',
      where: 'Uit Moneybird (urenregistratie) via Ophalen uit Moneybird, of een export van je eigen registratie',
      need: i.onderneming.urencriterium ? 'nodig' : 'aanbevolen',
      kind: 'onderneming',
      sender: '',
      fields: ['inkomen.uren'],
    });
  }

  // --- Bank en beleggingen ----------------------------------------------------------------------
  // Accounts that did not exist in the year need nothing; opened during the year: no balance on 1 January.
  const existing = c.accounts.filter((a) => (a.presence ?? 'heel-jaar') !== 'niet');
  const banks = existing.filter((a) => a.kind !== 'belegging' && a.kind !== 'lijfrente');
  const allBanks = c.accounts.filter((a) => a.kind !== 'belegging' && a.kind !== 'lijfrente');
  for (const a of banks) {
    const known = bankFromIban(a.iban) ?? a.bank ?? null;
    const bank = known ?? a.name;
    const late = a.presence === 'geopend' || a.presence === 'kort';
    add({
      key: `bank:${a.iban ? a.iban.replace(/\s+/g, '') : a.id}`,
      group: 'Bank en beleggingen',
      title: `Jaaroverzicht ${y} ${a.name}`,
      why: late
        ? `Geopend op ${nlDate(a.openedOn!)}: geen saldo op 1 januari, dus niet in box 3. Alleen voor de ontvangen rente`
        : a.presence === 'opgeheven'
          ? `Saldo op 1 januari ${y} (box 3; opgeheven op ${nlDate(a.closedOn!)}) en ontvangen rente`
          : `Saldo op 1 januari ${y} (box 3) en ontvangen rente`,
      where: `${known ?? 'Je bank'}: internetbankieren of app → Jaaroverzicht/jaaropgave ${y}`,
      need: late ? 'aanbevolen' : 'nodig',
      kind: 'bank',
      sender: bank,
      fields: ['box3.bank', 'box3.rente'],
    });
  }
  for (const b of c.manualBanks) {
    if (allBanks.some((a) => sameSource({ sender: bankFromIban(a.iban) ?? a.name, title: null } as DocumentView, b))) continue;
    add({ key: `bank:${slug(b)}`, group: 'Bank en beleggingen', title: `Jaaroverzicht ${y} ${b}`, why: `Saldo op 1 januari ${y} (box 3) en ontvangen rente`, where: `${b}: internetbankieren of app → Jaaroverzicht/jaaropgave ${y}`, need: 'nodig', kind: 'bank', sender: b, fields: ['box3.bank', 'box3.rente'] });
  }
  for (const m of c.manualAssets.filter((m) => m.kind === 'bank')) {
    const key = `bank:${slug(m.description)}`;
    if (slots.some((s) => s.kind === 'bank' && sameSource({ sender: s.sender + ' ' + s.title, title: null } as DocumentView, m.description))) continue;
    add({ key, group: 'Bank en beleggingen', title: `Jaaroverzicht ${y} ${m.description}`, why: `Saldo op 1 januari ${y} (box 3) en ontvangen rente`, where: 'Internetbankieren of app → Jaaroverzicht', need: 'nodig', kind: 'bank', sender: m.description, fields: ['box3.bank', 'box3.rente'] });
  }
  if (value.beleggingen) {
    const inv = existing.filter((a) => a.kind === 'belegging');
    const manual = c.manualAssets.filter((m) => m.kind === 'overig');
    for (const a of inv) {
      add({ key: `belegging:${a.id}`, group: 'Bank en beleggingen', title: `Jaaroverzicht ${y} ${a.name}`, why: `Waarde op 1 januari ${y} (box 3), dividend en ingehouden dividendbelasting`, where: `${a.name}: Rapporten → Jaaroverzicht ${y}`, need: 'nodig', kind: 'belegging', sender: a.name, fields: ['box3.overig', 'dividend'] });
    }
    for (const m of manual) {
      add({ key: `belegging:${slug(m.description)}`, group: 'Bank en beleggingen', title: `Jaaroverzicht ${y} ${m.description}`, why: `Waarde op 1 januari ${y} (box 3), dividend en ingehouden dividendbelasting`, where: 'Broker of bank: Rapporten → Jaaroverzicht', need: 'nodig', kind: 'belegging', sender: m.description, fields: ['box3.overig', 'dividend'] });
    }
    if (inv.length === 0 && manual.length === 0) {
      add({ key: 'belegging', group: 'Bank en beleggingen', title: `Jaaroverzicht ${y} beleggingsportefeuille`, why: `Waarde op 1 januari ${y} (box 3), dividend en ingehouden dividendbelasting`, where: 'Broker (bijv. DEGIRO): Rapporten → Jaaroverzicht. Eén per portefeuille', need: 'nodig', kind: 'belegging', sender: '', fields: ['box3.overig', 'dividend'] });
    }
  }
  if (value.schulden) {
    const debts = c.manualAssets.filter((m) => m.kind === 'schuld');
    for (const m of debts) {
      add({ key: `schuld:${slug(m.description)}`, group: 'Bank en beleggingen', title: `Overzicht schuld ${m.description}`, why: `Stand op 1 januari ${y} (box 3)`, where: 'Geldverstrekker of Mijn DUO', need: 'nodig', kind: 'schuld', sender: m.description, fields: ['box3.schuld'] });
    }
    if (debts.length === 0) add({ key: 'schuld', group: 'Bank en beleggingen', title: `Overzicht schulden op 1 januari ${y}`, why: 'Schulden in box 3 (studieschuld, persoonlijke lening)', where: 'Mijn DUO (jaaroverzicht), geldverstrekker', need: 'nodig', kind: 'schuld', sender: '', fields: ['box3.schuld'] });
  }

  // --- Woning ---------------------------------------------------------------------------------
  if (value.eigenWoning) {
    add({ key: 'woz', group: 'Woning', title: `WOZ-beschikking ${y} (peildatum 1-1-${y - 1})`, why: 'Eigenwoningforfait', where: 'Gemeente of belastingsamenwerking (aanslag gemeentelijke belastingen); ook op wozwaardeloket.nl', need: 'nodig', kind: 'woz', sender: '', fields: ['woning.woz'] });
    add({ key: 'hypotheek', group: 'Woning', title: `Jaaropgave ${y} hypotheek`, why: 'Betaalde hypotheekrente en de schuld op 31 december', where: 'Geldverstrekker: mijn-omgeving → Jaaropgave', need: 'nodig', kind: 'hypotheek', sender: '', fields: ['woning.rente'] });
  }

  // --- Aftrekposten ---------------------------------------------------------------------------
  add({
    key: 'zorg',
    group: 'Aftrekposten',
    title: `Declaratieoverzicht ${y} zorgverzekeraar`,
    why: value.zorgkosten ? 'Welke zorgkosten vergoed zijn, eigen risico en eigen bijdragen (alleen niet-vergoede kosten zijn aftrekbaar)' : 'Vergoedingen en eigen risico; nodig zodra je zorgkosten wilt aftrekken',
    where: 'Mijn-omgeving van de zorgverzekeraar → Declaraties → Jaaroverzicht',
    need: value.zorgkosten ? 'nodig' : 'aanbevolen',
    kind: 'zorg',
    sender: '',
    fields: ['zorgkosten'],
  });
  if (value.giften) {
    add({ key: 'giften', group: 'Aftrekposten', title: `Bewijs van giften ${y}`, why: 'Giftenaftrek: alleen ANBI\'s; bij periodieke giften de schriftelijke overeenkomst', where: 'Kwitanties, bevestigingen van het goede doel, of bankafschriften', need: 'aanbevolen', kind: 'gift', sender: '', fields: ['giften'] });
  }
  if (value.lijfrente) {
    add({ key: 'lijfrente', group: 'Aftrekposten', title: `Jaaropgave ${y} lijfrente`, why: 'Betaalde premie en de waarde op 1 januari (niet in box 3)', where: 'Verzekeraar of bank (lijfrenterekening)', need: 'nodig', kind: 'lijfrente', sender: '', fields: ['lijfrente.premie'] });
    add({ key: 'pensioen', group: 'Aftrekposten', title: `Uniform pensioenoverzicht (UPO) over ${y - 1}`, why: 'Factor A voor de jaarruimte', where: 'Pensioenfonds, of mijnpensioenoverzicht.nl', need: 'nodig', kind: 'pensioen', sender: '', fields: ['lijfrente.factorA'] });
  }

  // --- Belastingdienst --------------------------------------------------------------------------
  add({ key: 'belastingdienst:aanslag', group: 'Belastingdienst', title: `Voorlopige aanslag ${y}`, why: 'Wat je al betaalde of terugkreeg; wordt verrekend met de definitieve aanslag', where: 'Mijn Belastingdienst → Mijn aanslagen', need: 'aanbevolen', kind: 'belastingdienst', sender: 'Belastingdienst', fields: ['algemeen.aanslag'] });
  add({ key: 'belastingdienst:via', group: 'Belastingdienst', title: `Overzicht vooraf ingevulde gegevens ${y}`, why: 'Ter controle: de app vergelijkt loon, loonheffing, saldi, WOZ en hypotheekrente met wat de Belastingdienst al weet', where: 'Mijn Belastingdienst → aangifte ' + y + ' → overzicht vooraf ingevulde gegevens (opslaan als PDF)', need: 'aanbevolen', kind: 'belastingdienst', sender: 'Belastingdienst', fields: ['algemeen.via'] });
  add({ key: 'belastingdienst:vorige', group: 'Belastingdienst', title: `Aangifte ${y - 1}`, why: 'Ter vergelijking; verliezen en onbenutte aftrek uit eerdere jaren', where: 'Mijn Belastingdienst → Eerdere aangiften (PDF)', need: 'aanbevolen', kind: 'belastingdienst', sender: 'Belastingdienst', fields: ['algemeen.vorigeAangifte'] });

  // --- Match documents --------------------------------------------------------------------------
  const used = new Set<number>();
  const result: Slot[] = slots.map((s) => {
    let docs = c.documents.filter((d) => d.slot === s.key);
    // A combined statement uploaded for one account also covers the other IBANs on it.
    const iban = s.kind === 'bank' && /^bank:[A-Z]{2}\d{2}/.test(s.key) ? s.key.slice(5) : null;
    if (iban && c.statementIbans) {
      for (const d of c.documents) if (!docs.includes(d) && c.statementIbans.get(d.id)?.includes(iban)) docs.push(d);
    }
    if (docs.length === 0) {
      const sameKind = c.documents.filter((d) => !d.slot && d.kind === s.kind && !used.has(d.id));
      const siblings = slots.filter((x) => x.kind === s.kind);
      if (s.kind === 'onderneming' || s.kind === 'belastingdienst') {
        // Two slots per kind: tell them apart by the linked field.
        docs = sameKind.filter((d) => s.fields.some((f) => d.fields.includes(f)));
      } else if (siblings.length === 1) {
        docs = sameKind;
      } else {
        docs = sameKind.filter((d) => sameSource(d, s.sender, s.title.replace(/^.*\d{4} /, '')));
      }
    }
    for (const d of docs) used.add(d.id);
    const skipped = c.skips.has(s.key);
    return {
      ...s,
      status: docs.length ? 'aanwezig' : skipped ? 'nvt' : 'ontbreekt',
      documents: docs.map((d) => ({ id: d.id, filename: d.filename, sender: d.sender })),
      skipNote: skipped ? (c.skips.get(s.key) ?? null) : null,
    };
  });
  return { situation: { value, set: c.situationSet }, slots: result };
}

/** Gathers what is known about the year and builds the slot list. */
export async function requiredDocuments(ctx: AppContext, year: number) {
  const row = await ctx.db.prepare('SELECT inputs FROM tax_year WHERE year = ?').get(year) as { inputs: string } | undefined;
  const inputs = parseInputs(row?.inputs ?? '{}');
  const kinds = Object.fromEntries((await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: AccountKind }[]).map((r) => [r.account_id, r.kind]));
  let accounts: OwnAccount[] = [];
  const periods = await periodMap(ctx);
  try {
    accounts = (await ctx.ff.listAccounts('asset'))
      // A closed (inactive) account still needs a jaaroverzicht for the years it existed.
      .filter((a) => (a.attributes.active !== false || periods[a.id]?.closedOn) && a.attributes.account_role !== 'cashWalletAsset')
      .map((a) => ({
        id: a.id,
        name: a.attributes.name,
        iban: a.attributes.iban || null,
        kind: kinds[a.id] ?? null,
        presence: presence(periods[a.id], year),
        openedOn: periods[a.id]?.openedOn ?? null,
        closedOn: periods[a.id]?.closedOn ?? null,
      }));
  } catch {
    // Firefly unreachable: the list still works with the manual input.
  }
  const allConns = await ctx.db.prepare(`SELECT bank, account_ids, method FROM bank_connection`).all() as { bank: string; account_ids: string; method: string }[];
  for (const cn of allConns) for (const id of JSON.parse(cn.account_ids || '[]') as string[]) {
    const a = accounts.find((x) => x.id === id);
    if (a) a.bank = cn.bank;
  }
  const conns = allConns.filter((cn) => cn.method === 'handmatig');
  const inFirefly = new Set(accounts.map((a) => a.id));
  const manualBanks = conns.filter((cn) => !(JSON.parse(cn.account_ids || '[]') as string[]).some((id) => inFirefly.has(id))).map((cn) => cn.bank);
  const manualAssets = await ctx.db.prepare('SELECT kind, description FROM manual_asset WHERE year = ?').all(year) as { kind: string; description: string }[];
  const skips = new Map((await ctx.db.prepare('SELECT slot, note FROM tax_document_skip WHERE year = ?').all(year) as { slot: string; note: string | null }[]).map((r) => [r.slot, r.note]));
  const statementIbans = new Map<number, string[]>();
  for (const [id, e] of await extractsForYear(ctx, year)) {
    const r = e.result?.recognized;
    if (r?.type === 'bank') statementIbans.set(id, r.accounts.map((a) => a.iban).filter((x): x is string => Boolean(x)));
  }
  return buildSlots({ year, inputs, manualAssets, accounts, manualBanks, documents: await listDocuments(ctx, year), skips, situationSet: await getSituationSet(ctx, year), statementIbans });
}
