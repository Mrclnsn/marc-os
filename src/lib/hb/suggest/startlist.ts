import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import type { AppContext } from '../context';
import { tx } from '../db/index';
import { toCents } from '../money';
import { ibanKey, nameKey } from './keys';

/**
 * Starter list from the old history (architecture, data flow 2): a one-off list of
 * counterparty → category built from the Firefly database dump in restic snapshot 44d8fe74.
 * Only names, IBANs, counts and totals are kept; the old transactions do not return to Firefly.
 *
 * The dump is read as text (mysqldump format: CREATE TABLE … and INSERT INTO … VALUES (…),(…);).
 * Column order comes from the CREATE TABLE statements, so the parser does not depend on the schema version.
 */

export const NEEDED = new Set([
  'account_types',
  'accounts',
  'transaction_types',
  'transaction_journals',
  'transactions',
  'categories',
  'category_transaction_journal',
]);

type Value = string | number | null;
export type Tables = Record<string, Record<string, Value>[]>;

/** Splits one mysqldump VALUES list into rows of values. Handles quotes, escapes, NULL, numbers, 0x… and _binary. */
export function parseValues(s: string): Value[][] {
  const rows: Value[][] = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && s[i] !== '(') i++;
    if (i >= n) break;
    i++;
    const row: Value[] = [];
    for (;;) {
      while (s[i] === ' ') i++;
      if (s.startsWith('_binary ', i)) i += 8;
      if (s[i] === "'") {
        i++;
        let out = '';
        for (;;) {
          const c = s[i]!;
          if (c === '\\') {
            const e = s[i + 1]!;
            out += e === 'n' ? '\n' : e === 'r' ? '\r' : e === 't' ? '\t' : e === '0' ? '\0' : e === 'Z' ? '\x1a' : e;
            i += 2;
          } else if (c === "'" && s[i + 1] === "'") {
            out += "'";
            i += 2;
          } else if (c === "'") {
            i++;
            break;
          } else {
            out += c;
            i++;
          }
          if (i >= n) throw new Error('unterminated string in dump');
        }
        row.push(out);
      } else {
        let j = i;
        while (j < n && s[j] !== ',' && s[j] !== ')') j++;
        const raw = s.slice(i, j).trim();
        if (raw === 'NULL') row.push(null);
        else if (/^0x[0-9a-f]*$/i.test(raw)) row.push(Buffer.from(raw.slice(2), 'hex').toString('utf8'));
        else if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(raw)) row.push(raw.includes('.') ? raw : Number(raw));
        else row.push(raw);
        i = j;
      }
      while (s[i] === ' ') i++;
      if (s[i] === ',') {
        i++;
        continue;
      }
      if (s[i] === ')') {
        i++;
        break;
      }
      throw new Error(`unexpected character in dump at ${i}`);
    }
    rows.push(row);
  }
  return rows;
}

/** Reads the needed tables from a (gzipped) mysqldump file. */
export async function readDump(file: string, needed: ReadonlySet<string> = NEEDED): Promise<Tables> {
  const input = file.endsWith('.gz') ? createReadStream(file).pipe(createGunzip()) : createReadStream(file);
  const rl = createInterface({ input, crlfDelay: Infinity });
  const columns: Record<string, string[]> = {};
  const tables: Tables = {};
  let creating: string | null = null;
  for await (const line of rl) {
    if (creating) {
      const col = /^\s+`([^`]+)`\s/.exec(line);
      if (col) columns[creating]!.push(col[1]!);
      if (line.startsWith(')')) creating = null;
      continue;
    }
    const create = /^CREATE TABLE `([^`]+)`/.exec(line);
    if (create) {
      creating = create[1]!;
      columns[creating] = [];
      continue;
    }
    const ins = /^INSERT INTO `([^`]+)`(?: \(([^)]*)\))? VALUES /.exec(line);
    if (!ins) continue;
    const table = ins[1]!;
    if (!needed.has(table)) continue;
    const cols = ins[2] ? ins[2].split(',').map((c) => c.trim().replace(/`/g, '')) : columns[table];
    if (!cols?.length) throw new Error(`no columns known for ${table}`);
    const rows = parseValues(line.slice(ins[0].length));
    const list = (tables[table] ??= []);
    for (const r of rows) list.push(Object.fromEntries(cols.map((c, k) => [c, r[k] ?? null])));
  }
  return tables;
}

export interface StarterCandidate {
  cpKey: string;
  name: string;
  iban: string | null;
  kind: 'uitgave' | 'inkomst';
  count: number;
  totalCents: number;
  lastDate: string | null;
  /** Most used category in the old data, if the old transactions had one. */
  category: string | null;
}

/** Turns the old Firefly tables into one line per counterparty (withdrawals and deposits only). */
export function buildStarterList(t: Tables): StarterCandidate[] {
  const live = (r: Record<string, Value>) => r.deleted_at === null || r.deleted_at === undefined;
  const accountType = new Map((t.account_types ?? []).map((r) => [Number(r.id), String(r.type)]));
  const accounts = new Map((t.accounts ?? []).map((r) => [Number(r.id), { type: accountType.get(Number(r.account_type_id)) ?? '', name: String(r.name ?? ''), iban: (r.iban as string | null) ?? null }]));
  const txType = new Map((t.transaction_types ?? []).map((r) => [Number(r.id), String(r.type)]));
  const categories = new Map((t.categories ?? []).filter(live).map((r) => [Number(r.id), String(r.name)]));
  const journalCategory = new Map<number, string>();
  for (const r of t.category_transaction_journal ?? []) {
    const c = categories.get(Number(r.category_id));
    if (c) journalCategory.set(Number(r.transaction_journal_id), c);
  }
  const journals = new Map(
    (t.transaction_journals ?? [])
      .filter(live)
      .map((r) => [Number(r.id), { type: txType.get(Number(r.transaction_type_id)) ?? '', date: String(r.date ?? '').slice(0, 10) }]),
  );

  const agg = new Map<string, StarterCandidate & { names: Map<string, number>; ibans: Map<string, number>; cats: Map<string, number> }>();
  for (const r of t.transactions ?? []) {
    if (!live(r)) continue;
    const j = journals.get(Number(r.transaction_journal_id));
    if (!j || (j.type !== 'Withdrawal' && j.type !== 'Deposit')) continue;
    const acc = accounts.get(Number(r.account_id));
    if (!acc) continue;
    // The counterparty side: the expense account of a withdrawal, the revenue account of a deposit.
    const wanted = j.type === 'Withdrawal' ? 'Expense account' : 'Revenue account';
    if (acc.type !== wanted) continue;
    const key = nameKey(acc.name);
    if (!key) continue;
    const kind = j.type === 'Withdrawal' ? 'uitgave' : 'inkomst';
    const k = `${kind}|${key}`;
    const e =
      agg.get(k) ??
      { cpKey: key, name: acc.name, iban: null, kind, count: 0, totalCents: 0, lastDate: null, category: null, names: new Map(), ibans: new Map(), cats: new Map() };
    e.count++;
    e.totalCents += Math.abs(toCents(String(r.amount)));
    if (!e.lastDate || j.date > e.lastDate) e.lastDate = j.date;
    e.names.set(acc.name, (e.names.get(acc.name) ?? 0) + 1);
    const ib = ibanKey(acc.iban);
    if (ib) e.ibans.set(ib, (e.ibans.get(ib) ?? 0) + 1);
    const cat = journalCategory.get(Number(r.transaction_journal_id));
    if (cat) e.cats.set(cat, (e.cats.get(cat) ?? 0) + 1);
    agg.set(k, e);
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  // One line per counterparty key: if it appears as both expense and income, keep the larger.
  const byKey = new Map<string, StarterCandidate>();
  for (const e of agg.values()) {
    const c: StarterCandidate = { cpKey: e.cpKey, name: top(e.names) ?? e.name, iban: top(e.ibans), kind: e.kind, count: e.count, totalCents: e.totalCents, lastDate: e.lastDate, category: top(e.cats) };
    const prev = byKey.get(c.cpKey);
    if (!prev || c.count > prev.count) byKey.set(c.cpKey, c);
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Stores the starter list. Categories Marc already chose are kept. */
export async function importStarterList(ctx: AppContext, list: StarterCandidate[]) {
  const existing = new Set((await ctx.db.prepare('SELECT cp_key FROM starter_entry').all() as { cp_key: string }[]).map((r) => r.cp_key));
  await tx(ctx.db, async () => {
    for (const c of list) {
      await ctx.db
        .prepare(
          `INSERT INTO starter_entry (cp_key, name, iban, kind, count, total_cents, last_date, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(cp_key) DO UPDATE SET name=excluded.name, iban=excluded.iban, kind=excluded.kind, count=excluded.count,
             total_cents=excluded.total_cents, last_date=excluded.last_date,
             category=COALESCE(starter_entry.category, excluded.category), updated_at=datetime('now')`,
        )
        .run(c.cpKey, c.name, c.iban, c.kind, c.count, c.totalCents, c.lastDate, c.category);
    }
  });
  const added = list.filter((c) => !existing.has(c.cpKey)).length;
  const withCategory = (await ctx.db.prepare('SELECT COUNT(*) AS n FROM starter_entry WHERE category IS NOT NULL').get() as { n: number }).n;
  return { lines: list.length, added, updated: list.length - added, withCategory };
}
