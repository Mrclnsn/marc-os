import { readFileSync } from 'node:fs';
import { CATEGORIES } from '../constants';
import { maskText, roundAmount } from './keys';

/**
 * Category suggestion from the Claude API for an unknown counterparty.
 * Data minimisation (architecture, "Taalmodel"): only the counterparty name, the masked description,
 * a rounded amount, the kind (uitgave/inkomst) and the category list leave the app.
 * Never IBANs, own account names, balances or Marc's personal data.
 */

export interface LlmQuestion {
  counterparty: string;
  description: string;
  euros: number;
  kind: 'uitgave' | 'inkomst';
}

export interface LlmAnswer {
  category: string | null;
  ibTag: string | null;
  reason: string;
}

export class LlmError extends Error {}

/** The exact payload that is sent, so the screen can show what was shared. */
export function minimise(q: LlmQuestion): LlmQuestion {
  return {
    counterparty: maskText(q.counterparty).slice(0, 80),
    description: maskText(q.description),
    euros: roundAmount(q.euros),
    kind: q.kind,
  };
}

export function readApiKey(file: string): string | null {
  // Marc OS: de sleutel staat in .env (ANTHROPIC_API_KEY), net als voor Hermes
  const env = process.env.ANTHROPIC_API_KEY?.trim();
  if (env && env.length > 20) return env;
  try {
    const k = readFileSync(file, 'utf8').trim();
    return k.length > 20 ? k : null;
  } catch {
    return null;
  }
}

/**
 * Categories only. IB items are judged separately, in batches with the facts of the fixed rules
 * (ib/ib-llm.ts); an ib_tag in this answer is ignored.
 */
const SYSTEM = `Je deelt banktransacties van een Nederlands privéhuishouden in een categorie in.
Kies precies één categorie uit de lijst, of null als je het echt niet kunt zeggen.
Antwoord uitsluitend met JSON: {"categorie": string|null, "reden": string (max. 25 woorden, Nederlands)}.`;

export async function askCategory(
  q: LlmQuestion,
  opts: { apiKey: string; model: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<LlmAnswer> {
  const m = minimise(q);
  const user = [
    `Categorieën: ${CATEGORIES.join(', ')}`,
    `Tegenpartij: ${m.counterparty}`,
    `Omschrijving: ${m.description || '(geen)'}`,
    `Bedrag: ongeveer € ${m.euros}`,
    `Soort: ${m.kind}`,
  ].join('\n');
  const res = await (opts.fetchImpl ?? fetch)('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: opts.model, max_tokens: 200, system: SYSTEM, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new LlmError(`Claude API ${res.status}: ${text.slice(0, 200)}`);
  const body = JSON.parse(text) as { content?: { type: string; text?: string }[] };
  const out = (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
  return parseAnswer(out);
}

export function parseAnswer(raw: string): LlmAnswer {
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  let parsed: { categorie?: unknown; reden?: unknown };
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new LlmError('Antwoord van het taalmodel is geen JSON.');
  }
  const cat = typeof parsed.categorie === 'string' && (CATEGORIES as readonly string[]).includes(parsed.categorie) ? parsed.categorie : null;
  const reason = typeof parsed.reden === 'string' ? parsed.reden.slice(0, 300) : '';
  // Never an IB tag from the language model.
  return { category: cat, ibTag: null, reason };
}
