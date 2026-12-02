import { IB_TAGS, isIbTag, type IbTag } from '../constants';
import type { AppContext } from '../context';
import { tx } from '../db/index';
import { toCents } from '../money';
import { ibHint } from '../review/hints';
import { nameKey } from '../suggest/keys';
import { NEEDED, readDump, type Tables } from '../suggest/startlist';
import type { TaggedItem } from './collect';
import { ibRecognizer, type IbRecognizer, llmRecognizer } from './recognize-ib';

/**
 * IB history before the ledger start (architecture, data flow 16). The ledger begins on
 * LEDGER_START, but gifts, care costs, lijfrente and mortgage interest count over the whole year.
 * Once, the backend reads the old Firefly database dump (restic snapshot 44d8fe74) and keeps only
 * the transactions that may be IB items, as a list Marc confirms per item. Confirmed items count in
 * the IB module with source "historie". They never go back into Firefly.
 */

const HISTORY_TABLES: ReadonlySet<string> = new Set([...NEEDED, 'tags', 'tag_transaction_journal']);
const OWN_TYPES = new Set(['Asset account', 'Default account', 'Loan', 'Debt', 'Mortgage']);
const ASSET_TYPES = new Set(['Asset account', 'Default account']);
const TYPE: Record<string, HistoryCandidate['type']> = { Withdrawal: 'withdrawal', Deposit: 'deposit', Transfer: 'transfer' };

export interface HistoryCandidate {
  extKey: string;
  date: string;
  type: 'withdrawal' | 'deposit' | 'transfer';
  description: string;
  counterparty: string | null;
  account: string | null;
  amountCents: number;
  category: string | null;
  suggestedTag: IbTag;
  reason: 'tag' | 'trefwoord' | 'tegenpartij' | 'categorie' | 'anbi' | 'zorgverlener' | 'partij' | 'handmatig' | 'taalmodel';
  /** Why the language model chose this (reason taalmodel). */
  note?: string | null;
}

/** A transaction of the old history as the language model sees it. */
export interface HistoryJournal {
  type: 'withdrawal' | 'deposit' | 'transfer';
  counterparty: string | null;
  description: string;
  date: string;
  euros: number;
  category: string | null;
}

export interface HistoryJudge {
  /** Called for every transaction of the window without an old IB tag (first pass: collect them). */
  collect?: (j: HistoryJournal) => void;
  /** The model's verdict: undefined = not judged (fixed rules decide), null = no IB item. */
  judge?: (j: HistoryJournal) => { tag: IbTag; note: string } | null | undefined;
}

export interface AccountCoverage {
  name: string;
  from: string;
  to: string;
  count: number;
  iban?: string | null;
  /**
   * Net change of the account from 1 January up to the day before the ledger start (cents), and
   * whether the dump covers that whole window (the account has data from before 1 January). With
   * both, saldo 1 januari = opening balance of the ledger − windowCents.
   */
  windowCents?: number;
  complete?: boolean;
  /** Where the coverage comes from: the old dump (default) or a bank file uploaded in the return. */
  bron?: 'dump' | 'bankbestand';
  /** Balance at the start of 1 January from the bank file, when it covers that day. */
  saldo1jan?: number;
}

export interface HistoryBuild {
  year: number;
  periodFrom: string | null;
  periodTo: string | null;
  accounts: AccountCoverage[];
  candidates: HistoryCandidate[];
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const live = (r: Record<string, unknown>) => r.deleted_at === null || r.deleted_at === undefined;

/**
 * Picks the possible IB items of `year` before `ledgerStart` from the old Firefly tables.
 * A transaction is a candidate when it already had an ib-* tag, when the keyword hints match,
 * when its category was Giften, or when the same counterparty carries an IB tag elsewhere
 * (in the old data or in `knownTags`, e.g. from the current Firefly).
 */
export function buildHistory(t: Tables, year: number, ledgerStart: string, knownTags: Map<string, IbTag> = new Map(), recognize?: IbRecognizer, llm: HistoryJudge = {}): HistoryBuild {
  const yStart = `${year}-01-01`;
  const windowEnd = [`${year}-12-31`, addDays(ledgerStart, -1)].sort()[0]!;
  const empty: HistoryBuild = { year, periodFrom: null, periodTo: null, accounts: [], candidates: [] };
  if (windowEnd < yStart) return empty;

  const accountType = new Map((t.account_types ?? []).map((r) => [Number(r.id), String(r.type)]));
  const accounts = new Map(
    (t.accounts ?? []).map((r) => [Number(r.id), { type: accountType.get(Number(r.account_type_id)) ?? '', name: String(r.name ?? ''), iban: (r.iban as string | null | undefined) ?? null }]),
  );
  const txType = new Map((t.transaction_types ?? []).map((r) => [Number(r.id), String(r.type)]));
  const categories = new Map((t.categories ?? []).filter(live).map((r) => [Number(r.id), String(r.name)]));
  const journalCategory = new Map<number, string>();
  for (const r of t.category_transaction_journal ?? []) {
    const c = categories.get(Number(r.category_id));
    if (c) journalCategory.set(Number(r.transaction_journal_id), c);
  }
  const tagNames = new Map((t.tags ?? []).filter(live).map((r) => [Number(r.id), String(r.tag)]));
  const journalTags = new Map<number, IbTag[]>();
  for (const r of t.tag_transaction_journal ?? []) {
    const name = tagNames.get(Number(r.tag_id));
    if (!name || !isIbTag(name)) continue;
    const j = Number(r.transaction_journal_id);
    journalTags.set(j, [...(journalTags.get(j) ?? []), name]);
  }
  const rowsByJournal = new Map<number, Record<string, unknown>[]>();
  for (const r of t.transactions ?? []) {
    if (!live(r)) continue;
    const j = Number(r.transaction_journal_id);
    rowsByJournal.set(j, [...(rowsByJournal.get(j) ?? []), r]);
  }

  interface J {
    id: number;
    date: string;
    type: HistoryCandidate['type'];
    description: string;
    own: string | null;
    ownIsAsset: boolean;
    counterparty: string | null;
    cents: number;
  }
  const journals: J[] = [];
  for (const r of t.transaction_journals ?? []) {
    if (!live(r)) continue;
    const type = TYPE[txType.get(Number(r.transaction_type_id)) ?? ''];
    if (!type) continue;
    const id = Number(r.id);
    const rows = rowsByJournal.get(id) ?? [];
    const src = rows.find((x) => toCents(String(x.amount)) < 0);
    const dst = rows.find((x) => toCents(String(x.amount)) > 0);
    if (!src || !dst) continue;
    const srcAcc = accounts.get(Number(src.account_id));
    const dstAcc = accounts.get(Number(dst.account_id));
    // Own side: the source of a withdrawal or transfer, the destination of a deposit.
    const ownAcc = type === 'deposit' ? dstAcc : srcAcc;
    const cpAcc = type === 'deposit' ? srcAcc : dstAcc;
    if (!ownAcc || !OWN_TYPES.has(ownAcc.type)) continue;
    journals.push({
      id,
      date: String(r.date ?? '').slice(0, 10),
      type,
      description: String(r.description ?? ''),
      own: ownAcc.name,
      ownIsAsset: ASSET_TYPES.has(ownAcc.type),
      counterparty: cpAcc?.name ?? null,
      cents: Math.abs(toCents(String(dst.amount))),
    });
  }

  // Counterparties that carry an IB tag somewhere in the old data (any year), most used tag wins.
  const cpTagCount = new Map<string, Map<IbTag, number>>();
  for (const j of journals) {
    const key = j.counterparty ? nameKey(j.counterparty) : '';
    for (const tag of journalTags.get(j.id) ?? []) {
      if (!key) continue;
      const m = cpTagCount.get(key) ?? new Map<IbTag, number>();
      m.set(tag, (m.get(tag) ?? 0) + 1);
      cpTagCount.set(key, m);
    }
  }
  const cpTag = new Map<string, IbTag>(knownTags);
  for (const [key, m] of cpTagCount) cpTag.set(key, [...m.entries()].sort((a, b) => b[1] - a[1])[0]![0]);

  // Coverage per own asset account: the period of the year the dump holds for it.
  const span = new Map<string, { first: string; last: string; count: number }>();
  for (const j of journals) {
    if (!j.ownIsAsset || !j.own) continue;
    const s = span.get(j.own) ?? { first: j.date, last: j.date, count: 0 };
    if (j.date < s.first) s.first = j.date;
    if (j.date > s.last) s.last = j.date;
    if (j.date >= yStart && j.date <= windowEnd) s.count++;
    span.set(j.own, s);
  }
  // Net change per own asset account in the window (all money movements, not the old opening balance).
  const journalInfo = new Map<number, { date: string; type: string }>();
  for (const r of t.transaction_journals ?? []) {
    if (live(r)) journalInfo.set(Number(r.id), { date: String(r.date ?? '').slice(0, 10), type: txType.get(Number(r.transaction_type_id)) ?? '' });
  }
  const windowSum = new Map<string, number>();
  const ibanOf = new Map<string, string | null>();
  for (const r of t.transactions ?? []) {
    if (!live(r)) continue;
    const acc = accounts.get(Number(r.account_id));
    if (!acc || !ASSET_TYPES.has(acc.type)) continue;
    ibanOf.set(acc.name, acc.iban ? String(acc.iban).replace(/\s+/g, '').toUpperCase() : null);
    const j = journalInfo.get(Number(r.transaction_journal_id));
    if (!j || j.date < yStart || j.date > windowEnd || j.type === 'Opening balance') continue;
    windowSum.set(acc.name, (windowSum.get(acc.name) ?? 0) + toCents(String(r.amount)));
  }
  const accountsCov: AccountCoverage[] = [];
  for (const [name, s] of span) {
    const from = s.first > yStart ? s.first : yStart;
    const to = s.last < windowEnd ? s.last : windowEnd;
    if (from <= to && s.count > 0) {
      accountsCov.push({ name, from, to, count: s.count, iban: ibanOf.get(name) ?? null, windowCents: windowSum.get(name) ?? 0, complete: s.first < yStart && s.last >= windowEnd });
    }
  }
  accountsCov.sort((a, b) => a.name.localeCompare(b.name));

  const candidates: HistoryCandidate[] = [];
  for (const j of journals) {
    if (j.date < yStart || j.date > windowEnd) continue;
    const category = journalCategory.get(j.id) ?? null;
    const oldTag = journalTags.get(j.id)?.[0];
    const hint = ibHint({ type: j.type, description: j.description, source_name: (j.type === 'deposit' ? j.counterparty : j.own) ?? '', destination_name: (j.type === 'deposit' ? j.own : j.counterparty) ?? '', notes: null });
    const cpKey = j.counterparty ? nameKey(j.counterparty) : null;
    const known = cpKey ? cpTag.get(cpKey) : undefined;
    let suggestedTag: IbTag | undefined;
    let reason: HistoryCandidate['reason'] | undefined;
    let note: string | null = null;
    const hj: HistoryJournal = { type: j.type, counterparty: j.counterparty, description: j.description, date: j.date, euros: j.cents / 100, category };
    if (!oldTag && j.type !== 'transfer') llm.collect?.(hj);
    const verdict = oldTag || j.type === 'transfer' ? undefined : llm.judge?.(hj);
    if (oldTag) [suggestedTag, reason] = [oldTag, 'tag'];
    else if (verdict === null) continue;
    else if (verdict) [suggestedTag, reason, note] = [verdict.tag, 'taalmodel', verdict.note];
    else if (hint) [suggestedTag, reason] = [hint, 'trefwoord'];
    else if (known) [suggestedTag, reason] = [known, 'tegenpartij'];
    else if (category === 'Giften' && j.type === 'withdrawal') [suggestedTag, reason] = ['ib-gift', 'categorie'];
    else {
      // ANBI register, care providers from the declaratieoverzicht, known parties.
      const r = recognize?.({ type: j.type, counterparty: j.counterparty, description: j.description, date: j.date });
      if (r && (r.reason === 'anbi' || r.reason === 'zorgverlener' || r.reason === 'partij')) [suggestedTag, reason] = [r.tag, r.reason];
    }
    if (!suggestedTag || !reason) continue;
    candidates.push({ extKey: `j${j.id}`, date: j.date, type: j.type, description: j.description, counterparty: j.counterparty, account: j.own, amountCents: j.cents, category, suggestedTag, reason, note });
  }
  candidates.sort((a, b) => a.date.localeCompare(b.date) || a.extKey.localeCompare(b.extKey));

  const froms = accountsCov.map((a) => a.from).sort();
  const tos = accountsCov.map((a) => a.to).sort();
  return { year, periodFrom: froms[0] ?? null, periodTo: tos[tos.length - 1] ?? null, accounts: accountsCov, candidates };
}

/** Stores a build. Decisions already made on an item (confirmed or rejected) are kept. */
export async function importHistory(ctx: AppContext, build: HistoryBuild, source: string) {
  const before = new Set((await ctx.db.prepare('SELECT ext_key FROM history_item WHERE year = ?').all(build.year) as { ext_key: string }[]).map((r) => r.ext_key));
  await tx(ctx.db, async () => {
    await ctx.db
      .prepare(
        `INSERT INTO history_import (year, source, period_from, period_to, accounts, candidates) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(year) DO UPDATE SET imported_at = datetime('now'), source = excluded.source, period_from = excluded.period_from,
           period_to = excluded.period_to, accounts = excluded.accounts, candidates = excluded.candidates`,
      )
      .run(build.year, source, build.periodFrom, build.periodTo, JSON.stringify(build.accounts), build.candidates.length);
    for (const c of build.candidates) {
      await ctx.db
        .prepare(
          `INSERT INTO history_item (year, ext_key, date, type, description, counterparty, account, amount_cents, category, suggested_tag, reason, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(year, ext_key) DO UPDATE SET date = excluded.date, type = excluded.type, description = excluded.description,
             counterparty = excluded.counterparty, account = excluded.account, amount_cents = excluded.amount_cents,
             category = excluded.category, suggested_tag = excluded.suggested_tag, reason = excluded.reason, note = excluded.note`,
        )
        .run(build.year, c.extKey, c.date, c.type, c.description, c.counterparty, c.account, c.amountCents, c.category, c.suggestedTag, c.reason, c.note ?? null);
    }
  });
  const added = build.candidates.filter((c) => !before.has(c.extKey)).length;
  return { candidates: build.candidates.length, added, accounts: build.accounts };
}

/** Reads a dump file and imports the history for a year. `knownTags`: counterparty key → IB tag from the current Firefly. */
export async function importHistoryFromDump(ctx: AppContext, file: string, year: number, knownTags?: Map<string, IbTag>) {
  const tables = await readDump(file, HISTORY_TABLES);
  // Two passes: collect the transactions, ask the language model once for all, then decide.
  const seen: HistoryJournal[] = [];
  buildHistory(tables, year, ctx.config.LEDGER_START, knownTags, await ibRecognizer(ctx, { knownTags, years: [year, year - 1] }), { collect: (j) => seen.push(j) });
  const extra = (j: HistoryJournal) => (j.category ? [`Stond in het oude boek in de categorie ${j.category}`] : []);
  const llm = await llmRecognizer(ctx, seen, { knownTags, extraFacts: extra });
  const build = buildHistory(tables, year, ctx.config.LEDGER_START, knownTags, await ibRecognizer(ctx, { knownTags, years: [year, year - 1] }), { judge: (j) => llm.verdict(j) });
  return { build, llm: llm.stats, ...await importHistory(ctx, build, file.split('/').pop() ?? file) };
}

/** Counterparties with an IB tag in the current Firefly (all of the ledger), as extra signal for the history. */
export async function fireflyTagMap(ctx: AppContext): Promise<Map<string, IbTag>> {
  const out = new Map<string, IbTag>();
  const end = new Date(ctx.now().getTime() + 86_400_000).toISOString().slice(0, 10);
  for (const tag of IB_TAGS) {
    const groups = await ctx.ff.listTagTransactions(tag, ctx.config.LEDGER_START, end);
    for (const g of groups) {
      for (const s of g.attributes.transactions) {
        if (!(s.tags ?? []).includes(tag)) continue;
        const cp = s.type === 'deposit' ? s.source_name : s.destination_name;
        const key = cp ? nameKey(cp) : '';
        if (key && !out.has(key)) out.set(key, tag);
      }
    }
  }
  return out;
}

export interface HistoryItemRow {
  id: number;
  year: number;
  ext_key: string;
  date: string;
  type: HistoryCandidate['type'];
  description: string;
  counterparty: string | null;
  account: string | null;
  amount_cents: number;
  category: string | null;
  suggested_tag: IbTag | null;
  reason: HistoryCandidate['reason'];
  status: 'open' | 'bevestigd' | 'afgewezen';
  tag: IbTag | null;
  decided_at: string | null;
}

export interface HistoryImportRow {
  year: number;
  imported_at: string;
  source: string;
  period_from: string | null;
  period_to: string | null;
  accounts: AccountCoverage[];
  candidates: number;
}

export async function getHistoryImport(ctx: AppContext, year: number): Promise<HistoryImportRow | null> {
  const r = await ctx.db.prepare('SELECT * FROM history_import WHERE year = ?').get(year) as (Omit<HistoryImportRow, 'accounts'> & { accounts: string }) | undefined;
  return r ? { ...r, accounts: JSON.parse(r.accounts) as AccountCoverage[] } : null;
}

export async function listHistory(ctx: AppContext, year: number): Promise<HistoryItemRow[]> {
  return await ctx.db.prepare('SELECT * FROM history_item WHERE year = ? ORDER BY date, id').all(year) as unknown as HistoryItemRow[];
}

/** Sets the decision on items. Confirming without a tag takes the suggested one. */
export async function decideHistory(ctx: AppContext, ids: number[], status: HistoryItemRow['status'], tag?: IbTag | null): Promise<number> {
  let n = 0;
  await tx(ctx.db, async () => {
    for (const id of ids) {
      const res =
        status === 'bevestigd'
          ? await ctx.db
              .prepare(`UPDATE history_item SET status = 'bevestigd', tag = COALESCE(?, suggested_tag), decided_at = datetime('now') WHERE id = ? AND COALESCE(?, suggested_tag) IS NOT NULL`)
              .run(tag ?? null, id, tag ?? null)
          : await ctx.db.prepare(`UPDATE history_item SET status = ?, tag = NULL, decided_at = ${status === 'open' ? 'NULL' : "datetime('now')"} WHERE id = ?`).run(status, id);
      n += Number(res.changes);
    }
  });
  return n;
}

/** Signed like the Firefly items in collect(): a cost is positive, a refund negative; for income tags the other way round. */
function signedHistory(tag: IbTag, type: HistoryCandidate['type'], cents: number): number {
  if (tag === 'ib-box3-rente' || tag === 'ib-dividend' || tag === 'ib-loon') return type === 'withdrawal' ? -cents : cents;
  return type === 'deposit' ? -cents : cents;
}

/** Confirmed history items of a year, per tag, in the shape the IB module uses. */
/**
 * Confirmed history items count for the IB module. `covered(account, date)`: the ledger itself holds
 * that account on that date (an uploaded bank file), so the history item would count twice.
 */
export async function confirmedHistory(ctx: AppContext, year: number, covered: (account: string | null, date: string) => boolean = () => false): Promise<Record<IbTag, TaggedItem[]>> {
  const out = Object.fromEntries(IB_TAGS.map((t) => [t, [] as TaggedItem[]])) as Record<IbTag, TaggedItem[]>;
  const rows = await ctx.db.prepare(`SELECT * FROM history_item WHERE year = ? AND status = 'bevestigd' AND tag IS NOT NULL ORDER BY date, id`).all(year) as unknown as HistoryItemRow[];
  for (const r of rows) {
    if (!r.tag || !isIbTag(r.tag) || covered(r.account ?? null, r.date)) continue;
    out[r.tag].push({
      journalId: null,
      historyId: r.id,
      source: 'historie',
      date: r.date,
      type: r.type,
      description: r.description,
      counterparty: r.counterparty,
      cents: signedHistory(r.tag, r.type, r.amount_cents),
    });
  }
  return out;
}
