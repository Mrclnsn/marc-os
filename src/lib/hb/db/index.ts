/* eslint-disable @typescript-eslint/no-explicit-any */
import { AsyncLocalStorage } from "node:async_hooks";
import postgres from "postgres";
import { migrations } from "./migrations";

/*
 * Databaselaag van de geldmodule. De logica komt uit het Huishoudboekje, dat SQLite gebruikte
 * (node:sqlite, synchroon). Deze laag biedt dezelfde vorm (prepare, dan get/all/run), maar async en op
 * Postgres in schema "hb". Vraagtekens worden $1, $2 enzovoort; de paar SQLite-functies die de code
 * gebruikt worden vertaald (toPg). Binnen tx() gaan alle queries via dezelfde transactie.
 */

export type Row = Record<string, any>;
export type RunResult = { changes: number; lastInsertRowid: number };

/** Wat een driver moet kunnen: één query met parameters, en een transactie. */
export interface Driver {
  query(sql: string, params: unknown[]): Promise<{ rows: Row[]; count: number }>;
  begin<T>(fn: (d: Driver) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
}

export interface Stmt {
  get(...params: unknown[]): Promise<any>;
  all(...params: unknown[]): Promise<any[]>;
  run(...params: unknown[]): Promise<RunResult>;
}

export interface DB {
  prepare(sql: string): Stmt;
  exec(sql: string): Promise<void>;
  /** Draait fn in één transactie; geneste aanroepen doen mee met de buitenste. */
  tx<T>(fn: () => Promise<T>): Promise<T>;
  driver: Driver;
}

/* ---------------- SQLite naar Postgres ---------------- */

const NOW_UTC = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";

export function toPg(sql: string): string {
  let s = sql
    .replace(/datetime\('now'\)/g, NOW_UTC)
    .replace(/datetime\('now',\s*'([-+]\d+) (days?|hours?|minutes?)'\)/g, (_m, n, unit) =>
      `to_char(now() AT TIME ZONE 'UTC' + interval '${n} ${unit}', 'YYYY-MM-DD HH24:MI:SS')`,
    )
    .replace(/date\((\w+),\s*'localtime'\)/g, (_m, col) =>
      col === "'now'" ? _m : "to_char((" + col + "::timestamp AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Amsterdam', 'YYYY-MM-DD')",
    )
    .replace(/date\('now',\s*'localtime'\)/g, "to_char(now() AT TIME ZONE 'Europe/Amsterdam', 'YYYY-MM-DD')")
    .replace(/date\('now'\)/g, "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
    .replace(/\bLIKE\b/g, "ILIKE");
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(s)) {
    s = s.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, "INSERT INTO").replace(/;?\s*$/, " ON CONFLICT DO NOTHING");
  }
  // ? wordt $n, buiten tekst tussen enkele aanhalingstekens
  let out = "";
  let n = 0;
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") inStr = !inStr;
    if (c === "?" && !inStr) out += "$" + String(++n);
    else out += c;
  }
  return out;
}

const norm = (p: unknown) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p);

/* ---------------- DB op een driver ---------------- */

export function makeDb(root: Driver): DB {
  const als = new AsyncLocalStorage<Driver>();
  const cur = () => als.getStore() ?? root;
  const db: DB = {
    driver: root,
    prepare(sql: string): Stmt {
      const q = toPg(sql);
      const isInsert = /^\s*INSERT\b/i.test(q) && !/\bRETURNING\b/i.test(q);
      return {
        async get(...params) {
          const r = await cur().query(q, params.map(norm));
          return r.rows[0];
        },
        async all(...params) {
          const r = await cur().query(q, params.map(norm));
          return r.rows;
        },
        async run(...params) {
          const r = await cur().query(isInsert ? q + " RETURNING *" : q, params.map(norm));
          const id = r.rows[0]?.id;
          return { changes: r.count, lastInsertRowid: typeof id === "number" ? id : Number(id ?? 0) };
        },
      };
    },
    async exec(sql) {
      await cur().exec(toPg(sql));
    },
    async tx(fn) {
      if (als.getStore()) return fn();
      return root.begin((d) => als.run(d, fn));
    },
  };
  return db;
}

/** Zelfde vorm als in het Huishoudboekje: tx(db, fn). */
export function tx<T>(db: DB, fn: () => Promise<T>): Promise<T> {
  return db.tx(fn);
}

/* ---------------- postgres.js ---------------- */

const NUM = { to: 20, from: [20, 1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) };

export function postgresDriver(url: string, opts: { max?: number; local?: boolean } = {}): Driver & { end(): Promise<void> } {
  const sql = postgres(url, {
    max: opts.local ? 1 : (opts.max ?? 5),
    types: { num: NUM } as any,
    connection: { search_path: "hb,public" } as any,
    ...(opts.local ? { fetch_types: false, prepare: false, onnotice: () => {} } : {}),
  });
  let ready: Promise<unknown> | null = null;
  // PGlite-server negeert startparameters: zet het zoekpad zelf (lokaal is er één verbinding)
  const init = () => (ready ??= opts.local ? sql.unsafe("SET search_path TO hb, public") : Promise.resolve());
  const wrap = (s: postgres.Sql | postgres.TransactionSql, inTx: boolean): Driver => ({
    async query(q, params) {
      if (!inTx) await init();
      const r = await s.unsafe(q, params as any[]);
      return { rows: r as unknown as Row[], count: r.count ?? r.length };
    },
    async exec(q) {
      if (!inTx) await init();
      await s.unsafe(q);
    },
    begin: async (fn) => {
      await init();
      return (await sql.begin((t) => fn(wrap(t, true)))) as any;
    },
  });
  return Object.assign(wrap(sql, false), { end: () => sql.end() });
}

/* ---------------- Migraties ---------------- */

export async function migrate(db: DB): Promise<number> {
  await db.driver.exec("CREATE SCHEMA IF NOT EXISTS hb");
  await db.driver.exec("CREATE TABLE IF NOT EXISTS hb.schema_version (version INTEGER NOT NULL)");
  const row = (await db.driver.query("SELECT MAX(version) AS v FROM hb.schema_version", [])).rows[0];
  let current = Number(row?.v ?? 0);
  for (const m of migrations) {
    if (m.version <= current) continue;
    await db.driver.begin(async (d) => {
      await d.exec(m.sql);
      await d.query("INSERT INTO hb.schema_version (version) VALUES ($1)", [m.version]);
    });
    current = m.version;
  }
  return current;
}

/* ---------------- Instellingen ---------------- */

export async function getSetting(db: DB, key: string): Promise<string | undefined> {
  const r = (await db.prepare("SELECT value FROM setting WHERE key = ?").get(key)) as { value: string } | undefined;
  return r?.value;
}

export async function setSetting(db: DB, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO setting (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, value);
}

export async function deleteSetting(db: DB, key: string): Promise<void> {
  await db.prepare("DELETE FROM setting WHERE key = ?").run(key);
}
