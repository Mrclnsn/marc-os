import type { AppContext } from '../context';
import { tx } from '../db/index';
import { calculate, type IbReport } from './calculate';
import { collect } from './collect';
import { exportDocx } from './export-docx';
import { exportXlsx } from './export-xlsx';
import { euroToCents, ManualAssetInput, parseInputs, TaxYearInputs } from './inputs';
import { paramsFor } from './params';

export async function getInputs(ctx: AppContext, year: number): Promise<{ inputs: TaxYearInputs; status: string; updatedAt: string | null }> {
  const row = await ctx.db.prepare('SELECT inputs, status, updated_at FROM tax_year WHERE year = ?').get(year) as
    | { inputs: string; status: string; updated_at: string }
    | undefined;
  return { inputs: parseInputs(row?.inputs ?? '{}'), status: row?.status ?? 'open', updatedAt: row?.updated_at ?? null };
}

export async function saveInputs(ctx: AppContext, year: number, raw: unknown): Promise<TaxYearInputs> {
  const inputs = TaxYearInputs.parse(raw);
  await ctx.db
    .prepare(
      `INSERT INTO tax_year (year, inputs, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(year) DO UPDATE SET inputs = excluded.inputs, updated_at = excluded.updated_at`,
    )
    .run(year, JSON.stringify(inputs));
  return inputs;
}

export async function setStatus(ctx: AppContext, year: number, status: 'open' | 'ingediend'): Promise<void> {
  await ctx.db
    .prepare(
      `INSERT INTO tax_year (year, status, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(year) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    )
    .run(year, status);
}

export async function listAssets(ctx: AppContext, year: number) {
  return await ctx.db.prepare('SELECT * FROM manual_asset WHERE year = ? ORDER BY kind, id').all(year);
}

export async function addAsset(ctx: AppContext, year: number, raw: unknown) {
  const a = ManualAssetInput.parse(raw);
  const res = await ctx.db
    .prepare('INSERT INTO manual_asset (year, kind, description, amount_cents, share_pct, note, subkind) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(year, a.kind, a.description, euroToCents(a.amount), a.sharePct, a.note, a.subkind);
  return { id: Number(res.lastInsertRowid) };
}

export async function updateAsset(ctx: AppContext, id: number, raw: unknown): Promise<boolean> {
  const a = ManualAssetInput.parse(raw);
  const res = await ctx.db
    .prepare(
      `UPDATE manual_asset SET kind=?, description=?, amount_cents=?, share_pct=?, note=?, subkind=?, updated_at=datetime('now') WHERE id=?`,
    )
    .run(a.kind, a.description, euroToCents(a.amount), a.sharePct, a.note, a.subkind, id);
  return res.changes > 0;
}

export async function deleteAsset(ctx: AppContext, id: number): Promise<boolean> {
  return (await ctx.db.prepare('DELETE FROM manual_asset WHERE id = ?').run(id)).changes > 0;
}

/** Replaces the year's manual input and assets in one go (used by `cli ib-import`). */
export async function importYear(ctx: AppContext, year: number, raw: { inputs?: unknown; assets?: unknown[] }) {
  const inputs = TaxYearInputs.parse(raw.inputs ?? {});
  const assets = (raw.assets ?? []).map((a) => ManualAssetInput.parse(a));
  await tx(ctx.db, async () => {
    await saveInputs(ctx, year, inputs);
    await ctx.db.prepare('DELETE FROM manual_asset WHERE year = ?').run(year);
    for (const a of assets) {
      await ctx.db
        .prepare('INSERT INTO manual_asset (year, kind, description, amount_cents, share_pct, note) VALUES (?, ?, ?, ?, ?, ?)')
        .run(year, a.kind, a.description, euroToCents(a.amount), a.sharePct, a.note);
    }
  });
  return { inputs, assets: assets.length };
}

/**
 * Calculates with the stored input, or with unsaved input from the screen (`preview.inputs`,
 * `preview.assets`) so the input page can show results before saving. A preview stores nothing.
 */
export async function calculateYear(ctx: AppContext, year: number, preview?: { inputs?: unknown; assets?: unknown[] }): Promise<IbReport> {
  const params = paramsFor(year);
  const inputs = preview?.inputs !== undefined ? TaxYearInputs.parse(preview.inputs) : (await getInputs(ctx, year)).inputs;
  const data = await collect(ctx, year);
  if (preview?.assets !== undefined) {
    data.manualAssets = preview.assets.map((raw, i) => {
      const a = ManualAssetInput.parse(raw);
      return { id: -(i + 1), kind: a.kind, description: a.description, amount_cents: euroToCents(a.amount), share_pct: a.sharePct, note: a.note };
    });
  }
  return calculate(params, inputs, data, ctx.now());
}

/** Calculates, stores the snapshot and writes the Excel and Word exports. */
export async function createReport(ctx: AppContext, year: number) {
  const report = await calculateYear(ctx, year);
  const id = Number(
    (await ctx.db.prepare('INSERT INTO report (year, summary) VALUES (?, ?)').run(year, JSON.stringify(report))).lastInsertRowid,
  );
  const stem = `IB_${ctx.config.REPORT_SURNAME}_${year}`;
  const kenmerk = `MLC-${ctx.config.REPORT_INITIALS}-IB-${year}-${String(id).padStart(3, '0')}`;

  const xlsx = `${stem}.xlsx`;
  const docx = `${stem}.docx`;
  const xlsxData = await exportXlsx(report, ctx.config.REPORT_SUBJECT);
  const docxData = await exportDocx(report, { subject: ctx.config.REPORT_SUBJECT, kenmerk, logoPath: ctx.config.REPORT_LOGO_PATH });
  await ctx.db.prepare('UPDATE report SET xlsx_file = ?, docx_file = ?, xlsx_data = ?, docx_data = ? WHERE id = ?').run(xlsx, docx, Buffer.from(xlsxData), Buffer.from(docxData), id);
  return { id, kenmerk, xlsx, docx, report };
}

/** Het Excel- of Word-bestand van een rapport. */
export async function reportFile(ctx: AppContext, id: number, format: 'xlsx' | 'docx'): Promise<{ name: string; data: Buffer } | null> {
  const r = (await ctx.db.prepare(`SELECT ${format}_file AS name, ${format}_data AS data FROM report WHERE id = ?`).get(id)) as { name: string | null; data: Buffer | Uint8Array | null } | undefined;
  return r?.name && r.data ? { name: r.name.split('/').pop()!, data: Buffer.from(r.data) } : null;
}

export async function getReport(ctx: AppContext, id: number) {
  return await ctx.db.prepare('SELECT id, year, created_at, summary, xlsx_file, docx_file FROM report WHERE id = ?').get(id) as
    | { id: number; year: number; created_at: string; summary: string; xlsx_file: string | null; docx_file: string | null }
    | undefined;
}

export async function listYears(ctx: AppContext) {
  return await ctx.db
    .prepare(
      `SELECT t.year, t.status, t.updated_at,
              (SELECT MAX(r.id) FROM report r WHERE r.year = t.year) AS last_report_id
       FROM tax_year t ORDER BY t.year DESC`,
    )
    .all();
}

export type YearState = 'ingediend' | 'klaar' | 'loopt' | 'toekomst';

/** One row per supported belastingjaar for the Aangifte overview: what is ready to do and what is done. */
export async function yearOverview(ctx: AppContext, supported: number[], today = ctx.now()) {
  const rows = new Map((await listYears(ctx) as { year: number; status: string; updated_at: string; last_report_id: number | null }[]).map((r) => [r.year, r]));
  const docs = new Map(
    (await ctx.db.prepare('SELECT year, COUNT(*) AS n FROM tax_document GROUP BY year').all() as { year: number; n: number }[]).map((r) => [r.year, r.n]),
  );
  const nowYear = today.getFullYear();
  return [...supported]
    .sort((a, b) => b - a)
    .map((year) => {
      const r = rows.get(year);
      const state: YearState = r?.status === 'ingediend' ? 'ingediend' : year < nowYear ? 'klaar' : year === nowYear ? 'loopt' : 'toekomst';
      return {
        year,
        state,
        started: Boolean(r) || (docs.get(year) ?? 0) > 0,
        updatedAt: r?.updated_at ?? null,
        documents: docs.get(year) ?? 0,
        lastReportId: r?.last_report_id ?? null,
        // Aangifte opens 1 March; the deadline is 1 May of the following year (uitstel is possible).
        opensOn: `${year + 1}-03-01`,
        deadline: `${year + 1}-05-01`,
      };
    });
}
