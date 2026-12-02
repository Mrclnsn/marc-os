import { z } from 'zod';
import { coverageOf, covers } from '../import/coverage';
import type { ZorgBank } from './zorg';
import { docProposals } from './extract/proposals';
import { onFirstJanuary, periodMap, presence } from '../accounts/periods';
import type { IbTag } from '../constants';
import type { AppContext } from '../context';
import { tx } from '../db/index';
import { toCents } from '../money';
import { nameKey } from '../suggest/keys';
import { collect, itemKey, type TaggedItem } from './collect';
import { getHistoryImport } from './history';
import type { TaxYearInputs } from './inputs';
import { applyMoneybird, moneybirdConfigured, storedMoneybirdYear } from './moneybird';
import { getInputs, saveInputs } from './service';
import { bankFromIban, requiredDocuments, SITUATION_KEYS, SITUATION_LABEL, type Slot } from './slots';

/**
 * Aangifte → Voorinvullen (step 1): per part of the return what the app already knows from the bank
 * link, the old history and Moneybird, with the documents to upload for it and a review per item.
 * Only after this does Marc fill in the rest by hand (step 2, Aanvullen).
 */

export interface PrefillItem {
  key: string;
  tag: IbTag;
  date: string;
  description: string;
  counterparty: string | null;
  account?: string | null;
  cents: number;
  source: TaggedItem['source'];
  counts: boolean;
  note: string | null;
  reviewed: boolean;
  /** Zorgkosten paid from the bank: covered by a declaratie line, needs an invoice, ... */
  zorg?: ZorgBank;
}

export interface BankLine {
  id: string;
  name: string;
  iban: string | null;
  bank: string | null;
  /** Balance on 1 January, when the app can tell. */
  saldo: number | null;
  saldoBron: 'bankkoppeling' | 'historie' | 'bankbestand' | 'document' | null;
  /** Opened during the year: no balance on 1 January, not in box 3. */
  nietInBox3?: boolean;
  /** The statement the balance was read from (saldoBron 'document'). */
  bronDocument?: string | null;
  /** The balance derived from the history, when the statement gives another one. */
  afgeleid?: number | null;
  /** Parts of the year without transactions in the ledger or the history (upload a bank file). */
  ontbreekt?: { from: string; to: string }[];
  /** Why the balance is unknown, when it is. */
  uitleg: string | null;
  /** What is in box 3 for this account now (manual line with the same name), if anything. */
  inBox3: number | null;
}

export interface Rubriek {
  key: 'onderneming' | 'loon' | 'bank' | 'beleggingen' | 'zorg' | 'lijfrente' | 'giften' | 'woning' | 'schulden' | 'belastingdienst';
  title: string;
  /** Shown as relevant for this year (situation or data). */
  active: boolean;
  /** One line: where the figures come from. */
  bron: string;
  items: PrefillItem[];
  slots: Slot[];
  /** Counts for the status pill. */
  open: { slots: number; review: number; proposals: number };
}

const TAGS_OF: Partial<Record<Rubriek['key'], IbTag[]>> = {
  loon: ['ib-loon'],
  bank: ['ib-box3-rente'],
  beleggingen: ['ib-dividend', 'ib-dividendbelasting'],
  zorg: ['ib-zorgkosten'],
  lijfrente: ['ib-lijfrente'],
  giften: ['ib-gift'],
  woning: ['ib-hypotheekrente'],
};
/** Parts where every item needs a look (reimbursed care costs, non-ANBI gifts). */
const REVIEW_REQUIRED = new Set<Rubriek['key']>(['zorg', 'giften']);

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const fmtDate = (iso: string) => iso.split('-').reverse().map(Number).join('-');

export async function prefill(ctx: AppContext, year: number) {
  const data = await collect(ctx, year);
  const { inputs } = await getInputs(ctx, year);
  const req = await requiredDocuments(ctx, year);
  const sit = req.situation.value;
  const reviews = new Set((await ctx.db.prepare('SELECT item_key FROM ib_item_review WHERE year = ?').all(year) as { item_key: string }[]).map((r) => r.item_key));
  const slotsOf = (...prefixes: string[]) => req.slots.filter((s) => prefixes.some((p) => s.key === p || s.key.startsWith(`${p}:`)));
  const itemsOf = (key: Rubriek['key']): PrefillItem[] =>
    (TAGS_OF[key] ?? []).flatMap((tag) =>
      data.tagged[tag].map((it: TaggedItem) => ({
        key: itemKey(it),
        tag,
        date: it.date,
        description: it.description,
        counterparty: it.counterparty,
        cents: it.cents,
        source: it.source,
        counts: it.counts !== false,
        note: it.note ?? null,
        reviewed: reviews.has(itemKey(it)),
        ...(tag === 'ib-zorgkosten' && data.zorg.bank[itemKey(it)] ? { zorg: data.zorg.bank[itemKey(it)] } : {}),
      })),
    ).sort((a, b) => a.date.localeCompare(b.date));

  // --- bank balances on 1 January ----------------------------------------------------------------
  const yStart = `${year}-01-01`;
  const kinds = Object.fromEntries((await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: string }[]).map((r) => [r.account_id, r.kind]));
  const conns = await ctx.db.prepare('SELECT bank, account_ids FROM bank_connection').all() as { bank: string; account_ids: string }[];
  const bankOf = new Map<string, string>();
  for (const c of conns) for (const id of JSON.parse(c.account_ids || '[]') as string[]) bankOf.set(id, c.bank);
  const manual = await ctx.db.prepare('SELECT id, kind, description, amount_cents FROM manual_asset WHERE year = ?').all(year) as { id: number; kind: string; description: string; amount_cents: number }[];
  const hist = await getHistoryImport(ctx, year);
  let opening = new Map<string, number>();
  let accounts: { id: string; name: string; iban: string | null }[] = [];
  const periods = await periodMap(ctx);
  try {
    const list = await ctx.ff.listAccounts('asset', addDays(ctx.config.LEDGER_START, -1));
    accounts = list
      .filter((a) => (a.attributes.active !== false || periods[a.id]?.closedOn) && a.attributes.account_role !== 'cashWalletAsset' && kinds[a.id] !== 'belegging' && kinds[a.id] !== 'lijfrente')
      .filter((a) => presence(periods[a.id], year) !== 'niet')
      .map((a) => ({ id: a.id, name: a.attributes.name, iban: a.attributes.iban || null }));
    opening = new Map(list.map((a) => [a.id, toCents(a.attributes.current_balance)]));
  } catch {
    // Firefly unreachable: only the uploads remain.
  }
  const docs = await docProposals(ctx, year);
  const usedDocAccounts = new Set<string>();
  // Balance on 1 January from the ledger itself when an uploaded bank file covers that day.
  const fromUpload = new Map<string, number>();
  for (const a of accounts) {
    if (data.balances || !covers(await coverageOf(ctx, a.id), yStart)) continue;
    try {
      fromUpload.set(a.id, toCents((await ctx.ff.getAccount(a.id, addDays(yStart, -1))).attributes.current_balance));
    } catch {
      // Leave it to the statement.
    }
  }
  const banks: BankLine[] = accounts.map((a) => {
    const up = fromUpload.get(a.id);
    const fromFirefly = data.balances?.find((b) => b.id === a.id) ?? (up !== undefined ? { cents: up } : undefined);
    const iban = a.iban ? a.iban.replace(/\s+/g, '').toUpperCase() : null;
    const cov = hist?.accounts.find((h) => (h.iban && iban ? h.iban === iban : nameKey(h.name) === nameKey(a.name)));
    let saldo: number | null = null;
    let saldoBron: BankLine['saldoBron'] = null;
    let uitleg: string | null = null;
    const pr = presence(periods[a.id], year);
    if (!onFirstJanuary(pr)) {
      const m = manual.find((x) => x.kind === 'bank' && nameKey(x.description) === nameKey(a.name));
      return {
        id: a.id, name: a.name, iban, bank: bankFromIban(iban) ?? bankOf.get(a.id) ?? null, saldo: null, saldoBron: null, nietInBox3: true,
        uitleg: `Geopend op ${fmtDate(periods[a.id]!.openedOn!)}: geen saldo op 1 januari ${year}, telt niet mee in box 3.`,
        inBox3: m ? m.amount_cents : null,
      };
    }
    if (fromFirefly) {
      saldo = fromFirefly.cents;
      saldoBron = 'bankkoppeling';
      if (up !== undefined) uitleg = 'Uit het huishoudboekje (geüploade transacties).';
    } else if (cov?.saldo1jan !== undefined) {
      saldo = cov.saldo1jan;
      saldoBron = 'bankbestand';
    } else if (cov?.complete && cov.windowCents !== undefined && opening.has(a.id)) {
      saldo = opening.get(a.id)! - cov.windowCents;
      saldoBron = 'historie';
    } else if (!hist && ctx.config.LEDGER_START > yStart) {
      uitleg = `Het boek begint op ${fmtDate(ctx.config.LEDGER_START)}. Lees de historie in (die kan het saldo soms afleiden), of upload het jaaroverzicht.`;
    } else if (cov && !cov.complete) {
      uitleg = `De historie van deze rekening begint pas op ${fmtDate(cov.from)}; het saldo op 1 januari staat op het jaaroverzicht.`;
    } else {
      uitleg = 'Niet in de historie; het saldo op 1 januari staat op het jaaroverzicht.';
    }
    // The jaaroverzicht is the official figure: it goes before a balance derived from the history.
    const doc = iban ? docs.bank.find((d) => d.iban === iban && d.saldoBegin) : undefined;
    let afgeleid: number | null = null;
    let bronDocument: string | null = null;
    if (doc && !fromFirefly) {
      usedDocAccounts.add(`${doc.documentId}|${doc.iban}`);
      if ((saldoBron === 'historie' || saldoBron === 'bankbestand') && saldo !== doc.saldoBegin!.cents) afgeleid = saldo;
      saldo = doc.saldoBegin!.cents;
      saldoBron = 'document';
      bronDocument = doc.filename;
      uitleg = afgeleid !== null && Math.abs(afgeleid - saldo) > 100 ? `Afgeleid uit de historie: ${euro(afgeleid)}. Het jaaroverzicht gaat voor; controleer het verschil.` : null;
    }
    const m = manual.find((x) => x.kind === 'bank' && nameKey(x.description) === nameKey(a.name));
    // Gaps of a week or less are noise (weekends, a quiet account).
    const ontbreekt = data.accountGaps?.find((g) => g.id === a.id)?.gaps.filter((r) => Date.parse(r.to) - Date.parse(r.from) >= 7 * 86_400_000);
    return { id: a.id, name: a.name, iban, bank: bankFromIban(iban) ?? bankOf.get(a.id) ?? null, saldo, saldoBron, bronDocument, afgeleid, uitleg, inBox3: m ? m.amount_cents : null, ...(ontbreekt?.length ? { ontbreekt } : {}) };
  });
  // Accounts on a statement that are not in the household ledger (e.g. NN before the import).
  docs.bank.forEach((d, i) => {
    if (!d.saldoBegin || usedDocAccounts.has(`${d.documentId}|${d.iban}`)) return;
    if (d.iban && accounts.some((a) => a.iban?.replace(/\s+/g, '').toUpperCase() === d.iban)) return;
    const name = d.iban ? `${d.sender} ${d.iban}` : d.sender;
    const m = manual.find((x) => x.kind === 'bank' && (nameKey(x.description) === nameKey(name) || (d.iban && x.description.replace(/\s+/g, '').toUpperCase().includes(d.iban))));
    banks.push({ id: `doc-${d.documentId}-${i}`, name, iban: d.iban, bank: bankFromIban(d.iban) ?? d.sender, saldo: d.saldoBegin.cents, saldoBron: 'document', bronDocument: d.filename, uitleg: 'Alleen van het jaaroverzicht; niet in het huishoudboekje.', inBox3: m ? m.amount_cents : null });
  });

  // --- employers from the net salary on the bank -------------------------------------------------
  const loonItems = itemsOf('loon');
  const employers = new Map<string, { name: string; cents: number; count: number }>();
  for (const it of loonItems.filter((i) => i.counts)) {
    const name = it.counterparty ?? 'Onbekende werkgever';
    const k = nameKey(name) ?? name;
    const e = employers.get(k) ?? { name, cents: 0, count: 0 };
    e.cents += it.cents;
    e.count++;
    employers.set(k, e);
  }
  const known = new Set(inputs.inkomen.loon.map((l) => nameKey(l.omschrijving)));
  const newEmployers = [...employers.values()].filter((e) => !known.has(nameKey(e.name)));

  const mb = moneybirdConfigured(ctx);
  const mbYear = await storedMoneybirdYear(ctx, year);
  const open = (slots: Slot[], items: PrefillItem[], key: Rubriek['key'], proposals = 0) => ({
    slots: slots.filter((s) => s.status === 'ontbreekt' && s.need === 'nodig').length,
    review: REVIEW_REQUIRED.has(key) ? items.filter((i) => !i.reviewed).length : 0,
    proposals,
  });
  const rub = (r: Omit<Rubriek, 'open'> & { proposals?: number }): Rubriek => {
    const { proposals = 0, ...rest } = r;
    return { ...rest, open: open(r.slots, r.items, r.key, proposals) };
  };
  const histText = data.history ? ', de historie' : '';
  const bankProposals = data.balances ? 0 : banks.filter((b) => b.saldo !== null && b.inBox3 !== b.saldo).length;

  const rubrieken: Rubriek[] = [
    rub({
      key: 'onderneming',
      title: 'Winst uit onderneming',
      active: sit.onderneming,
      bron: mb ? 'Moneybird (koppeling): winst-en-verliesrekening, balans en uren' : 'Geen koppeling met je boekhoudpakket: upload de jaarcijfers en de urenregistratie',
      items: [],
      slots: slotsOf('onderneming'),
      proposals: mbYear && (inputs.onderneming.correcties.commercieleWinst === null || Math.round(inputs.onderneming.correcties.commercieleWinst * 100) !== mbYear.netProfit) ? 1 : 0,
    }),
    rub({
      key: 'loon',
      title: 'Loon en uitkeringen',
      active: sit.loondienst || loonItems.length > 0 || docs.loon.length > 0,
      bron: `Netto salaris herkend in de bankkoppeling${histText}; fiscaal loon en loonheffing van de jaaropgave`,
      items: loonItems,
      slots: slotsOf('loon'),
      proposals: newEmployers.length + docs.loon.filter((d) => (d.loon && !inputs.inkomen.loon.some((l) => Math.round(l.bedrag * 100) === d.loon!.cents)) || (d.loonheffing && !inputs.inkomen.loon.some((l) => Math.round(l.loonheffing * 100) === d.loonheffing!.cents))).length,
    }),
    rub({
      key: 'bank',
      title: 'Bankrekeningen op 1 januari',
      active: true,
      bron: data.balances ? 'Saldi uit de bankkoppeling (Firefly)' : `Saldi afgeleid uit de bankkoppeling${histText} waar dat kan; anders van het jaaroverzicht`,
      items: itemsOf('bank'),
      slots: slotsOf('bank'),
      proposals: bankProposals,
    }),
    rub({ key: 'beleggingen', title: 'Beleggingen', active: sit.beleggingen || docs.belegging.length > 0, bron: 'Jaaroverzicht van de broker; dividend uit de bankkoppeling voor zover herkend', items: itemsOf('beleggingen'), slots: slotsOf('belegging'), proposals: docs.belegging.filter((d) => d.waardeBegin && !manual.some((m) => m.kind === 'overig' && m.amount_cents === d.waardeBegin!.cents)).length }),
    rub({ key: 'zorg', title: 'Zorgkosten', active: sit.zorgkosten || itemsOf('zorg').length > 0 || docs.zorg.length > 0, bron: `Herkend in de bankkoppeling${histText}; vergoedingen uit het declaratieoverzicht`, items: itemsOf('zorg'), slots: slotsOf('zorg') }),
    rub({ key: 'lijfrente', title: 'Lijfrente', active: sit.lijfrente || itemsOf('lijfrente').length > 0, bron: `Premies herkend in de bankkoppeling${histText}; jaaropgave en UPO`, items: itemsOf('lijfrente'), slots: slotsOf('lijfrente', 'pensioen') }),
    rub({ key: 'giften', title: 'Giften', active: sit.giften || itemsOf('giften').length > 0, bron: `Herkend in de bankkoppeling${histText}; periodieke giften en contante giften vul je later aan`, items: itemsOf('giften'), slots: slotsOf('giften') }),
    rub({ key: 'woning', title: 'Eigen woning', active: sit.eigenWoning || itemsOf('woning').length > 0, bron: 'Hypotheekrente herkend in de bankkoppeling; WOZ-beschikking en jaaropgave hypotheek', items: itemsOf('woning'), slots: slotsOf('woz', 'hypotheek') }),
    rub({ key: 'schulden', title: 'Schulden', active: sit.schulden, bron: 'Overzicht van de schuldeiser (bijv. DUO)', items: [], slots: slotsOf('schuld') }),
    rub({ key: 'belastingdienst', title: 'Belastingdienst', active: true, bron: 'Voorlopige aanslag en de aangifte van vorig jaar (ter vergelijking)', items: [], slots: slotsOf('belastingdienst') }),
  ];

  return {
    year,
    ledgerStart: ctx.config.LEDGER_START,
    situation: req.situation,
    situationKeys: SITUATION_KEYS.map((k) => ({ key: k, label: SITUATION_LABEL[k] })),
    history: hist ? { periodFrom: hist.period_from, periodTo: hist.period_to, open: data.history?.open ?? 0 } : null,
    moneybird: { configured: mb, year: mbYear },
    onderneming: inputs.onderneming,
    banks,
    bankBalancesFromFirefly: data.balances !== null,
    employers: [...employers.values()],
    newEmployers,
    loonLines: inputs.inkomen.loon.map((l) => l.omschrijving),
    rubrieken,
    documenten: docs,
    zorg: { declaraties: data.zorg.declaraties, factuurNodig: data.zorg.factuurNodig, zonderBewijs: data.zorg.zonderBewijs },
  };
}

export const ReviewInput = z.object({ key: z.string().regex(/^([jh]\d+|d\d+\.\d+)$/), counts: z.boolean(), note: z.string().max(500).nullable().default(null) });

export async function setReview(ctx: AppContext, year: number, raw: unknown) {
  const r = ReviewInput.parse(raw);
  await ctx.db
    .prepare(
      `INSERT INTO ib_item_review (year, item_key, counts, note) VALUES (?, ?, ?, ?)
       ON CONFLICT(year, item_key) DO UPDATE SET counts = excluded.counts, note = excluded.note, updated_at = datetime('now')`,
    )
    .run(year, r.key, r.counts ? 1 : 0, r.note);
}

export const ApplyInput = z.discriminatedUnion('what', [
  z.object({ what: z.literal('bank-saldi') }),
  z.object({ what: z.literal('werkgevers') }),
  z.object({ what: z.literal('onderneming'), winst: z.number().finite(), uren: z.number().int().min(0).max(8784).nullable().default(null) }),
  /** The last Moneybird fetch: commercial profit, gemengde kosten and fines as corrections, hours. */
  z.object({ what: z.literal('moneybird') }),
  /** Fiscal wage and wage tax from the uploaded jaaropgaven. */
  z.object({ what: z.literal('loon-documenten') }),
  /** Portfolio value on 1 January and dividend from the broker statements. */
  z.object({ what: z.literal('beleggingen-documenten') }),
]);


/** Takes a proposal over into the stored input. Returns a short Dutch summary. */
export async function applyPrefill(ctx: AppContext, year: number, raw: unknown): Promise<string> {
  const a = ApplyInput.parse(raw);
  const { inputs } = await getInputs(ctx, year);
  if (a.what === 'onderneming') {
    const o = inputs.onderneming;
    await saveInputs(ctx, year, { ...inputs, onderneming: { ...o, uren: a.uren ?? o.uren, correcties: { ...o.correcties, commercieleWinst: a.winst } } } satisfies TaxYearInputs);
    return 'Winst en uren overgenomen in de invoer.';
  }
  if (a.what === 'moneybird') return await applyMoneybird(ctx, year);
  if (a.what === 'loon-documenten') return await applyLoonDocuments(ctx, year, inputs);
  if (a.what === 'beleggingen-documenten') return await applyBeleggingDocuments(ctx, year, inputs, (await collect(ctx, year)).tagged['ib-dividend'].length > 0);
  const p = await prefill(ctx, year);
  if (a.what === 'werkgevers') {
    const lines = [...inputs.inkomen.loon, ...p.newEmployers.map((e) => ({ omschrijving: e.name, bedrag: 0, loonheffing: 0 }))];
    await saveInputs(ctx, year, { ...inputs, inkomen: { ...inputs.inkomen, loon: lines } });
    return `${p.newEmployers.length} werkgever(s) toegevoegd; vul het fiscaal loon en de loonheffing in van de jaaropgave.`;
  }
  // bank-saldi: one manual box 3 line per account with a known balance (only for years Firefly does not cover).
  if (p.bankBalancesFromFirefly) return 'Box 3 neemt de saldi al rechtstreeks uit de bankkoppeling.';
  let n = 0;
  await tx(ctx.db, async () => {
    for (const b of p.banks) {
      if (b.saldo === null || b.saldo < 0) continue;
      const existing = await ctx.db.prepare(`SELECT id, description FROM manual_asset WHERE year = ? AND kind = 'bank'`).all(year) as { id: number; description: string }[];
      const m = existing.find((x) => nameKey(x.description) === nameKey(b.name));
      const note = b.saldoBron === 'document' ? `Saldo 1-1-${year} uit ${b.bronDocument ?? 'het jaaroverzicht'}` : `Saldo 1-1-${year} afgeleid uit de ${b.saldoBron}; controleer met het jaaroverzicht`;
      if (m) await ctx.db.prepare(`UPDATE manual_asset SET amount_cents = ?, note = ?, updated_at = datetime('now') WHERE id = ?`).run(b.saldo, note, m.id);
      else await ctx.db.prepare(`INSERT INTO manual_asset (year, kind, description, amount_cents, share_pct, note) VALUES (?, 'bank', ?, ?, 100, ?)`).run(year, b.name, b.saldo, note);
      n++;
    }
  });
  return n ? `${n} saldo's overgenomen in box 3.` : 'Geen saldi om over te nemen.';
}


const euro = (cents: number) => `€ ${(cents / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function applyLoonDocuments(ctx: AppContext, year: number, inputs: TaxYearInputs): Promise<string> {
  const docs = (await docProposals(ctx, year)).loon.filter((d) => d.loon || d.loonheffing);
  if (!docs.length) return 'Geen jaaropgaven met herkend loon.';
  const lines = [...inputs.inkomen.loon];
  for (const d of docs) {
    const names = [d.werkgever, d.sender].filter((x): x is string => Boolean(x));
    let i = lines.findIndex((l) => names.some((n) => nameKey(n) === nameKey(l.omschrijving)));
    if (i < 0) i = lines.findIndex((l) => names.some((n) => (nameKey(n) ?? '').includes(nameKey(l.omschrijving) ?? '~') || (nameKey(l.omschrijving) ?? '').includes(nameKey(n) ?? '~')));
    const line = { omschrijving: i >= 0 ? lines[i]!.omschrijving : (d.werkgever ?? d.sender), bedrag: d.loon ? d.loon.cents / 100 : (lines[i]?.bedrag ?? 0), loonheffing: d.loonheffing ? d.loonheffing.cents / 100 : (lines[i]?.loonheffing ?? 0) };
    if (i >= 0) lines[i] = line;
    else lines.push(line);
  }
  await saveInputs(ctx, year, { ...inputs, inkomen: { ...inputs.inkomen, loon: lines } });
  return `Loon en loonheffing van ${docs.length} jaaropgave(n) overgenomen.`;
}

async function applyBeleggingDocuments(ctx: AppContext, year: number, inputs: TaxYearInputs, dividendOnBank: boolean): Promise<string> {
  const docs = (await docProposals(ctx, year)).belegging;
  const parts: string[] = [];
  let n = 0;
  await tx(ctx.db, async () => {
    for (const d of docs.filter((x) => x.waardeBegin)) {
      const existing = await ctx.db.prepare(`SELECT id, description FROM manual_asset WHERE year = ? AND kind = 'overig'`).all(year) as { id: number; description: string }[];
      const m = existing.find((x) => nameKey(x.description) === nameKey(d.sender));
      const note = `Waarde 1-1-${year} uit ${d.filename}`;
      if (m) await ctx.db.prepare(`UPDATE manual_asset SET amount_cents = ?, note = ?, updated_at = datetime('now') WHERE id = ?`).run(d.waardeBegin!.cents, note, m.id);
      else await ctx.db.prepare(`INSERT INTO manual_asset (year, kind, description, amount_cents, share_pct, note) VALUES (?, 'overig', ?, ?, 100, ?)`).run(year, d.sender, d.waardeBegin!.cents, note);
      n++;
    }
  });
  if (n) parts.push(`${n} portefeuillewaarde(n) op 1 januari in box 3 gezet`);
  const bruto = docs.reduce((s, d) => s + Math.abs(d.dividend?.cents ?? 0), 0);
  const belasting = docs.reduce((s, d) => s + Math.abs(d.dividendbelasting?.cents ?? 0), 0);
  if ((bruto || belasting) && dividendOnBank) {
    parts.push('dividend niet overgenomen: er staat al dividend met tag ib-dividend in de bank (dan zou het dubbel tellen); vul alleen het deel buiten de bank zelf in');
  } else if (bruto || belasting) {
    await saveInputs(ctx, year, { ...inputs, dividend: { extraBruto: bruto / 100, extraBelasting: belasting / 100 } });
    parts.push(`dividend ${euro(bruto)} en dividendbelasting ${euro(belasting)} ingevuld (buiten Firefly)`);
  }
  return parts.length ? `${parts.join('; ')}.` : 'Geen waarden herkend in de jaaroverzichten.';
}
