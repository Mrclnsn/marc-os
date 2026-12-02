import { IB_TAGS, type IbTag } from '../constants';
import { nameKey } from '../suggest/keys';
import { anbiLoaded, findAnbi } from './anbi';
import { coverageAll, coverageOf, covers, gaps, ledgerStart as effectiveLedgerStart, type Range } from '../import/coverage';
import { presence } from '../accounts/periods';
import { docProposals } from './extract/proposals';
import { analyseZorg, applyZorg, type ZorgAnalyse } from './zorg';
import { accountPeriods, type AccountPeriod } from '../accounts/periods';
import type { AppContext } from '../context';
import type { FfAccount } from '../firefly/types';
import { toCents } from '../money';
import { counterparty } from '../review/hints';
import { summarizeDocuments, type DocumentSummary } from './documents';
import { confirmedHistory, getHistoryImport, type HistoryImportRow } from './history';
import { onderneming } from './calculate';
import { parseInputs } from './inputs';
import { requiredDocuments } from './slots';
import { PARAMS } from './params';

/** Tags for money received: income counts positive, money paid back negative. */
export const INCOME_TAGS: ReadonlySet<IbTag> = new Set(['ib-box3-rente', 'ib-dividend', 'ib-loon']);

export interface TaggedItem {
  /** Firefly journal; null for an item from the old history (source 'historie') or a declaratie line. */
  journalId: number | null;
  historyId?: number;
  /** Line of a declaratieoverzicht: d<document id>.<line> (source 'declaratie'). */
  declaratieKey?: string;
  source: 'firefly' | 'historie' | 'declaratie';
  date: string;
  type: string;
  description: string;
  counterparty: string | null;
  /** Marc's review on the Voorinvullen page: false = does not count (e.g. reimbursed). Default: counts. */
  counts?: boolean;
  note?: string | null;
  /** Signed: a cost (or, for ib-box3-rente, an income) is positive; a refund is negative. */
  cents: number;
}

/** Stable key of an IB item for its review: j<journal id>, h<history item id> or d<document>.<line>. */
export function itemKey(it: Pick<TaggedItem, 'journalId' | 'historyId' | 'declaratieKey'>): string {
  if (it.declaratieKey) return it.declaratieKey;
  return it.journalId !== null ? `j${it.journalId}` : `h${it.historyId}`;
}

export interface AccountBalance {
  id: string;
  name: string;
  type: string;
  role: string | null;
  liabilityType: string | null;
  iban: string | null;
  cents: number;
}

export interface ManualAssetRow {
  id: number;
  kind: 'bank' | 'overig' | 'schuld' | 'uitsluiten';
  description: string;
  amount_cents: number;
  share_pct: number;
  note: string | null;
  subkind?: string | null;
}

export interface Collected {
  year: number;
  ledgerStart: string;
  /** Period of the year that Firefly covers, or null if none. */
  coverage: { from: string; to: string } | null;
  coverageComplete: boolean;
  tagged: Record<IbTag, TaggedItem[]>;
  /** Balances on the box 3 reference date (1 January), or null when Firefly did not hold the data yet. */
  balances: AccountBalance[] | null;
  peildatum: string;
  manualAssets: ManualAssetRow[];
  openReviewInYear: { uncategorized: number; ib_candidate: number };
  /** Documents of the year (document store). */
  documents: DocumentSummary;
  /** History from the old ledger (snapshot), if imported for this year. */
  history: null | {
    import: HistoryImportRow;
    open: number;
    confirmed: number;
    rejected: number;
  };
  /** Box 1 income of the previous year from its stored input (for the jaarruimte), or null. */
  previousYearIncome: number | null;
  /** Required documents (Benodigde stukken) that are still missing. */
  missingDocuments: { title: string; need: 'nodig' | 'aanbevolen' }[];
  /** Kind per Firefly account (betaal, spaar, belegging, lijfrente). */
  accountKinds: Record<string, AccountKind>;
  /** Opening and closing dates of own accounts, where known. */
  periods: AccountPeriod[];
  /**
   * Per own account the parts of the year whose transactions are neither in the ledger nor in the
   * imported history (null when Firefly was not reachable). Only accounts with a gap.
   */
  accountGaps: { id: string; name: string; iban: string | null; gaps: Range[] }[] | null;
  /** Overview of the vooraf ingevulde gegevens (Belastingdienst), read from the uploaded PDF. */
  via: { filename: string; posten: { key: string; label: string; cents: number; page: number }[] }[];
  /** Gifts checked against the ANBI register (when it was read in). */
  anbi: { loaded: boolean; notFound: { counterparty: string; cents: number; count: number }[] };
  /** Gifts of last year per counterparty (confirmed history and ib-gift in the ledger), to spot a missing one. */
  previousGifts: { counterparty: string; cents: number }[];
  /** Zorgkosten: declaratie lines, and per bank payment whether it is covered, needs an invoice, ... */
  zorg: ZorgAnalyse;
  /** Value of the holdings of investment accounts on the reference date, per Firefly account id. */
  valuations: Record<string, { cents: number; date: string; source: string }>;
}

export type AccountKind = 'betaal' | 'spaar' | 'belegging' | 'lijfrente' | 'zakelijk' | 'kas' | 'tegoed';

function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Sign of a tagged split: money out counts as a cost; money back reduces it. Income tags the other way round. */
function signed(tag: IbTag, type: string, cents: number): number {
  if (INCOME_TAGS.has(tag)) return type === 'withdrawal' ? -cents : cents;
  return type === 'deposit' ? -cents : cents;
}

export async function collect(ctx: AppContext, year: number, today = ctx.now()): Promise<Collected> {
  // Earliest day the ledger holds anything (the bank link, or uploaded bank files before it).
  const ledgerStart = await effectiveLedgerStart(ctx);
  const yStart = `${year}-01-01`;
  const yEnd = `${year}-12-31`;
  const todayIso = today.toISOString().slice(0, 10);

  const from = yStart > ledgerStart ? yStart : ledgerStart;
  const to = yEnd < todayIso ? yEnd : todayIso;
  const coverage = from <= to ? { from, to } : null;
  const coverageComplete = coverage !== null && from === yStart && to === yEnd;

  const tagged = Object.fromEntries(IB_TAGS.map((t) => [t, [] as TaggedItem[]])) as Record<IbTag, TaggedItem[]>;
  if (coverage) {
    for (const tag of IB_TAGS) {
      const groups = await ctx.ff.listTagTransactions(tag, yStart, yEnd);
      const seen = new Set<number>();
      for (const g of groups) {
        for (const s of g.attributes.transactions) {
          const jid = Number(s.transaction_journal_id);
          if (!(s.tags ?? []).includes(tag) || seen.has(jid)) continue;
          seen.add(jid);
          tagged[tag].push({
            journalId: jid,
            source: 'firefly',
            date: s.date.slice(0, 10),
            type: s.type,
            description: s.description,
            counterparty: counterparty(s),
            cents: signed(tag, s.type, toCents(s.amount)),
          });
        }
      }
    }
  }
  // Confirmed items from the old history (before the ledger start) count as well, except where an
  // uploaded bank file put the same account and date in the ledger.
  let ownAccounts: { id: string; attributes: FfAccount }[] = [];
  try {
    ownAccounts = await ctx.ff.listAccounts('asset');
  } catch {
    // Firefly unreachable: no coverage check (the IB overview needs Firefly anyway).
  }
  const uploads = await coverageAll(ctx);
  const idByName = new Map(ownAccounts.map((a) => [a.attributes.name.trim().toLowerCase(), a.id]));
  const covered = (account: string | null, date: string) => {
    const id = account ? idByName.get(account.trim().toLowerCase()) : undefined;
    const r = id ? uploads.get(id) : undefined;
    return r ? covers(r, date) : false;
  };
  const hist = await confirmedHistory(ctx, year, covered);
  const reviews = new Map(
    (await ctx.db.prepare('SELECT item_key, counts, note FROM ib_item_review WHERE year = ?').all(year) as { item_key: string; counts: number; note: string | null }[]).map((r) => [r.item_key, r]),
  );
  for (const tag of IB_TAGS) {
    tagged[tag].push(...hist[tag]);
    for (const it of tagged[tag]) {
      const r = reviews.get(itemKey(it));
      if (r) {
        it.counts = r.counts === 1;
        it.note = r.note;
      }
    }
    tagged[tag].sort((a, b) => a.date.localeCompare(b.date) || (a.journalId ?? 0) - (b.journalId ?? 0) || (a.historyId ?? 0) - (b.historyId ?? 0));
  }
  // Zorgkosten: the declaratieoverzicht leads, bank payments need a declaratie line or an invoice.
  const explicit = new Map([...reviews.entries()].map(([k, r]) => [k, { counts: r.counts === 1, note: r.note }]));
  const docs = await docProposals(ctx, year);
  const zorg = analyseZorg(tagged['ib-zorgkosten'], docs, itemKey, new Set(explicit.keys()));
  tagged['ib-zorgkosten'] = applyZorg(tagged['ib-zorgkosten'], zorg, itemKey, explicit);

  // Box 3 reference date is 1 January; Firefly's balance "at date X" is at the end of X.
  const peildatum = yStart;
  const balanceDate = addDays(yStart, -1);
  // Firefly balances are only meaningful from the opening balances (day before the ledger start).
  let balances: AccountBalance[] | null = null;
  if (balanceDate >= addDays(ledgerStart, -1)) {
    const toBalance = (a: { id: string; attributes: FfAccount }): AccountBalance => ({
      id: a.id,
      name: a.attributes.name,
      type: a.attributes.type,
      role: a.attributes.account_role,
      liabilityType: a.attributes.liability_type,
      iban: a.attributes.iban,
      cents: toCents(a.attributes.current_balance),
    });
    const assets = await ctx.ff.listAccounts('asset', balanceDate);
    const liabilities = await ctx.ff.listAccounts('liabilities', balanceDate);
    balances = [...assets, ...liabilities].map(toBalance);
  }

  const manualAssets = await ctx.db
    .prepare('SELECT id, kind, description, amount_cents, share_pct, note, subkind FROM manual_asset WHERE year = ? ORDER BY kind, id')
    .all(year) as unknown as ManualAssetRow[];

  const counts = await ctx.db
    .prepare(
      `SELECT reason, COUNT(*) AS n FROM review_item WHERE status = 'open' AND tx_date BETWEEN ? AND ? GROUP BY reason`,
    )
    .all(yStart, yEnd) as { reason: 'uncategorized' | 'ib_candidate'; n: number }[];
  const openReviewInYear = { uncategorized: 0, ib_candidate: 0 };
  for (const c of counts) openReviewInYear[c.reason] = c.n;

  const hImport = await getHistoryImport(ctx, year);
  let history: Collected['history'] = null;
  if (hImport) {
    const st = { open: 0, bevestigd: 0, afgewezen: 0 };
    for (const r of await ctx.db.prepare('SELECT status, COUNT(*) AS n FROM history_item WHERE year = ? GROUP BY status').all(year) as { status: keyof typeof st; n: number }[]) st[r.status] = r.n;
    history = { import: hImport, open: st.open, confirmed: st.bevestigd, rejected: st.afgewezen };
  }

  const prev = await ctx.db.prepare('SELECT inputs FROM tax_year WHERE year = ?').get(year - 1) as { inputs: string } | undefined;
  let previousYearIncome: number | null = null;
  if (prev) {
    const pi = parseInputs(prev.inputs);
    const parts = [...pi.inkomen.loon.map((l) => l.bedrag), ...pi.inkomen.overig.map((l) => l.bedrag)];
    const prevParams = PARAMS[year - 1];
    const ond = prevParams ? onderneming(prevParams.ondernemer, pi.onderneming) : null;
    if (ond) parts.push(ond.belastbareWinst / 100);
    else if (pi.inkomen.winstUitOnderneming !== null) parts.push(pi.inkomen.winstUitOnderneming);
    if (parts.length) previousYearIncome = Math.round(parts.reduce((a, b) => a + b, 0) * 100);
  }

  const accountKinds = Object.fromEntries(
    (await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: AccountKind }[]).map((r) => [r.account_id, r.kind]),
  );
  // Valuation on the reference date: one on 1 January, or else on 31 December before it.
  const valuations: Collected['valuations'] = {};
  for (const r of await ctx.db
    .prepare('SELECT account_id, date, value_cents, source FROM valuation WHERE date IN (?, ?) ORDER BY date')
    .all(peildatum, balanceDate) as { account_id: string; date: string; value_cents: number; source: string }[]) {
    valuations[r.account_id] = { cents: r.value_cents, date: r.date, source: r.source };
  }

  return {
    year,
    ledgerStart,
    coverage,
    coverageComplete,
    tagged,
    balances,
    peildatum,
    manualAssets,
    openReviewInYear,
    documents: await summarizeDocuments(ctx, year),
    missingDocuments: (await requiredDocuments(ctx, year)).slots.filter((x) => x.status === 'ontbreekt').map((x) => ({ title: x.title, need: x.need })),
    history,
    previousYearIncome,
    accountKinds,
    valuations,
    periods: await accountPeriods(ctx),
    accountGaps: ownAccounts.length ? await accountGapsOf(ctx, year, ownAccounts, hImport, todayIso) : null,
    zorg,
    anbi: await anbiCheck(ctx, year, tagged['ib-gift']),
    previousGifts: await previousGifts(ctx, year),
    via: docs.via.map((v) => ({ filename: v.filename, posten: v.posten.map((p) => ({ key: p.key, label: p.label, cents: p.cents, page: p.page })) })),
  };
}

/** Parts of the year per own account that neither the ledger nor the imported history covers. */
async function accountGapsOf(ctx: AppContext, year: number, accounts: { id: string; attributes: FfAccount }[], hImport: HistoryImportRow | null, today: string): Promise<NonNullable<Collected['accountGaps']>> {
  const periods = new Map((await accountPeriods(ctx)).map((p) => [p.accountId, p]));
  const kinds = new Map((await ctx.db.prepare('SELECT account_id, kind FROM account_kind').all() as { account_id: string; kind: string }[]).map((r) => [r.account_id, r.kind]));
  const out: NonNullable<Collected['accountGaps']> = [];
  for (const a of accounts) {
    if (a.attributes.account_role === 'cashWalletAsset' || kinds.get(a.id) === 'belegging' || kinds.get(a.id) === 'lijfrente') continue;
    const per = periods.get(a.id);
    if (presence(per, year) === 'niet') continue;
    if (a.attributes.active === false && !per?.closedOn) continue;
    const from = per?.openedOn && per.openedOn > `${year}-01-01` ? per.openedOn : `${year}-01-01`;
    const ends = [`${year}-12-31`, today, per?.closedOn ?? '9999-12-31'].sort();
    const to = ends[0]!;
    if (from > to) continue;
    const iban = a.attributes.iban ? a.attributes.iban.replace(/\s+/g, '').toUpperCase() : null;
    const ranges = [...await coverageOf(ctx, a.id)];
    const h = hImport?.accounts.find((x) => (x.iban && iban ? x.iban === iban : x.name.trim().toLowerCase() === a.attributes.name.trim().toLowerCase()));
    if (h && h.bron === 'bankbestand') ranges.push({ from: h.from, to: h.to });
    else if (h && hImport?.period_to) ranges.push({ from: h.from, to: hImport.period_to });
    const g = gaps(ranges, from, to);
    if (g.length) out.push({ id: a.id, name: a.attributes.name, iban, gaps: g });
  }
  return out;
}

async function anbiCheck(ctx: AppContext, year: number, gifts: TaggedItem[]): Promise<Collected['anbi']> {
  if (!await anbiLoaded(ctx)) return { loaded: false, notFound: [] };
  const missing = new Map<string, { counterparty: string; cents: number; count: number }>();
  for (const g of gifts) {
    if (g.counts === false || g.cents <= 0) continue;
    const hit = await findAnbi(ctx, g.counterparty, year);
    if (hit?.active) continue;
    const name = g.counterparty ?? g.description;
    const k = nameKey(name) ?? name;
    const e = missing.get(k) ?? { counterparty: name, cents: 0, count: 0 };
    e.cents += g.cents;
    e.count++;
    missing.set(k, e);
  }
  return { loaded: true, notFound: [...missing.values()].sort((a, b) => b.cents - a.cents) };
}

async function previousGifts(ctx: AppContext, year: number): Promise<Collected['previousGifts']> {
  const by = new Map<string, { counterparty: string; cents: number }>();
  const add = (name: string | null, cents: number) => {
    if (!name) return;
    const k = nameKey(name) ?? name;
    const e = by.get(k) ?? { counterparty: name, cents: 0 };
    e.cents += cents;
    by.set(k, e);
  };
  for (const r of await ctx.db.prepare(`SELECT counterparty, amount_cents FROM history_item WHERE year = ? AND status = 'bevestigd' AND tag = 'ib-gift'`).all(year - 1) as { counterparty: string | null; amount_cents: number }[]) add(r.counterparty, r.amount_cents);
  try {
    for (const g of await ctx.ff.listTagTransactions('ib-gift', `${year - 1}-01-01`, `${year - 1}-12-31`)) {
      for (const s of g.attributes.transactions) if ((s.tags ?? []).includes('ib-gift') && s.type === 'withdrawal') add(s.destination_name, toCents(s.amount));
    }
  } catch {
    // Firefly unreachable: only the history.
  }
  return [...by.values()];
}
