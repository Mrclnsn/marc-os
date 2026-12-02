import { askIb, cachedVerdicts, type IbAsk, ibLlmUsable, type IbVerdict, verdictKey } from '../ib/ib-llm';
import { ibAsk } from '../ib/recognize-ib';
import { isInsurer } from '../ib/extract/recognize';
import { APP_RULE_GROUP_TITLE, isIbTag } from '../constants';
import type { AppContext } from '../context';
import { getSetting, setSetting, tx } from '../db/index';
import { FireflyError } from '../firefly/client';
import type { FfSplit, FfTransactionGroup } from '../firefly/types';
import { getWholeLedger, invalidateLedger } from '../ledger/cache';
import { flattenSplit, type FlatTx } from '../ledger/flatten';
import { ibanKey } from '../suggest/keys';
import { markSuggestion, suggestFor, type Suggestion } from '../suggest/service';
import { counterparty } from './hints';

export interface ReviewRow {
  id: number;
  group_id: number;
  journal_id: number;
  reason: 'uncategorized' | 'ib_candidate';
  suggested_tag: string | null;
  status: string;
  tx_date: string | null;
  created_at: string;
}

export interface ReviewView extends ReviewRow {
  transaction: {
    date: string;
    type: string;
    amount: string;
    description: string;
    counterparty: string | null;
    source: string | null;
    destination: string | null;
    category: string | null;
    tags: string[];
  } | null;
}

export class ReviewError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

async function loadGroups(ctx: AppContext, groupIds: number[]): Promise<Map<number, FfTransactionGroup | null>> {
  const groups = new Map<number, FfTransactionGroup | null>();
  const ids = [...new Set(groupIds)];
  // Small concurrency: Firefly on a laptop is not fast.
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(
      ids.slice(i, i + 4).map(async (gid) => {
        try {
          groups.set(gid, (await ctx.ff.getTransactionGroup(gid)).attributes);
        } catch (err) {
          if (err instanceof FireflyError && err.status === 404) groups.set(gid, null);
          else throw err;
        }
      }),
    );
  }
  return groups;
}

async function dismissGone(ctx: AppContext, rowId: number) {
  // Deleted in Firefly without a webhook reaching us.
  await ctx.db.prepare(`UPDATE review_item SET status = 'dismissed', resolved_at = datetime('now'), resolved_via = 'verwijderd' WHERE id = ?`).run(rowId);
}

/** Open review items (one per reason), enriched with live transaction details from Firefly. */
export async function listOpen(ctx: AppContext, limit = 100): Promise<ReviewView[]> {
  const rows = await ctx.db
    .prepare(`SELECT * FROM review_item WHERE status = 'open' ORDER BY tx_date DESC, id DESC LIMIT ?`)
    .all(limit) as unknown as ReviewRow[];
  const groups = await loadGroups(ctx, rows.map((r) => r.group_id));
  const out: ReviewView[] = [];
  for (const r of rows) {
    const g = groups.get(r.group_id);
    if (g === null) {
      await dismissGone(ctx, r.id);
      continue;
    }
    const s = g?.transactions.find((t) => Number(t.transaction_journal_id) === r.journal_id);
    out.push({ ...r, transaction: s ? view(s) : null });
  }
  return out;
}

function view(s: FfSplit): NonNullable<ReviewView['transaction']> {
  return {
    date: s.date.slice(0, 10),
    type: s.type,
    amount: s.amount,
    description: s.description,
    counterparty: counterparty(s),
    source: s.source_name,
    destination: s.destination_name,
    category: s.category_name || null,
    tags: s.tags ?? [],
  };
}

/** The review queue as the screen shows it: one entry per transaction, with a suggestion. */
export interface QueueItem {
  /** Id of the first open review row for this transaction (used for resolve/dismiss). */
  id: number;
  reasons: ('uncategorized' | 'ib_candidate')[];
  createdAt: string;
  tx: FlatTx;
  suggestion: Suggestion;
}

export async function listQueue(ctx: AppContext, limit = 200): Promise<QueueItem[]> {
  const rows = await ctx.db
    .prepare(`SELECT * FROM review_item WHERE status = 'open' ORDER BY tx_date ASC, id ASC LIMIT ?`)
    .all(limit * 2) as unknown as ReviewRow[];
  const groups = await loadGroups(ctx, rows.map((r) => r.group_id));

  const byJournal = new Map<number, { rows: ReviewRow[]; tx: FlatTx }>();
  for (const r of rows) {
    const g = groups.get(r.group_id);
    if (g === null) {
      await dismissGone(ctx, r.id);
      continue;
    }
    const s = g?.transactions.find((t) => Number(t.transaction_journal_id) === r.journal_id);
    if (!s) continue;
    const entry = byJournal.get(r.journal_id) ?? { rows: [], tx: flattenSplit(r.group_id, s) };
    entry.rows.push(r);
    byJournal.set(r.journal_id, entry);
  }
  let entries = [...byJournal.values()].slice(0, limit);
  const hints = new Map(entries.map((e) => [e.tx.journalId, e.rows.find((r) => r.suggested_tag)?.suggested_tag ?? null]));

  // The language model leads on IB tags (Marc, 21-10). Cached verdicts apply at once; the rest is
  // asked in the background. A pure IB item the model rejects (gift card, premium…) is dismissed.
  const ib = await ibForQueue(ctx, entries.map((e) => e.tx));
  const kept: typeof entries = [];
  for (const e of entries) {
    const v = ib.get(e.tx.journalId);
    if (v?.verdict && v.verdict.tag === null && e.rows.every((r) => r.reason === 'ib_candidate')) {
      for (const r of e.rows) await ctx.db.prepare(`UPDATE review_item SET status = 'dismissed', resolved_at = datetime('now'), resolved_via = 'taalmodel' WHERE id = ?`).run(r.id);
      continue;
    }
    if (v?.verdict) hints.set(e.tx.journalId, v.verdict.tag);
    kept.push(e);
  }
  entries = kept;
  // Only uncategorised transactions need a category suggestion; IB-only items keep their category.
  const suggestions = await suggestFor(ctx, entries.filter((e) => !e.tx.category).map((e) => e.tx), hints);

  return entries.map((e) => {
    const v = ib.get(e.tx.journalId);
    const base = suggestions.get(e.tx.journalId);
    const ibNote = v?.verdict ? (v.verdict.tag ? `Taalmodel: ${v.verdict.reden}` : null) : v?.pending ? 'Het taalmodel beoordeelt of dit een IB-post is…' : null;
    return { id: e.rows[0]!.id,
    reasons: e.rows.map((r) => r.reason),
    createdAt: e.rows[0]!.created_at,
    tx: e.tx,
    suggestion: { ...(base ? { ...base, ibTag: hints.get(e.tx.journalId) ?? null } : {
        source: 'geen',
        category: e.tx.category,
        ibTag: hints.get(e.tx.journalId) ?? null,
        confidence: null,
        reason: 'Heeft al een categorie; alleen de post voor de aangifte is nog te beoordelen.',
        pending: false,
        shared: null,
      }), ibNote, ibPending: Boolean(v?.pending && !v.verdict) },
  };
  });
}

const ibInFlight = new Set<string>();
let ibChain: Promise<void> = Promise.resolve();

/** Per transaction: the cached verdict of the language model, or whether one is being asked. */
async function ibForQueue(ctx: AppContext, txs: FlatTx[]): Promise<Map<number, { verdict: IbVerdict | null; pending: boolean }>> {
  const out = new Map<number, { verdict: IbVerdict | null; pending: boolean }>();
  const asks: { journalId: number; key: string; ask: IbAsk }[] = [];
  for (const t of txs) {
    if (t.type !== 'withdrawal' && t.type !== 'deposit') continue;
    const key = verdictKey({ counterparty: t.counterparty, description: t.description, kind: t.type === 'deposit' ? 'inkomst' : 'uitgave' });
    if (!key) continue;
    asks.push({ journalId: t.journalId, key, ask: await ibAsk(ctx, { type: t.type, counterparty: t.counterparty, description: t.description, date: t.date, euros: Math.abs(t.cents) / 100 }) });
  }
  const cached = await cachedVerdicts(ctx, asks.map((a) => a.key));
  const usable = await ibLlmUsable(ctx);
  const missing = asks.filter((a) => !cached.has(a.key) && !ibInFlight.has(a.key));
  if (usable && missing.length) {
    for (const m of missing) ibInFlight.add(m.key);
    ibChain = ibChain
      .then(async () => {
        await askIb(ctx, missing.map((m) => m.ask));
      })
      .catch((err) => console.error('ib verdict failed', String(err)))
      .finally(() => {
        for (const m of missing) ibInFlight.delete(m.key);
      });
  }
  for (const a of asks) {
    const v = cached.get(a.key);
    const isInsurerZorg = v?.tag === 'ib-zorgkosten' && isInsurer(txs.find((t) => t.journalId === a.journalId)?.counterparty);
    out.set(a.journalId, { verdict: v ? (isInsurerZorg ? { tag: null, reden: 'Betaling aan de zorgverzekeraar.' } : v) : null, pending: !v && (usable || ibInFlight.has(a.key)) });
  }
  return out;
}

/** Waits until the background IB questions are done (tests). */
export function drainIbQueue(): Promise<void> {
  return ibChain;
}

export type RuleBasis = 'naam' | 'iban' | 'omschrijving';

export interface ResolveInput {
  category?: string;
  addTags?: string[];
  /** Note on the transaction in Firefly (optional). */
  note?: string;
  /** "Altijd zo": also create a Firefly rule. */
  always?: boolean;
  /** What the rule looks at; default: counterparty name. */
  basis?: RuleBasis;
  /** The word for basis "omschrijving". */
  word?: string;
  /** The suggestion that was shown, so the statistics know whether it was taken over. */
  suggested?: { source: string; category: string | null };
}

export async function resolveItem(ctx: AppContext, id: number, input: ResolveInput) {
  const row = await ctx.db.prepare('SELECT * FROM review_item WHERE id = ?').get(id) as ReviewRow | undefined;
  if (!row) throw new ReviewError('Onbekend item.', 404);
  if (!input.category && !input.addTags?.length) throw new ReviewError('Kies een categorie of een post voor de aangifte.');

  const addTags = input.addTags ?? [];
  for (const t of addTags) if (!isIbTag(t)) throw new ReviewError(`Onbekende tag: ${t}`);

  if (input.category) {
    const cats = await ctx.ff.listCategories();
    if (!cats.some((c) => c.attributes.name === input.category)) throw new ReviewError(`Onbekende categorie: ${input.category}`);
  }
  if (input.always && input.basis === 'omschrijving' && !(input.word ?? '').trim()) throw new ReviewError('Kies een woord uit de omschrijving voor de regel.');

  const group = await ctx.ff.getTransactionGroup(row.group_id);
  const split = group.attributes.transactions.find((t) => Number(t.transaction_journal_id) === row.journal_id);
  if (!split) throw new ReviewError('Transactie niet gevonden in Firefly.', 404);

  // Check the rule first, so a refused rule does not leave a half-done booking.
  if (input.always) ruleTriggers(split, input.basis ?? 'naam', input.word);

  const tags = [...new Set([...(split.tags ?? []), ...addTags])];
  const note = input.note?.trim();
  await ctx.ff.updateSplit(row.group_id, row.journal_id, {
    ...(input.category ? { category_name: input.category } : {}),
    tags,
    ...(note ? { notes: [split.notes, note].filter(Boolean).join('\n') } : {}),
  });
  invalidateLedger();

  const sug = input.suggested;
  const tookSuggestion = Boolean(sug && sug.category && input.category === sug.category && sug.source !== 'geen');
  const via = input.always ? 'regel' : tookSuggestion ? `voorstel-${sug!.source}` : 'hand';
  if (sug?.source === 'llm') await markSuggestion(ctx, counterparty(split), tookSuggestion);

  // Mark what this settles. The webhook from the update would do the same; doing it here keeps the UI instant.
  await tx(ctx.db, async () => {
    if (input.category || split.category_name) {
      await ctx.db
        .prepare(`UPDATE review_item SET status='resolved', resolved_at=datetime('now'), resolved_via=? WHERE journal_id=? AND reason='uncategorized' AND status='open'`)
        .run(via, row.journal_id);
    }
    if (tags.some((t) => t.startsWith('ib-')) || row.reason === 'ib_candidate' || input.category) {
      await ctx.db
        .prepare(`UPDATE review_item SET status='resolved', resolved_at=datetime('now'), resolved_via=? WHERE journal_id=? AND reason='ib_candidate' AND status='open'`)
        .run(via, row.journal_id);
    }
  });

  let rule: { id: string; title: string } | null = null;
  if (input.always) rule = await createRuleFor(ctx, split, input.category, addTags, input.basis ?? 'naam', input.word);
  return { ok: true, rule };
}

export async function dismissItem(ctx: AppContext, id: number) {
  const row = await ctx.db.prepare('SELECT journal_id FROM review_item WHERE id = ?').get(id) as { journal_id: number } | undefined;
  if (!row) throw new ReviewError('Onbekend of al afgehandeld item.', 404);
  const res = await ctx.db
    .prepare(`UPDATE review_item SET status='dismissed', resolved_at=datetime('now'), resolved_via='weggelegd' WHERE journal_id=? AND status='open'`)
    .run(row.journal_id);
  if (res.changes === 0) throw new ReviewError('Onbekend of al afgehandeld item.', 404);
  return { ok: true };
}

export async function ruleGroupId(ctx: AppContext): Promise<string> {
  const cached = await getSetting(ctx.db, 'rule_group_id');
  const groups = await ctx.ff.listRuleGroups();
  if (cached && groups.some((g) => g.id === cached)) return cached;
  const existing = groups.find((g) => g.attributes.title === APP_RULE_GROUP_TITLE);
  const id = existing?.id ?? (await ctx.ff.createRuleGroup(APP_RULE_GROUP_TITLE, 'Regels aangemaakt vanuit de app ("altijd zo" en regelbeheer).')).id;
  await setSetting(ctx.db, 'rule_group_id', id);
  return id;
}

type SplitLike = Pick<FfSplit, 'type' | 'source_name' | 'destination_name' | 'source_iban' | 'destination_iban' | 'description'>;

/** The Firefly triggers for "altijd zo" on the chosen basis. Throws a ReviewError when it cannot work. */
export function ruleTriggers(s: SplitLike, basis: RuleBasis, word?: string): { type: string; value: string }[] {
  if (s.type !== 'withdrawal' && s.type !== 'deposit') throw new ReviewError('"Altijd zo" werkt alleen voor uitgaven en inkomsten.');
  const out = s.type === 'withdrawal';
  const typeTrigger = { type: 'transaction_type', value: s.type };
  if (basis === 'naam') {
    const name = counterparty(s);
    if (!name) throw new ReviewError('Deze transactie heeft geen tegenpartij om op te letten.');
    return [typeTrigger, { type: out ? 'destination_account_is' : 'source_account_is', value: name }];
  }
  if (basis === 'iban') {
    const iban = ibanKey(out ? s.destination_iban : s.source_iban);
    if (!iban) throw new ReviewError('Deze transactie heeft geen tegenrekeningnummer. Kies naam of omschrijving.');
    return [typeTrigger, { type: out ? 'destination_account_nr_is' : 'source_account_nr_is', value: iban }];
  }
  const w = (word ?? '').trim();
  if (w.length < 3) throw new ReviewError('Het woord moet minstens 3 tekens hebben.');
  return [typeTrigger, { type: 'description_contains', value: w }];
}

/** How many existing transactions in the book a rule on this basis would match (for the preview). */
export async function rulePreview(ctx: AppContext, id: number, basis: RuleBasis, word?: string) {
  const row = await ctx.db.prepare('SELECT * FROM review_item WHERE id = ?').get(id) as ReviewRow | undefined;
  if (!row) throw new ReviewError('Onbekend item.', 404);
  const group = await ctx.ff.getTransactionGroup(row.group_id);
  const split = group.attributes.transactions.find((t) => Number(t.transaction_journal_id) === row.journal_id);
  if (!split) throw new ReviewError('Transactie niet gevonden in Firefly.', 404);
  const triggers = ruleTriggers(split, basis, word);
  const ledger = await getWholeLedger(ctx);
  const matches = ledger.filter((t) => matchesTriggers(t, triggers));
  return {
    triggers,
    count: matches.length,
    examples: matches.slice(0, 5).map((t) => ({ date: t.date, counterparty: t.counterparty, description: t.description, cents: t.cents, category: t.category })),
  };
}

/** Local evaluation of the simple triggers the app creates (for previews and rule tests). */
export function matchesTriggers(t: FlatTx, triggers: { type: string; value: string; prohibited?: boolean; active?: boolean }[], strict = true): boolean {
  const lc = (s: string | null | undefined) => (s ?? '').toLowerCase();
  const live = triggers.filter((tr) => tr.active !== false && tr.type !== 'user_action');
  if (!live.length) return false;
  const test = (tr: { type: string; value: string; prohibited?: boolean }) => {
    const v = lc(tr.value);
    const out = t.type === 'withdrawal';
    let ok: boolean;
    switch (tr.type) {
      case 'transaction_type':
        ok = t.type === tr.value;
        break;
      case 'destination_account_is':
        ok = out && lc(t.counterparty) === v;
        break;
      case 'source_account_is':
        ok = t.type === 'deposit' && lc(t.counterparty) === v;
        break;
      case 'destination_account_contains':
        ok = out && lc(t.counterparty).includes(v);
        break;
      case 'source_account_contains':
        ok = t.type === 'deposit' && lc(t.counterparty).includes(v);
        break;
      case 'destination_account_nr_is':
        ok = out && ibanKey(t.counterpartyIban) === ibanKey(tr.value);
        break;
      case 'source_account_nr_is':
        ok = t.type === 'deposit' && ibanKey(t.counterpartyIban) === ibanKey(tr.value);
        break;
      case 'account_nr_is':
        ok = ibanKey(t.counterpartyIban) === ibanKey(tr.value);
        break;
      case 'account_is':
        ok = lc(t.counterparty) === v || lc(t.account) === v || lc(t.toAccount) === v;
        break;
      case 'account_contains':
        ok = lc(t.counterparty).includes(v) || lc(t.account).includes(v) || lc(t.toAccount).includes(v);
        break;
      case 'destination_account_starts':
        ok = out && lc(t.counterparty).startsWith(v);
        break;
      case 'source_account_starts':
        ok = t.type === 'deposit' && lc(t.counterparty).startsWith(v);
        break;
      case 'category_is':
        ok = lc(t.category) === v;
        break;
      case 'has_no_category':
        ok = !t.category;
        break;
      case 'tag_is':
        ok = t.tags.some((x) => lc(x) === v);
        break;
      case 'description_contains':
        ok = lc(t.description).includes(v);
        break;
      case 'description_starts':
        ok = lc(t.description).startsWith(v);
        break;
      case 'description_is':
        ok = lc(t.description) === v;
        break;
      case 'amount_more':
        ok = Math.abs(t.cents) > Math.round(Number(tr.value) * 100);
        break;
      case 'amount_less':
        ok = Math.abs(t.cents) < Math.round(Number(tr.value) * 100);
        break;
      case 'amount_exactly':
        ok = Math.abs(t.cents) === Math.round(Number(tr.value) * 100);
        break;
      default:
        // Unknown trigger types (made in Firefly itself): cannot be evaluated here.
        return false;
    }
    return tr.prohibited ? !ok : ok;
  };
  return strict ? live.every(test) : live.some(test);
}

/** Trigger types the app can evaluate locally (for previews and tests). Others only run in Firefly. */
export const LOCAL_TRIGGERS = new Set([
  'transaction_type', 'destination_account_is', 'source_account_is', 'destination_account_contains', 'source_account_contains',
  'destination_account_starts', 'source_account_starts', 'destination_account_nr_is', 'source_account_nr_is', 'account_nr_is',
  'account_is', 'account_contains', 'description_contains', 'description_starts', 'description_is', 'amount_more', 'amount_less',
  'amount_exactly', 'category_is', 'has_no_category', 'tag_is',
]);

/** Creates a Firefly rule in the app's rule group: future transactions on this basis get the same category and tags. */
async function createRuleFor(ctx: AppContext, s: FfSplit, category: string | undefined, tags: string[], basis: RuleBasis, word?: string) {
  const triggers = ruleTriggers(s, basis, word);
  const groupId = await ruleGroupId(ctx);
  const existingTitles = new Set((await ctx.ff.listRules()).map((r) => r.attributes.title));
  const what = [category, ...tags].filter(Boolean).join(', ');
  const subject = basis === 'naam' ? counterparty(s) : basis === 'iban' ? triggers[1]!.value : `"${triggers[1]!.value}"`;
  const base = `App: ${subject} → ${what}`.slice(0, 95);
  let title = base;
  for (let n = 2; existingTitles.has(title); n++) title = `${base} (${n})`;

  const created = await ctx.ff.createRule({
    title,
    description: 'Aangemaakt door het huishoudboekje ("altijd zo").',
    rule_group_id: groupId,
    trigger: 'store-journal',
    triggers,
    actions: [...(category ? [{ type: 'set_category', value: category }] : []), ...tags.map((t) => ({ type: 'add_tag', value: t }))],
  });
  return { id: created.id, title };
}
