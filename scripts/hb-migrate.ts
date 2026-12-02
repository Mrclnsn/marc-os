/**
 * Geld privé: de gegevens van het Huishoudboekje (Mac) overzetten naar Marc OS (schema hb).
 *
 * Op de Mac: kopieer de map data/app van het Huishoudboekje (met snapshot/app.sqlite, tax/ en reports/)
 * naar de VPS, naar /opt/marc-os/geld/overzetten. Daarna op de VPS:
 *   docker compose run --rm migrate npx tsx scripts/hb-migrate.ts /data/geld/overzetten
 *   (nog een keer, alles vervangen: ... /data/geld/overzetten --opnieuw)
 *
 * Neemt alle tabellen van de app over (niet de sessies: inloggen gaat via Marc OS), met de documenten
 * en rapporten als bestand in de database. Schrijft per tabel het aantal rijen in migration_run;
 * dat gebruikt het scherm Overstap om te vergelijken. Firefly zelf verhuist met zijn eigen dump.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { hbDb } from "../src/lib/hb/server";
import { migrate } from "../src/lib/hb/db/index";

// node:sqlite (Node 22) zonder typedefinities in deze @types/node
type Sqlite = { prepare(sql: string): { all(): unknown[] }; close(): void };
const { DatabaseSync } = createRequire(__filename)("node:sqlite") as { DatabaseSync: new (file: string, opts?: { readOnly?: boolean }) => Sqlite };

/** In volgorde van afhankelijkheid (verwijzingen eerst). */
const TABLES = [
  "setting",
  "tax_year",
  "manual_asset",
  "report",
  "webhook_event",
  "review_item",
  "bank_connection",
  "suggestion",
  "llm_call",
  "starter_entry",
  "alert_rule",
  "alert",
  "tax_document",
  "tax_document_link",
  "tax_document_skip",
  "tax_situation",
  "history_import",
  "history_item",
  "account_kind",
  "valuation",
  "ib_item_review",
  "moneybird_year",
  "account_period",
  "document_extract",
  "account_coverage",
  "anbi",
  "bd_mapping",
  "ib_verdict",
  "credit_meta",
  "savings_goal",
  "reimbursement",
  "reimbursement_payment",
  "recurring",
  "budget_year",
  "tx_log",
];

/** Instellingen die bij de oude installatie horen en hier opnieuw ontstaan. */
const SKIP_SETTINGS = new Set(["webhook_id", "webhook_secret"]);

type Col = { name: string; type: string; identity: boolean };

async function main() {
  const dir = resolve(process.argv[2] ?? "");
  const again = process.argv.includes("--opnieuw");
  const file = [join(dir, "snapshot", "app.sqlite"), join(dir, "app.sqlite")].find(existsSync);
  if (!process.argv[2] || !file) throw new Error("Gebruik: hb-migrate.ts <map met snapshot/app.sqlite of app.sqlite> [--opnieuw]");

  const old = new DatabaseSync(file, { readOnly: true });
  const db = hbDb();
  await migrate(db);

  const existing = Number(((await db.prepare("SELECT COUNT(*) AS n FROM tax_year").get()) as { n: number }).n) +
    Number(((await db.prepare("SELECT COUNT(*) AS n FROM review_item").get()) as { n: number }).n);
  if (existing && !again) throw new Error("Er staan al gegevens in Geld privé. Gebruik --opnieuw om alles te vervangen.");

  const oldTables = new Set((old.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
  const counts: Record<string, number> = {};

  await db.tx(async () => {
    if (again) await db.exec(`TRUNCATE ${TABLES.map((t) => `hb.${t}`).join(", ")} RESTART IDENTITY CASCADE`);

    for (const t of TABLES) {
      if (!oldTables.has(t)) {
        console.log(`  ${t}: niet in de oude database`);
        continue;
      }
      const cols = (await db
        .prepare(
          `SELECT column_name AS name, data_type AS type, is_identity = 'YES' AS identity
           FROM information_schema.columns WHERE table_schema = 'hb' AND table_name = ? ORDER BY ordinal_position`,
        )
        .all(t)) as Col[];
      const oldCols = new Set((old.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
      const use = cols.filter((c) => oldCols.has(c.name));
      let rows = old.prepare(`SELECT ${use.map((c) => `"${c.name}"`).join(", ")} FROM ${t}`).all() as Record<string, unknown>[];
      if (t === "setting") rows = rows.filter((r) => !SKIP_SETTINGS.has(String(r.key)));

      const extra: Col[] = [];
      if (t === "tax_document" && cols.some((c) => c.name === "content")) extra.push({ name: "content", type: "bytea", identity: false });
      if (t === "report") extra.push({ name: "xlsx_data", type: "bytea", identity: false }, { name: "docx_data", type: "bytea", identity: false });
      const all = [...use, ...extra];
      const sql = `INSERT INTO hb.${t} (${all.map((c) => `"${c.name}"`).join(", ")}) ${use.some((c) => c.identity) ? "OVERRIDING SYSTEM VALUE " : ""}VALUES (${all.map(() => "?").join(", ")})`;

      for (const r of rows) {
        const values = use.map((c) => convert(r[c.name], c.type));
        if (t === "tax_document") values.push(readStored(dir, String(r.stored), String(r.filename)));
        if (t === "report") values.push(readReport(dir, r.xlsx_file), readReport(dir, r.docx_file));
        await db.prepare(sql).run(...values);
      }
      // Identiteitskolommen verder laten tellen na de hoogste overgenomen id
      if (use.some((c) => c.name === "id" && c.identity) && rows.length) {
        await db.exec(`SELECT setval(pg_get_serial_sequence('hb.${t}', 'id'), (SELECT MAX(id) FROM hb.${t}))`);
      }
      counts[t] = rows.length;
      console.log(`  ${t}: ${rows.length}`);
    }

    await db.prepare("INSERT INTO migration_run (source, counts) VALUES (?, ?)").run(basename(file), JSON.stringify(counts));
  });

  const docs = Number(((await db.prepare("SELECT COUNT(*) AS n FROM tax_document WHERE content IS NULL").get()) as { n: number }).n);
  if (docs) console.log(`Let op: ${docs} documenten zonder bestand (niet gevonden in ${dir}/tax).`);
  console.log(`Klaar: ${Object.values(counts).reduce((a, b) => a + b, 0)} rijen overgezet. Bekijk Geld privé, Overstap.`);
  old.close();
  await (db.driver as { end?: () => Promise<void> }).end?.();
}

/** SQLite kent geen booleans en slaat getallen soms als tekst op. */
function convert(v: unknown, type: string): unknown {
  if (v === null || v === undefined) return null;
  if (type === "boolean") return v === 1 || v === "1" || v === true;
  if (type === "bigint" || type === "integer" || type === "smallint") return typeof v === "bigint" ? Number(v) : Number(v);
  if (type === "numeric" || type === "double precision" || type === "real") return Number(v);
  if (type === "bytea") return v instanceof Uint8Array ? Buffer.from(v) : null;
  return typeof v === "string" ? v : String(v);
}

function readStored(dir: string, stored: string, name: string): Buffer | null {
  // stored is relatief aan data/app (tax/<jaar>/<bestand>); nooit buiten de map lezen
  const p = resolve(dir, stored);
  if (!p.startsWith(resolve(dir) + "/") || !existsSync(p)) {
    console.log(`  document niet gevonden: ${name}`);
    return null;
  }
  return readFileSync(p);
}

function readReport(dir: string, path: unknown): Buffer | null {
  if (typeof path !== "string" || !path) return null;
  // Oud pad in de container: /data/reports/<id>/<bestand>
  const m = path.match(/reports\/(\d+)\/([^/]+)$/);
  const p = m ? join(dir, "reports", m[1], m[2]) : null;
  return p && existsSync(p) ? readFileSync(p) : null;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
