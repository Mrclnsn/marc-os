import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readOpsStatus } from '../bank/ops';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';

/**
 * Overstap (G7): het Huishoudboekje naast Marc OS. Bij het overzetten schrijft scripts/hb-migrate.ts
 * per tabel het aantal rijen uit de oude database in migration_run. Dit scherm zet dat naast wat de
 * geldmodule nu heeft, plus Firefly, de back-up en de afbouwstappen die Marc zelf afvinkt.
 */

/** Onderdelen van de vergelijking: label en de tabellen die erbij horen. */
export const PARTS: { key: string; label: string; tables: string[] }[] = [
  { key: 'beoordelen', label: 'Beoordelen en voorstellen', tables: ['review_item', 'suggestion', 'starter_entry'] },
  { key: 'budgetten', label: 'Budgetten', tables: ['budget_year'] },
  { key: 'sparen', label: 'Spaardoelen en tegoeden', tables: ['savings_goal', 'credit_meta'] },
  { key: 'vaste-lasten', label: 'Vaste lasten', tables: ['recurring'] },
  { key: 'terug', label: 'Terug te vragen', tables: ['reimbursement', 'reimbursement_payment'] },
  { key: 'vermogen', label: 'Vermogen (handmatig en waarderingen)', tables: ['manual_asset', 'valuation', 'account_kind', 'account_period'] },
  { key: 'bank', label: 'Bankkoppelingen', tables: ['bank_connection', 'account_coverage'] },
  { key: 'meldingen', label: 'Meldingsregels en meldingen', tables: ['alert_rule', 'alert'] },
  { key: 'aangifte', label: 'Aangifte (jaren, situatie, controles)', tables: ['tax_year', 'tax_situation', 'ib_item_review', 'ib_verdict', 'bd_mapping', 'moneybird_year'] },
  { key: 'documenten', label: 'Documenten en rapporten', tables: ['tax_document', 'tax_document_link', 'tax_document_skip', 'document_extract', 'report'] },
  { key: 'historie', label: 'Historie (bankbestanden vóór de start)', tables: ['history_import', 'history_item'] },
  { key: 'anbi', label: 'ANBI-register', tables: ['anbi'] },
  { key: 'log', label: 'Wijzigingslog', tables: ['tx_log'] },
];

export const STEPS: { key: string; title: string; sub: string }[] = [
  { key: 'overzetten', title: 'Gegevens van het Huishoudboekje overzetten', sub: 'scripts/hb-migrate.ts met de app.sqlite van de Mac' },
  { key: 'firefly', title: 'Firefly naar de VPS verhuizen', sub: 'Databasedump van de Mac terugzetten in de Firefly op de VPS' },
  { key: 'tokens', title: 'Tokens in de .env van de VPS', sub: 'FIREFLY_TOKEN, Enable Banking, Anthropic en Moneybird' },
  { key: 'bank', title: 'Banklogin naar het nieuwe adres', sub: 'Redirect-URL bij Enable Banking: /api/hb/banks/callback' },
  { key: 'vergelijken', title: 'Een week naast elkaar zonder verschil', sub: 'Elke dag deze vergelijking bekijken' },
  { key: 'mac-stoppen', title: 'Huishoudboekje en Firefly op de Mac stoppen', sub: 'Mac-installatie blijft 30 dagen bewaard' },
  { key: 'b2', title: 'Backblaze B2 opzeggen', sub: 'Back-up loopt via de back-up van Marc OS' },
  { key: 'scripts', title: 'Scripts opruimen', sub: 'firefly-mac.sh en de oude import naar Marc OS' },
];

/** Nieuwste versleutelde back-up van Firefly (scripts/cron.sh backup), naast die van Marc OS. */
function lastGeldBackup(): { name: string; at: string } | null {
  const dir = process.env.BACKUP_DIR ?? '/backups';
  try {
    const name = readdirSync(dir).filter((n) => /^geld-\d{4}-\d{2}-\d{2}\.tar\.gz\.enc$/.test(n)).sort().pop();
    return name ? { name, at: statSync(join(dir, name)).mtime.toISOString() } : null;
  } catch {
    return null;
  }
}

const tableCount = async (ctx: AppContext, t: string) =>
  Number(((await ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()) as { n: number }).n);

export async function overstapStatus(ctx: AppContext) {
  const run = (await ctx.db.prepare('SELECT at, source, counts FROM migration_run ORDER BY id DESC LIMIT 1').get()) as
    | { at: string; source: string; counts: string }
    | undefined;
  const before = run ? (JSON.parse(run.counts) as Record<string, number>) : null;
  const parts = [];
  for (const p of PARTS) {
    let now = 0;
    let old = 0;
    for (const t of p.tables) {
      now += await tableCount(ctx, t);
      old += before?.[t] ?? 0;
    }
    // Na het overzetten mag er bijkomen (nieuwe boekingen, meldingen), maar niets kwijtraken.
    const status = !before ? 'open' : now >= old ? 'gelijk' : 'actie';
    parts.push({ key: p.key, label: p.label, before: before ? old : null, now, status });
  }

  let firefly: { ok: boolean; version?: string; error?: string };
  try {
    const a = await ctx.ff.about();
    firefly = { ok: true, version: a.data.version };
  } catch (err) {
    firefly = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const ops = readOpsStatus(ctx);
  const importJob = ops && typeof ops.import === 'object' ? ops.import : null;
  const done = JSON.parse((await getSetting(ctx.db, 'overstap_steps')) ?? '{}') as Record<string, string>;

  return {
    migration: run ? { at: run.at, source: run.source } : null,
    parts,
    firefly,
    backup: lastGeldBackup(),
    import: importJob ? { lastSuccess: importJob.last_success, lastError: importJob.last_error } : null,
    steps: STEPS.map((s) => ({ ...s, doneAt: done[s.key] ?? null })),
  };
}

const StepInput = z.object({ done: z.boolean() });

export async function overstapRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/overstap', async () => overstapStatus(ctx));

  app.put('/api/overstap/steps/:key', async (req, reply) => {
    const { key } = z.object({ key: z.string() }).parse(req.params);
    if (!STEPS.some((s) => s.key === key)) return reply.code(404).send({ error: 'Onbekende stap.' });
    const { done } = StepInput.parse(req.body);
    const cur = JSON.parse((await getSetting(ctx.db, 'overstap_steps')) ?? '{}') as Record<string, string>;
    if (done) cur[key] = ctx.now().toISOString().slice(0, 10);
    else delete cur[key];
    await setSetting(ctx.db, 'overstap_steps', JSON.stringify(cur));
    return { ok: true };
  });
}
