import { createHash, randomUUID } from 'node:crypto';
import { nameKey } from '../suggest/keys';
import type { IbTag } from '../constants';
import type { AppContext } from '../context';
import { coverageOf, covers } from '../import/coverage';
import { type BankStatement, FORMAT_LABEL, parseBankFile } from '../import/parse';
import { llmRecognizer } from './recognize-ib';
import { type AccountCoverage, getHistoryImport, type HistoryBuild, type HistoryCandidate, importHistory, listHistory } from './history';

/**
 * A bank file uploaded inside the tax return (Aangifte → Historie): for an account whose transactions
 * of the year are not (all) in the household ledger. Unlike "Transacties uploaden" on Bankkoppelingen,
 * nothing goes into Firefly and nothing lands in Beoordelen: only the possible IB items (to confirm
 * on Historie), the period the file covers and the balance on 1 January, like the old dump.
 * Days the ledger already covers for that account are skipped (those count from Firefly).
 */

export class HistoryFileError extends Error {}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface OwnAccount {
  id: string;
  name: string;
  iban: string | null;
}

function ownFor(s: BankStatement, own: OwnAccount[]): OwnAccount | null {
  if (s.iban) return own.find((a) => a.iban === s.iban) ?? null;
  const nr = (s.rekeningnummer ?? '').replace(/\D/g, '');
  return nr.length >= 7 ? (own.find((a) => a.iban?.endsWith(nr.padStart(10, '0'))) ?? null) : null;
}

export async function importHistoryFromBankFile(ctx: AppContext, year: number, filename: string, body: Buffer, knownTags: Map<string, IbTag> = new Map()) {
  let parsed;
  try {
    parsed = parseBankFile(filename, body);
  } catch (err) {
    throw new HistoryFileError((err as Error).message);
  }
  let own: OwnAccount[] = [];
  try {
    own = (await ctx.ff.listAccounts('asset')).map((a) => ({ id: a.id, name: a.attributes.name, iban: a.attributes.iban ? a.attributes.iban.replace(/\s+/g, '').toUpperCase() : null }));
  } catch {
    // Without Firefly the file still counts; accounts are named after their IBAN.
  }
  const ownIbans = new Set(own.map((a) => a.iban).filter(Boolean));
  const yStart = `${year}-01-01`;
  const yEnd = `${year}-12-31`;
  const accounts: AccountCoverage[] = [];
  const candidates: HistoryCandidate[] = [];
  const unrecognized: { account: string; tx: (typeof parsed.statements)[number]['txs'][number]; type: HistoryCandidate['type'] }[] = [];
  const perAccount: { account: string; from: string | null; to: string | null; transacties: number; kandidaten: number; saldo1jan: number | null; inBoek: number }[] = [];
  const typeOf = (t: { counterpartyIban?: string | null; cents: number }): HistoryCandidate['type'] => (t.counterpartyIban && ownIbans.has(t.counterpartyIban) ? 'transfer' : t.cents < 0 ? 'withdrawal' : 'deposit');

  // The language model judges all usable transactions of the file at once (cached per counterparty).
  const all: { type: HistoryCandidate['type']; counterparty: string | null; description: string; date: string; euros: number }[] = [];
  for (const s of parsed.statements) {
    const acc = ownFor(s, own);
    const ledger = acc ? await coverageOf(ctx, acc.id) : [];
    for (const t of s.txs) if (t.date >= yStart && t.date <= yEnd && !covers(ledger, t.date)) all.push({ type: typeOf(t), counterparty: t.counterparty, description: t.description, date: t.date, euros: Math.abs(t.cents) / 100 });
  }
  const llm = await llmRecognizer(ctx, all, { knownTags });
  const recognize = llm.recognize;
  const afgewezen: { counterparty: string | null; description: string; reden: string }[] = [];

  for (const s of parsed.statements) {
    const acc = ownFor(s, own);
    const name = acc?.name ?? s.iban ?? s.rekeningnummer ?? 'Onbekende rekening';
    const ledger = acc ? await coverageOf(ctx, acc.id) : [];
    const inYear = s.txs.filter((t) => t.date >= yStart && t.date <= yEnd);
    // Days the household ledger already has for this account count from Firefly, not from the file.
    const usable = inYear.filter((t) => !covers(ledger, t.date));
    const dates = s.txs.map((t) => t.date).sort();
    const fileFrom = s.opening?.date ?? dates[0] ?? null;
    const fileTo = s.closing?.date && s.closing.date > (dates[dates.length - 1] ?? '') ? s.closing.date : (dates[dates.length - 1] ?? null);
    // Balance at the start of 1 January, when the file runs from that day (or before) and knows a balance.
    let saldo1jan: number | null = null;
    if (s.opening && s.opening.date <= yStart && fileTo && fileTo >= addDays(yStart, -1)) {
      saldo1jan = s.opening.cents + s.txs.filter((t) => t.date >= s.opening!.date && t.date < yStart).reduce((a, t) => a + t.cents, 0);
    }
    const from = fileFrom && fileFrom > yStart ? fileFrom : yStart;
    const to = fileTo && fileTo < yEnd ? fileTo : yEnd;
    if (fileFrom && fileTo && from <= to && fileFrom <= yEnd && fileTo >= yStart) {
      accounts.push({ name, iban: acc?.iban ?? s.iban, from, to, count: inYear.length, complete: fileFrom <= yStart, bron: 'bankbestand', ...(saldo1jan !== null ? { saldo1jan } : {}) });
    }

    // Possible IB items: keyword hints, or a counterparty that carries an IB tag in the ledger.
    const seen = new Map<string, number>();
    let n = 0;
    for (const t of usable) {
      const type = typeOf(t);
      const hit = recognize({ type, counterparty: t.counterparty, description: t.description, date: t.date });
      if (!hit) {
        const why = llm.rejected({ type, counterparty: t.counterparty, description: t.description, date: t.date });
        if (why && !afgewezen.some((a) => a.counterparty === t.counterparty && a.reden === why)) afgewezen.push({ counterparty: t.counterparty, description: t.description.slice(0, 60), reden: why });
        unrecognized.push({ account: name, tx: t, type });
        continue;
      }
      const base = `${s.iban ?? s.rekeningnummer}|${t.date}|${t.cents}|${t.description}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      candidates.push({
        extKey: `b${createHash('sha256').update(`${base}|${k}`).digest('hex').slice(0, 24)}`,
        date: t.date,
        type,
        description: t.description,
        counterparty: t.counterparty,
        account: name,
        amountCents: Math.abs(t.cents),
        category: null,
        suggestedTag: hit.tag,
        reason: hit.reason,
        note: hit.reason === 'taalmodel' ? (hit.detail ?? null) : null,
      });
      n++;
    }
    perAccount.push({ account: name, from: fileFrom, to: fileTo, transacties: inYear.length, kandidaten: n, saldo1jan, inBoek: inYear.length - usable.length });
  }
  if (!accounts.length && !candidates.length) throw new HistoryFileError(`Het bestand bevat geen transacties uit ${year}.`);

  // Merge with what is there (the old dump, or other bank files): same account replaces, others stay.
  const prev = await getHistoryImport(ctx, year);
  const keep = (prev?.accounts ?? []).filter((a) => !accounts.some((b) => (a.iban && b.iban ? a.iban === b.iban : a.name === b.name)));
  const merged = [...keep, ...accounts].sort((a, b) => a.name.localeCompare(b.name));
  const existing = (await listHistory(ctx, year)).map((r) => r as unknown as { ext_key: string });
  const froms = merged.map((a) => a.from).sort();
  const tos = merged.map((a) => a.to).sort();
  const build: HistoryBuild = { year, periodFrom: [prev?.period_from, froms[0]].filter(Boolean).sort()[0] ?? null, periodTo: [prev?.period_to, tos[tos.length - 1]].filter(Boolean).sort().at(-1) ?? null, accounts: merged, candidates };
  const source = prev && !prev.source.includes(filename) ? `${prev.source}, ${filename}` : filename;
  const r = await importHistory(ctx, build, source);
  // importHistory counts only this build's candidates; keep the total for the year.
  await ctx.db.prepare('UPDATE history_import SET candidates = ? WHERE year = ?').run(existing.length + r.added, year);
  return { format: FORMAT_LABEL[parsed.format], warnings: parsed.warnings, accounts: perAccount, added: r.added, taalmodel: { ...llm.stats, afgewezen: afgewezen.slice(0, 30) }, unrecognized: keepUnrecognized(year, filename, unrecognized) };
}

// --- not recognized: shown once per counterparty, so Marc can still pick a gift or care cost ---------

interface Group {
  key: string;
  label: string;
  account: string;
  items: { tx: { date: string; cents: number; counterparty: string | null; description: string }; type: HistoryCandidate['type'] }[];
}
interface Unrecognized {
  year: number;
  filename: string;
  groups: Map<string, Group>;
  created: number;
}
const TTL = 60 * 60 * 1000;
const unrec = new Map<string, Unrecognized>();

function keepUnrecognized(year: number, filename: string, list: { account: string; tx: { date: string; cents: number; counterparty: string | null; description: string }; type: HistoryCandidate['type'] }[]) {
  const now = Date.now();
  for (const [k, v] of unrec) if (now - v.created > TTL) unrec.delete(k);
  const groups = new Map<string, Group>();
  for (const u of list) {
    if (u.type === 'transfer') continue;
    const label = u.tx.counterparty?.trim() || u.tx.description.slice(0, 40) || '(onbekend)';
    const key = `${u.tx.cents < 0 ? 'af' : 'bij'}:${nameKey(label) ?? label.toLowerCase()}`;
    const g = groups.get(key) ?? { key, label, account: u.account, items: [] };
    g.items.push(u);
    groups.set(key, g);
  }
  const token = randomUUID();
  unrec.set(token, { year, filename, groups, created: now });
  // Only what is needed to choose: per counterparty the count, total and period. Not kept on disk.
  return {
    token,
    groups: [...groups.values()]
      .map((g) => {
        const dates = g.items.map((i) => i.tx.date).sort();
        return { key: g.key, label: g.label, account: g.account, richting: g.items[0]!.tx.cents < 0 ? 'af' : 'bij', count: g.items.length, cents: g.items.reduce((a, i) => a + Math.abs(i.tx.cents), 0), from: dates[0]!, to: dates[dates.length - 1]!, sample: g.items[0]!.tx.description.slice(0, 80) };
      })
      .sort((a, b) => b.cents - a.cents),
  };
}

/** Marc's choice from the not-recognized list: these counterparties' transactions become confirmed items. */
export async function addUnrecognized(ctx: AppContext, year: number, token: string, choices: { key: string; tag: IbTag }[]): Promise<{ added: number }> {
  const u = unrec.get(token);
  if (!u || u.year !== year || Date.now() - u.created > TTL) throw new HistoryFileError('Deze lijst is verlopen (na een uur). Upload het bankbestand opnieuw.');
  let added = 0;
  const ins = await ctx.db.prepare(
    `INSERT INTO history_item (year, ext_key, date, type, description, counterparty, account, amount_cents, category, suggested_tag, reason, status, tag, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'handmatig', 'bevestigd', ?, datetime('now'))
     ON CONFLICT(year, ext_key) DO UPDATE SET status = 'bevestigd', tag = excluded.tag, suggested_tag = excluded.suggested_tag, reason = 'handmatig', decided_at = datetime('now')`,
  );
  for (const c of choices) {
    const g = u.groups.get(c.key);
    if (!g) continue;
    const seen = new Map<string, number>();
    for (const i of g.items) {
      const base = `${g.account}|${i.tx.date}|${i.tx.cents}|${i.tx.description}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      const ext = `m${createHash('sha256').update(`${base}|${k}`).digest('hex').slice(0, 24)}`;
      await ins.run(year, ext, i.tx.date, i.type, i.tx.description, i.tx.counterparty, g.account, Math.abs(i.tx.cents), c.tag, c.tag);
      added++;
    }
    u.groups.delete(c.key);
  }
  return { added };
}
