/* eslint-disable @typescript-eslint/no-explicit-any */
import { PGlite } from "@electric-sql/pglite";
import { type DB, type Driver, makeDb, migrate } from "./index";

/** In-process Postgres (PGlite) voor de tests van de geldmodule. */
export async function openTestDb(): Promise<DB & { close(): Promise<void> }> {
  const pg = new PGlite({ parsers: { 20: Number, 1700: Number } as any });
  await pg.exec("SET search_path TO hb, public");
  const wrap = (q: { query: PGlite["query"]; exec: PGlite["exec"] }): Driver => ({
    async query(sql, params) {
      const r = await q.query(sql, params as any[]);
      return { rows: r.rows as any[], count: r.affectedRows ?? r.rows.length };
    },
    async exec(sql) {
      await q.exec(sql);
    },
    begin: (fn) => pg.transaction((t) => fn(wrap(t as any))) as any,
  });
  const db = makeDb(wrap(pg));
  await migrate(db);
  return Object.assign(db, { close: () => pg.close() });
}
