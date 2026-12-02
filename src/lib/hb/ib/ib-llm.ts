import { createHash } from 'node:crypto';
import { isIbTag, type IbTag } from '../constants';
import type { AppContext } from '../context';
import { looksLikePerson, maskText, nameKey, roundAmount } from '../suggest/keys';
import { LlmError, readApiKey } from '../suggest/llm';
import { llmStatus } from '../suggest/service';

/**
 * The language model decides whether a transaction is an IB item (Marc, 21-10: "laat het taalmodel
 * leidend zijn; woorden zijn te ambigu", e.g. a gift card is not a gift). The fixed rules (keywords,
 * ANBI register, care providers from the declaratieoverzicht, known parties, earlier tags) go along
 * as facts, and are the fallback when the model is off, has no key, hit the daily limit or failed.
 * A verdict is only a proposal: an item counts after Marc confirms it.
 *
 * Shared per item, as for categories: the counterparty name, the masked description, a rounded
 * amount, uitgave/inkomst and the facts. Never IBANs, balances, account names or documents.
 * Verdicts are kept per counterparty + description pattern (ib_verdict), so a year is asked once.
 */

export interface IbAsk {
  counterparty: string | null;
  description: string;
  euros: number;
  kind: 'uitgave' | 'inkomst';
  /** What the fixed rules know, in Dutch ("Staat in het ANBI-register als …"). */
  facts: string[];
}

export interface IbVerdict {
  tag: IbTag | null;
  reden: string;
}

/** What goes to the API for one item. */
export interface IbItem {
  id: number;
  tegenpartij: string;
  omschrijving: string;
  bedrag: number;
  soort: 'uitgave' | 'inkomst';
  feiten: string[];
}

const pattern = (d: string) =>
  maskText(d)
    .toLowerCase()
    .replace(/\d/g, '#')
    .replace(/[^a-z#\[\] ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

/** One verdict per counterparty + description pattern + direction. */
export function verdictKey(a: Pick<IbAsk, 'counterparty' | 'description' | 'kind'>): string | null {
  const cp = nameKey(a.counterparty) ?? '';
  const d = pattern(a.description);
  if (!cp && !d) return null;
  return createHash('sha256').update(`${cp}|${d}|${a.kind}`).digest('hex').slice(0, 32);
}

export async function cachedVerdicts(ctx: AppContext, keys: string[]): Promise<Map<string, IbVerdict>> {
  const out = new Map<string, IbVerdict>();
  const q = ctx.db.prepare('SELECT tag, reden FROM ib_verdict WHERE key = ?');
  for (const k of new Set(keys)) {
    const r = await q.get(k) as { tag: string | null; reden: string } | undefined;
    if (r) out.set(k, { tag: r.tag && isIbTag(r.tag) ? r.tag : null, reden: r.reden });
  }
  return out;
}

export async function ibLlmUsable(ctx: AppContext): Promise<boolean> {
  const s = await llmStatus(ctx);
  return s.enabled && s.keyPresent && s.usedToday < s.limit;
}

const SYSTEM = `Je beoordeelt banktransacties van een Nederlands privéhuishouden voor de aangifte inkomstenbelasting.
Bepaal per transactie of het een van deze posten is, anders null:
- ib-gift: gift aan een goed doel, kerk, vereniging met ANBI-status of steunstichting. NIET: cadeaukaart, giftcard, cadeaubon, een cadeau kopen, geld aan familie of vrienden, crowdfunding voor een persoon, loterij, contributie of lidmaatschap met tegenprestatie.
- ib-zorgkosten: zelf betaalde specifieke zorgkosten (behandeling door een arts, tandarts, fysiotherapeut, psycholoog, ziekenhuis; geneesmiddelen op voorschrift; hulpmiddelen). NIET: premie of eigen risico van de zorgverzekering, drogist, sportschool, brillen en lenzen, betaling aan een zorgverzekeraar.
- ib-hypotheekrente: rente of maandtermijn van de hypotheek op de eigen woning.
- ib-lijfrente: premie of inleg voor een lijfrente, banksparen voor pensioen of pensioenaanvulling.
- ib-alimentatie: betaalde partneralimentatie.
- ib-box3-rente: ontvangen rente op een spaarrekening.
- ib-dividend: ontvangen dividend.
- ib-dividendbelasting: ingehouden dividendbelasting.
- ib-loon: netto salaris van een werkgever.
De feiten komen uit vaste regels en registers; weeg ze mee, maar kijk vooral naar wat de betaling werkelijk is. Een trefwoord alleen is geen bewijs.
Twijfel je, kies dan null en zeg in de reden waarom.
Antwoord uitsluitend met JSON: {"posten": [{"id": number, "tag": string|null, "reden": string (max. 20 woorden, Nederlands)}]}.`;

export type IbLlmFn = (items: IbItem[], opts: { apiKey: string; model: string }) => Promise<{ id: number; tag: string | null; reden: string }[]>;

async function callApi(items: IbItem[], opts: { apiKey: string; model: string }) {
  const user = items
    .map((i) => [`#${i.id}`, `Tegenpartij: ${i.tegenpartij || '(geen)'}`, `Omschrijving: ${i.omschrijving || '(geen)'}`, `Bedrag: ongeveer € ${i.bedrag} (${i.soort})`, ...(i.feiten.length ? [`Feiten: ${i.feiten.join('; ')}`] : [])].join('\n'))
    .join('\n\n');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: opts.model, max_tokens: 120 + items.length * 70, system: SYSTEM, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new LlmError(`Claude API ${res.status}: ${text.slice(0, 200)}`);
  const body = JSON.parse(text) as { content?: { type: string; text?: string }[] };
  const out = (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
  return parseIbAnswer(out);
}

export function parseIbAnswer(raw: string): { id: number; tag: string | null; reden: string }[] {
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  let parsed: { posten?: unknown };
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new LlmError('Antwoord van het taalmodel is geen JSON.');
  }
  if (!Array.isArray(parsed.posten)) throw new LlmError('Antwoord van het taalmodel mist "posten".');
  return (parsed.posten as { id?: unknown; tag?: unknown; reden?: unknown }[])
    .filter((p) => typeof p.id === 'number')
    .map((p) => ({ id: p.id as number, tag: typeof p.tag === 'string' ? p.tag : null, reden: typeof p.reden === 'string' ? p.reden.slice(0, 200) : '' }));
}

let impl: IbLlmFn = callApi;
/** Tests replace the API call. */
export function setIbLlmImplementation(fn: IbLlmFn | null): void {
  impl = fn ?? callApi;
}

const BATCH = 30;
/** Items the model left out of its answer: not asked again for an hour. */
const unanswered = new Map<string, number>();

export interface AskResult {
  verdicts: Map<string, IbVerdict>;
  /** Asked now (not from the cache). */
  asked: number;
  /** Not judged by the model (off, no key, limit, person, error): the fixed rules decide. */
  notJudged: number;
  error: string | null;
}

/**
 * Verdicts for these items: from the cache, otherwise asked in batches. Persons are skipped when
 * "niet bij personen" is on (Instellingen). Stops at the daily limit; what is left stays unjudged.
 */
export async function askIb(ctx: AppContext, asks: IbAsk[]): Promise<AskResult> {
  const byKey = new Map<string, IbAsk>();
  for (const a of asks) {
    const k = verdictKey(a);
    if (k && !byKey.has(k)) byKey.set(k, a);
  }
  const verdicts = await cachedVerdicts(ctx, [...byKey.keys()]);
  const status = await llmStatus(ctx);
  const apiKey = readApiKey(ctx.config.ANTHROPIC_API_KEY_FILE);
  const now = Date.now();
  for (const [k, t] of unanswered) if (now - t > 3_600_000) unanswered.delete(k);
  const todo = [...byKey].filter(([k, a]) => !verdicts.has(k) && !unanswered.has(k) && !(status.skipPersons && looksLikePerson(a.counterparty, a.description)));
  let asked = 0;
  let error: string | null = null;
  if (status.enabled && apiKey && !ctx.demo) {
    let used = status.usedToday;
    for (let i = 0; i < todo.length && used < status.limit; i += BATCH) {
      const batch = todo.slice(i, i + BATCH);
      const items: IbItem[] = batch.map(([, a], n) => ({
        id: n + 1,
        tegenpartij: maskText(a.counterparty).slice(0, 80),
        omschrijving: maskText(a.description),
        bedrag: roundAmount(a.euros),
        soort: a.kind,
        feiten: a.facts.slice(0, 4),
      }));
      used++;
      try {
        const answer = await impl(items, { apiKey, model: status.model });
        await ctx.db.prepare(`INSERT INTO llm_call (cp_key, model, purpose, result) VALUES (?, ?, 'ib', ?)`).run(`ib:${batch.length}`, status.model, answer.length ? 'ok' : 'geen');
        const ins = await ctx.db.prepare(`INSERT INTO ib_verdict (key, tag, reden, model) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET tag = excluded.tag, reden = excluded.reden, model = excluded.model, at = datetime('now')`);
        for (const p of answer) {
          const entry = batch[p.id - 1];
          if (!entry) continue;
          const tag = p.tag && isIbTag(p.tag) ? p.tag : null;
          await ins.run(entry[0], tag, p.reden, status.model);
          verdicts.set(entry[0], { tag, reden: p.reden });
          asked++;
        }
        for (const [k] of batch) if (!verdicts.has(k)) unanswered.set(k, now);
      } catch (err) {
        error = String(err instanceof Error ? err.message : err).slice(0, 300);
        await ctx.db.prepare(`INSERT INTO llm_call (cp_key, model, purpose, result, error) VALUES (?, ?, 'ib', 'fout', ?)`).run(`ib:${batch.length}`, status.model, error);
        break;
      }
    }
  }
  const notJudged = [...byKey.keys()].filter((k) => !verdicts.has(k)).length;
  return { verdicts, asked, notJudged, error };
}

