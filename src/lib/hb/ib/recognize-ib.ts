import type { IbTag } from '../constants';
import type { AppContext } from '../context';
import type { FfSplit } from '../firefly/types';
import { counterparty, ibHint } from '../review/hints';
import { nameKey } from '../suggest/keys';
import { anbiIndex, type AnbiIndex, findAnbiIn } from './anbi';
import { askIb, type IbAsk, verdictKey } from './ib-llm';
import { isInsurer } from './extract/recognize';
import { docProposals } from './extract/proposals';

/**
 * Possible IB items. The language model decides (Marc, 21-10: "woorden zijn te ambigu"); the fixed
 * rules below are the facts it gets and the fallback when it does not judge:
 *   1. keywords in counterparty and description (review/hints.ts)
 *   2. a counterparty that carries an IB tag elsewhere in the ledger
 *   3. an institution in the ANBI register (gift)
 *   4. a care provider from the declaratieoverzicht of this or last year (zorgkosten)
 *   5. known parties: mortgage lenders (hypotheekrente) and pension/lijfrente providers (lijfrente)
 * Payments to a health insurer are never zorgkosten (premium, eigen risico), whoever decides.
 */

export type IbReason = 'trefwoord' | 'tegenpartij' | 'anbi' | 'zorgverlener' | 'partij' | 'taalmodel';

export interface TxLike {
  type: 'withdrawal' | 'deposit' | 'transfer' | string;
  counterparty: string | null;
  description: string;
  date: string;
}

export type IbRecognizer = (t: TxLike) => { tag: IbTag; reason: IbReason; detail?: string } | null;

const LENDERS =
  /\b(hypothe\w*|florius|obvion|munt hypotheken|bijbouwe|lloyds bank|argenta|blg wonen|tellius|hypotrust|venn hypotheken|merius|attens|woonfonds|dynamic credit|rnhb|syntrus|vista hypotheken|tulp hypotheken|hollandse hypotheekbank|nibc|stater)\b/i;
/** Only pensions and lijfrente: always a candidate. */
const PENSION_ONLY = /\b(brand new day|brightpensioen|bright pensioen|lifetri|meesman pensioen|bfp bank|lijfrente)\b/i;
/** Insurers that also sell other products: only with a premium-like description. */
const PENSION_MIXED = /\b(zwitserleven|nationale.?nederlanden|centraal beheer|a\.?s\.?r\.?|aegon|allianz|achmea|reaal|movir|robeco|de goudse|scildon|dela)\b/i;
const PREMIUM = /\b(premie|inleg|storting|lijfrente|pensioen|banksparen|koopsom)\b/i;

const GENERIC = new Set(['apotheek', 'huisarts', 'huisartsen', 'praktijk', 'maatschap', 'cooperatie', 'zorg', 'centrum', 'nederland', 'holding', 'groep', 'group', 'van', 'den', 'der', 'het', 'stichting', 'tandarts', 'tandartsen', 'fysiotherapie', 'buitenland', 'buitenlandse', 'zorgverleners', 'amsterdam', 'rotterdam', 'utrecht', 'groningen', 'assen', 'centraal', 'ziekenhuis']);

/** Distinctive words of a provider name ("Maatschap Van Den Hombergh De Boer" → hombergh, boer). */
export function distinctive(name: string): string[] {
  return (nameKey(name) ?? '').split(' ').filter((w) => w.length >= 4 && !GENERIC.has(w));
}

/** A counterparty matches a provider when all its distinctive words occur, or one of at least seven letters. */
export function providerMatch(provider: string[], counterparty: string | null): boolean {
  if (!provider.length || !counterparty) return false;
  const words = new Set((nameKey(counterparty) ?? '').split(' '));
  return provider.every((w) => words.has(w)) || provider.some((w) => w.length >= 7 && words.has(w));
}

export async function careProviders(ctx: AppContext, year: number): Promise<{ name: string; words: string[] }[]> {
  const out = new Map<string, { name: string; words: string[] }>();
  for (const y of [year, year - 1]) {
    for (const d of (await docProposals(ctx, y)).zorg) {
      for (const r of d.regels) {
        const n = r.zorgverlener?.trim();
        if (!n || isInsurer(n)) continue;
        const words = distinctive(n);
        if (words.length) out.set(words.join(' '), { name: n, words });
      }
    }
  }
  return [...out.values()];
}

interface Signals {
  hint: IbTag | null;
  known: IbTag | null;
  anbi: ReturnType<typeof findAnbiIn>;
  provider: string | null;
  party: IbTag | null;
  insurer: boolean;
}

/** Wat de herkenning vooraf laadt: het ANBI-register en de zorgverleners per jaar. */
interface Pre {
  anbi: AnbiIndex;
  providersOf: (y: number) => { name: string; words: string[] }[];
}

/** Laadt alles wat de vaste regels nodig hebben voor deze jaren (de herkenning zelf is daarna synchroon). */
async function preload(ctx: AppContext, years: Iterable<number>): Promise<Pre> {
  const providers = new Map<number, { name: string; words: string[] }[]>();
  for (const y of new Set(years)) if (Number.isFinite(y)) providers.set(y, await careProviders(ctx, y));
  return { anbi: await anbiIndex(ctx), providersOf: (y) => providers.get(y) ?? [] };
}

const yearsOf = (txs: { date: string }[]) => new Set(txs.map((t) => Number(t.date.slice(0, 4))));
const recentYears = (now: Date) => [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()];

function signalsFor(pre: Pre, knownTags: Map<string, IbTag> | undefined, t: TxLike): Signals {
  const out = t.type === 'withdrawal';
  const hint = ibHint({ type: t.type, description: t.description, source_name: out ? '' : (t.counterparty ?? ''), destination_name: out ? (t.counterparty ?? '') : '', notes: null });
  const insurer = isInsurer(t.counterparty);
  const key = t.counterparty ? nameKey(t.counterparty) : null;
  const known = (key ? knownTags?.get(key) : undefined) ?? null;
  if (!out) return { hint, known, anbi: null, provider: null, party: null, insurer };
  const year = Number(t.date.slice(0, 4));
  const anbi = findAnbiIn(pre.anbi, t.counterparty, year);
  const provider = insurer ? null : (pre.providersOf(year).find((x) => providerMatch(x.words, t.counterparty))?.name ?? null);
  const text = `${t.counterparty ?? ''} ${t.description}`;
  const party: IbTag | null = LENDERS.test(t.counterparty ?? '') ? 'ib-hypotheekrente' : PENSION_ONLY.test(t.counterparty ?? '') || (PENSION_MIXED.test(t.counterparty ?? '') && PREMIUM.test(text)) ? 'ib-lijfrente' : null;
  return { hint, known, anbi, provider, party, insurer };
}

/** The fixed rules in their order (fallback when the language model does not judge). */
function fixedFrom(s: Signals): ReturnType<IbRecognizer> {
  if (s.hint && !(s.hint === 'ib-zorgkosten' && s.insurer)) return { tag: s.hint, reason: 'trefwoord' };
  if (s.known && !(s.known === 'ib-zorgkosten' && s.insurer)) return { tag: s.known, reason: 'tegenpartij' };
  if (s.anbi?.active) return { tag: 'ib-gift', reason: 'anbi', detail: s.anbi.name };
  if (s.provider) return { tag: 'ib-zorgkosten', reason: 'zorgverlener', detail: s.provider };
  if (s.party) return { tag: s.party, reason: 'partij' };
  return null;
}

/** What the fixed rules know, as facts for the language model. */
function factsFrom(s: Signals, anbiOn: boolean, withdrawal: boolean): string[] {
  const f: string[] = [];
  if (s.anbi) f.push(s.anbi.active ? `Staat in het ANBI-register als "${s.anbi.name}"` : `"${s.anbi.name}" had dat jaar geen ANBI-status`);
  else if (anbiOn && withdrawal) f.push('Niet gevonden in het ANBI-register');
  if (s.provider) f.push(`Zorgverlener uit het declaratieoverzicht van de zorgverzekeraar (${s.provider})`);
  if (s.insurer) f.push('Tegenpartij is een zorgverzekeraar');
  if (s.known) f.push(`Deze tegenpartij heeft elders in het boek de tag ${s.known}`);
  if (s.party) f.push(`Bekende aanbieder voor ${s.party}`);
  if (s.hint) f.push(`Een trefwoordregel denkt aan ${s.hint}`);
  return f;
}

/** Fixed rules only (synchronous after loading): the webhook and the first pass. */
export async function ibRecognizer(ctx: AppContext, opts: { knownTags?: Map<string, IbTag>; years?: Iterable<number> } = {}): Promise<IbRecognizer> {
  const pre = await preload(ctx, opts.years ?? recentYears(ctx.now()));
  return (t) => fixedFrom(signalsFor(pre, opts.knownTags, t));
}

const kindOf = (t: TxLike): 'uitgave' | 'inkomst' => (t.type === 'deposit' ? 'inkomst' : 'uitgave');

/** The question to the language model for one transaction (amount in euros). */
export async function ibAsk(ctx: AppContext, t: TxLike & { euros: number }, opts: { knownTags?: Map<string, IbTag>; extraFacts?: string[] } = {}, pre?: Pre): Promise<IbAsk> {
  const p = pre ?? (await preload(ctx, [Number(t.date.slice(0, 4))]));
  const s = signalsFor(p, opts.knownTags, t);
  return { counterparty: t.counterparty, description: t.description, euros: t.euros, kind: kindOf(t), facts: [...(opts.extraFacts ?? []), ...factsFrom(s, p.anbi.entries.size > 0, t.type === 'withdrawal')] };
}

/**
 * The language model leads (Marc, 21-10): asks once for all these transactions (cached per
 * counterparty and description), then decides per transaction: the model's verdict when there is
 * one (never zorgkosten at a health insurer), else the fixed rules. Transfers are not asked.
 */
export async function llmRecognizer<T extends TxLike & { euros: number }>(ctx: AppContext, txs: T[], opts: { knownTags?: Map<string, IbTag>; extraFacts?: (t: T) => string[] } = {}) {
  const pre = await preload(ctx, yearsOf(txs));
  const asks: IbAsk[] = [];
  for (const t of txs) if (t.type !== 'transfer') asks.push(await ibAsk(ctx, t, { knownTags: opts.knownTags, extraFacts: opts.extraFacts?.(t) }, pre));
  const result = await askIb(ctx, asks);
  const recognize: IbRecognizer = (t) => {
    const s = signalsFor(pre, opts.knownTags, t);
    const fixed = fixedFrom(s);
    if (t.type === 'transfer') return fixed;
    const k = verdictKey({ counterparty: t.counterparty, description: t.description, kind: kindOf(t) });
    const v = k ? result.verdicts.get(k) : undefined;
    if (!v) return fixed;
    if (!v.tag || (v.tag === 'ib-zorgkosten' && s.insurer)) return null;
    return { tag: v.tag, reason: 'taalmodel', detail: v.reden };
  };
  /** The model's verdict alone: undefined = not judged, null = no IB item. */
  const verdict = (t: TxLike): { tag: IbTag; note: string } | null | undefined => {
    if (t.type === 'transfer') return undefined;
    const k = verdictKey({ counterparty: t.counterparty, description: t.description, kind: kindOf(t) });
    const v = k ? result.verdicts.get(k) : undefined;
    if (!v) return undefined;
    if (!v.tag || (v.tag === 'ib-zorgkosten' && isInsurer(t.counterparty))) return null;
    return { tag: v.tag, note: v.reden };
  };
  /** Why the model said "no" for a transaction the fixed rules would have taken (for the screen). */
  const rejected = (t: TxLike): string | null => {
    const k = verdictKey({ counterparty: t.counterparty, description: t.description, kind: kindOf(t) });
    const v = k ? result.verdicts.get(k) : undefined;
    return v && !v.tag && fixedFrom(signalsFor(pre, opts.knownTags, t)) ? v.reden : null;
  };
  return { recognize, verdict, rejected, stats: { asked: result.asked, notJudged: result.notJudged, error: result.error, judged: result.verdicts.size } };
}

/** The recognizer for Firefly splits (review queue), cached for a minute. */
const splitCache = new WeakMap<AppContext, { at: number; fn: (s: FfSplit) => string | null }>();
export async function splitRecognizer(ctx: AppContext): Promise<(s: FfSplit) => string | null> {
  const c = splitCache.get(ctx);
  if (c && Date.now() - c.at < 60_000) return c.fn;
  const r = await ibRecognizer(ctx);
  const fn = (s: FfSplit) => {
    if (s.type !== 'withdrawal' && s.type !== 'deposit') return null;
    return r({ type: s.type, counterparty: counterparty(s), description: s.description, date: s.date.slice(0, 10) })?.tag ?? null;
  };
  splitCache.set(ctx, { at: Date.now(), fn });
  return fn;
}
