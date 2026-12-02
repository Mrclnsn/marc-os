import type { AppContext } from '../context';
import { getSetting } from '../db/index';
import type { FlatTx } from '../ledger/flatten';
import { getWholeLedger } from '../ledger/cache';
import { HistoryIndex } from './history';
import { ibanKey, looksLikePerson, nameKey } from './keys';
import { askCategory, minimise, readApiKey, type LlmQuestion } from './llm';

/**
 * Category suggestions in layers (architecture, data flow 2):
 *   Firefly rule (already applied) → history (incl. starter list) → language model.
 * A suggestion is never booked by itself; Marc confirms.
 */

export type SuggestionSource = 'historie' | 'startlijst' | 'llm' | 'geen';

export interface Suggestion {
  source: SuggestionSource;
  category: string | null;
  ibTag: string | null;
  /** "4 van 6" for history. */
  confidence: string | null;
  reason: string;
  /** A language model question is queued or running. */
  pending: boolean;
  /** For llm: what was (or would be) shared, shown on screen. */
  shared: LlmQuestion | null;
  /** Why the language model chose the IB tag, or that it is judging (review queue). */
  ibNote?: string | null;
  ibPending?: boolean;
}

export interface LlmStatus {
  enabled: boolean;
  skipPersons: boolean;
  keyPresent: boolean;
  model: string;
  limit: number;
  usedToday: number;
  demo?: true;
}

export async function llmStatus(ctx: AppContext): Promise<LlmStatus> {
  const used = await ctx.db
    .prepare(`SELECT COUNT(*) AS n FROM llm_call WHERE date(at, 'localtime') = date('now', 'localtime')`)
    .get() as { n: number };
  return {
    enabled: await getSetting(ctx.db, 'llm_enabled') !== '0',
    skipPersons: await getSetting(ctx.db, 'llm_skip_persons') !== '0',
    keyPresent: readApiKey(ctx.config.ANTHROPIC_API_KEY_FILE) !== null,
    model: await getSetting(ctx.db, 'llm_model') || ctx.config.LLM_MODEL,
    limit: ctx.config.LLM_DAILY_LIMIT,
    usedToday: used.n,
    ...(ctx.demo ? { demo: true as const } : {}),
  };
}

interface StarterRow {
  cp_key: string;
  name: string;
  category: string | null;
  count: number;
}

async function starterLookup(ctx: AppContext, t: FlatTx): Promise<StarterRow | null> {
  const ik = ibanKey(t.counterpartyIban);
  const nk = nameKey(t.counterparty);
  if (nk) {
    const r = await ctx.db.prepare('SELECT cp_key, name, category, count FROM starter_entry WHERE cp_key = ? AND category IS NOT NULL').get(nk) as StarterRow | undefined;
    if (r) return r;
  }
  if (ik) {
    const rows = await ctx.db.prepare('SELECT cp_key, name, category, count FROM starter_entry WHERE iban = ? AND category IS NOT NULL').all(ik) as unknown as StarterRow[];
    // One IBAN for several names (payment provider): only use it when they agree.
    if (rows.length && rows.every((r) => r.category === rows[0]!.category)) return rows[0]!;
  }
  return null;
}

export const kindOf = (t: Pick<FlatTx, 'type'>): 'uitgave' | 'inkomst' => (t.type === 'deposit' ? 'inkomst' : 'uitgave');

export function questionFor(t: FlatTx): LlmQuestion {
  return { counterparty: t.counterparty ?? '', description: t.description, euros: Math.abs(t.cents) / 100, kind: kindOf(t) };
}

/** Suggestions for a set of (uncategorised) transactions. Queues language model questions in the background. */
export async function suggestFor(ctx: AppContext, txs: FlatTx[], ibHints: Map<number, string | null> = new Map()): Promise<Map<number, Suggestion>> {
  const out = new Map<number, Suggestion>();
  if (!txs.length) return out;
  const history = new HistoryIndex(await getWholeLedger(ctx));
  const status = await llmStatus(ctx);

  for (const t of txs) {
    const hintTag = ibHints.get(t.journalId) ?? null;
    const base = { ibTag: hintTag, confidence: null, pending: false, shared: null };

    const h = history.lookup(t);
    if (h) {
      const others = h.others.length ? `, ${h.others.map((o) => `${o.count} keer ${o.category}`).join(', ')}` : '';
      out.set(t.journalId, {
        ...base,
        source: 'historie',
        category: h.category,
        confidence: `${h.count} van ${h.total}`,
        reason: `${t.counterparty ?? 'Deze tegenpartij'} is eerder ${h.count} van de ${h.total} keer als ${h.category} geboekt${others}${h.via === 'iban' ? ' (herkend aan het tegenrekeningnummer)' : ''}.`,
      });
      continue;
    }

    const s = await starterLookup(ctx, t);
    if (s) {
      out.set(t.journalId, {
        ...base,
        source: 'startlijst',
        category: s.category,
        reason: `In de historie tot oktober 2026 ${s.count} keer voorgekomen; op de startlijst ingedeeld als ${s.category}.`,
      });
      continue;
    }

    const key = nameKey(t.counterparty);
    const stored = key
      ? (await ctx.db.prepare('SELECT category, ib_tag, reason FROM suggestion WHERE cp_key = ?').get(key) as
          | { category: string | null; ib_tag: string | null; reason: string | null }
          | undefined)
      : undefined;
    if (stored) {
      out.set(t.journalId, {
        ...base,
        source: stored.category ? 'llm' : 'geen',
        category: stored.category,
        // Old stored answers may carry an IB tag from the language model: not used any more.
        ibTag: hintTag,
        reason: stored.reason || (stored.category ? '' : 'Het taalmodel kon deze tegenpartij niet indelen.'),
        shared: minimise(questionFor(t)),
      });
      continue;
    }

    // Nothing known: decide whether to ask the language model.
    let reason: string;
    let pending = false;
    if (!key || t.type === 'transfer') reason = 'Geen tegenpartij om op te zoeken.';
    else if (status.skipPersons && looksLikePerson(t.counterparty, t.description)) reason = 'Niet aan het taalmodel gevraagd: de tegenpartij lijkt een persoon. Kies zelf een categorie.';
    else if (!status.enabled) reason = 'Geen historie, en het taalmodel staat uit (Instellingen).';
    else if (!status.keyPresent) reason = 'Geen historie, en er is geen API-sleutel voor het taalmodel (ANTHROPIC_API_KEY in .env).';
    else if (status.usedToday >= status.limit) reason = `Geen historie; het daglimiet van ${status.limit} taalmodelvragen is bereikt. Morgen opnieuw.`;
    else {
      pending = enqueue(ctx, key, t);
      reason = 'Voorstel van het taalmodel wordt opgehaald…';
    }
    out.set(t.journalId, { ...base, source: 'geen', category: null, reason, pending, shared: null });
  }
  return out;
}

// --- background queue for language model questions ---------------------------------------

const queued = new Set<string>();
let chain: Promise<void> = Promise.resolve();

/** Ask once per counterparty key; returns true when a question is queued or running. */
function enqueue(ctx: AppContext, key: string, t: FlatTx): boolean {
  if (queued.has(key)) return true;
  queued.add(key);
  chain = chain
    .then(async () => {
      await askAndStore(ctx, key, questionFor(t), 'review');
    })
    .catch((err) => console.error('llm suggestion failed', String(err)))
    .finally(() => queued.delete(key));
  return true;
}

/** Waits until the queue is empty (tests, CLI). */
export function drainLlmQueue(): Promise<void> {
  return chain;
}

export type LlmAskFn = typeof askCategory;
let askImpl: LlmAskFn = askCategory;
/** Tests replace the API call. */
export function setLlmImplementation(fn: LlmAskFn | null): void {
  askImpl = fn ?? askCategory;
}

export async function askAndStore(ctx: AppContext, key: string, q: LlmQuestion, purpose: 'review' | 'startlijst') {
  const status = await llmStatus(ctx);
  if (!status.enabled || status.usedToday >= status.limit) return null;
  const apiKey = readApiKey(ctx.config.ANTHROPIC_API_KEY_FILE);
  if (!apiKey) return null;
  try {
    // Minimise at the boundary, whatever implementation does the call.
    const a = await askImpl(minimise(q), { apiKey, model: status.model });
    await ctx.db
      .prepare('INSERT INTO llm_call (cp_key, model, purpose, result) VALUES (?, ?, ?, ?)')
      .run(key, status.model, purpose, a.category ? 'ok' : 'geen');
    if (purpose === 'review') {
      await ctx.db
        .prepare(
          `INSERT INTO suggestion (cp_key, category, ib_tag, source, reason, model) VALUES (?, ?, ?, 'llm', ?, ?)
           ON CONFLICT(cp_key) DO UPDATE SET category=excluded.category, ib_tag=excluded.ib_tag, reason=excluded.reason, model=excluded.model, created_at=datetime('now'), accepted=NULL`,
        )
        .run(key, a.category, a.ibTag, a.reason, status.model);
    }
    return a;
  } catch (err) {
    await ctx.db
      .prepare('INSERT INTO llm_call (cp_key, model, purpose, result, error) VALUES (?, ?, ?, ?, ?)')
      .run(key, status.model, purpose, 'fout', String(err).slice(0, 300));
    throw err;
  }
}

/** Records whether a stored language model suggestion was taken over (for the statistics). */
export async function markSuggestion(ctx: AppContext, counterparty: string | null, accepted: boolean) {
  const key = nameKey(counterparty);
  if (key) await ctx.db.prepare('UPDATE suggestion SET accepted = ? WHERE cp_key = ?').run(accepted ? 1 : 0, key);
}
