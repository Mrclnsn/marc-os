import { existsSync, readFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { type BackfillStatus, linkFrom, startBackfill } from './backfill';
import { addDays } from '../import/coverage';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { invalidateLedger } from '../ledger/cache';
import { type EbSession, type EnableBanking, EnableBankingError, newState } from './enablebanking';
import { type OpsJob, readOpsStatus, requestImport } from './ops';
import { applySession, type ConnectionRow, enableBanking, getPending, listConnections, readConfig, refreshConsents, rememberSkipped, savePending, saveState, takeState, unknownAccounts } from './service';

/**
 * The redirect URL registered in the Enable Banking application. By default the importer's own
 * (/eb-callback on the importer host); Caddy passes returns with an "hb…" state on to the backend.
 */
function redirectUrl(ctx: AppContext): string {
  return ctx.config.ENABLE_BANKING_REDIRECT_URL ?? `${ctx.config.APP_ORIGIN}/api/banks/callback`;
}

export async function bankRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/banks', async () => {
    await refreshConsents(ctx).catch(() => undefined);
    const connections = await listConnections(ctx);
    let requested: string | null = null;
    try {
      requested = readFileSync(join(ctx.config.DATA_DIR, 'requests', 'import'), 'utf8').trim();
    } catch {
      requested = null;
    }
    return {
      connections,
      import: (readOpsStatus(ctx)?.import as OpsJob | undefined) ?? null,
      importRequested: requested,
      enableBanking: Boolean(enableBanking(ctx)),
      uploadEnabled: Boolean(ctx.config.AUTO_IMPORT_SECRET),
      redirectUrl: redirectUrl(ctx),
      backfills: (await ctx.db.prepare(`SELECT key, value FROM setting WHERE key LIKE 'eb_backfill:%'`).all() as { key: string; value: string }[])
        .map((r) => ({ file: r.key.slice('eb_backfill:'.length), ...(JSON.parse(r.value) as BackfillStatus) }))
        .sort((a, b) => b.at.localeCompare(a.at)),
    };
  });

  app.post('/api/banks/import', async () => ({ requested: requestImport(ctx) }));

  /**
   * Koppeling verwijderen: de importinstelling gaat opzij (<bestand>.verwijderd-<datum>, niet meer
   * ingelezen door de importer of de app) en de koppeling verdwijnt uit de lijst. Boekingen die al in
   * Firefly staan blijven staan; de rekening zelf ook.
   */
  app.delete('/api/banks/:id', async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const row = await ctx.db.prepare('SELECT * FROM bank_connection WHERE id = ?').get(id) as ConnectionRow | undefined;
    if (!row) return reply.code(404).send({ error: 'Onbekende koppeling.' });
    const dir = ctx.config.IMPORTER_CONFIG_DIR;
    const full = join(dir, row.config_file);
    // Alleen bestanden binnen de map met importinstellingen
    if (full.startsWith(join(dir) + '/') && existsSync(full)) renameSync(full, `${full}.verwijderd-${ctx.now().toISOString().slice(0, 10)}`);
    await ctx.db.prepare('DELETE FROM bank_connection WHERE id = ?').run(id);
    return { ok: true };
  });

  app.post('/api/banks/refresh', async () => {
    await refreshConsents(ctx, true);
    return { ok: true };
  });

  /** Banks available at Enable Banking (for "Bank toevoegen"). */
  app.get('/api/banks/aspsps', async (_req, reply) => {
    const eb = enableBanking(ctx);
    if (!eb) return reply.code(409).send({ error: 'Enable Banking is niet ingesteld (ENABLE_BANKING_APP_ID en secrets/enablebanking.pem).' });
    const r = await eb.aspsps('NL');
    return { aspsps: r.aspsps.map((a) => ({ name: a.name, country: a.country })) };
  });

  /** Starts linking (new bank) or renewing (existing link): returns the bank's login URL. */
  app.post('/api/banks/connect', async (req, reply) => {
    const body = z
      .object({
        connectionId: z.number().int().positive().optional(),
        aspsp: z.object({ name: z.string().min(1).max(100), country: z.string().length(2) }).optional(),
        /** How far back to load transactions right after the link (YYYY-MM-DD), or none. */
        vanaf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      })
      .safeParse(req.body);
    if (!body.success || (!body.data.connectionId && !body.data.aspsp)) return reply.code(400).send({ error: 'Kies een bank.' });
    const eb = enableBanking(ctx);
    if (!eb) return reply.code(409).send({ error: 'Enable Banking is niet ingesteld (ENABLE_BANKING_APP_ID en secrets/enablebanking.pem).' });

    let aspsp = body.data.aspsp;
    if (body.data.connectionId) {
      const row = await ctx.db.prepare('SELECT * FROM bank_connection WHERE id = ?').get(body.data.connectionId) as ConnectionRow | undefined;
      if (!row || row.method !== 'psd2') return reply.code(404).send({ error: 'Onbekende koppeling.' });
      const cfg = readConfig(ctx, row.config_file);
      aspsp = { name: cfg.enable_banking_bank ?? row.bank, country: cfg.enable_banking_country ?? 'NL' };
    }
    // Longest consent the bank allows, at most 180 days.
    let seconds = 180 * 86_400;
    try {
      const info = (await eb.aspsps(aspsp!.country)).aspsps.find((a) => a.name === aspsp!.name);
      if (info?.maximum_consent_validity) seconds = Math.min(seconds, info.maximum_consent_validity);
    } catch {
      /* use 180 days */
    }
    const validUntil = new Date(ctx.now().getTime() + seconds * 1000 - 60_000).toISOString();
    const state = newState();
    const today = ctx.now().toISOString().slice(0, 10);
    if (body.data.vanaf && body.data.vanaf > today) return reply.code(400).send({ error: 'De datum "vanaf" ligt in de toekomst.' });
    await saveState(ctx, state, { connectionId: body.data.connectionId ?? null, aspsp: aspsp!, vanaf: body.data.vanaf ?? null });
    try {
      const r = await eb.startAuth({ aspsp: aspsp!, validUntil, redirectUrl: redirectUrl(ctx), state });
      return { url: r.url };
    } catch (err) {
      if (err instanceof EnableBankingError) return reply.code(502).send({ error: err.message });
      throw err;
    }
  });

  /**
   * Return from the bank. Public route (the session cookie is SameSite=Strict and is not sent on a
   * redirect from the bank); protected by the single-use, 10-minute state value instead.
   */
  app.get('/api/banks/callback', async (req, reply) => {
    const q = req.query as { code?: string; state?: string; error?: string; error_description?: string };
    // Absolute: the return may arrive on the importer's address (shared redirect URL, see Caddyfile).
    const back = (params: Record<string, string>) => reply.redirect(`${ctx.config.APP_ORIGIN}/geld/prive/bankkoppelingen?${new URLSearchParams(params)}`, 303);
    const st = q.state ? await takeState(ctx, q.state) : null;
    if (!st) return back({ koppeling: 'fout', reden: 'Verlopen of onbekende aanvraag. Probeer het opnieuw.' });
    if (q.error || !q.code) return back({ koppeling: 'fout', reden: q.error_description || q.error || 'De bank gaf geen toestemming.' });
    const eb = enableBanking(ctx);
    if (!eb) return back({ koppeling: 'fout', reden: 'Enable Banking is niet ingesteld.' });
    try {
      const session = await eb.createSession(q.code);
      const unknown = await unknownAccounts(ctx, session);
      if (unknown.length) {
        // New accounts in this link: Marc chooses which go into the household ledger (not a business account).
        const token = randomUUID().replace(/-/g, '');
        await savePending(ctx, token, { connectionId: st.connectionId, aspsp: st.aspsp, vanaf: st.vanaf ?? null, session, unknown });
        return back({ koppeling: 'kies', token, bank: st.aspsp.name });
      }
      const r = await finishLink(ctx, eb, { connectionId: st.connectionId, aspsp: st.aspsp, vanaf: st.vanaf ?? null, session, add: new Set() });
      req.log.info({ bank: st.aspsp.name, accounts: r.accounts, skipped: r.skipped }, 'bank link renewed');
      return back({ koppeling: 'ok', bank: st.aspsp.name, rekeningen: String(r.accounts), overgeslagen: String(r.skipped), nieuw: '0', inladen: st.vanaf ? '1' : '0' });
    } catch (err) {
      req.log.error({ err: String(err) }, 'bank link failed');
      return back({ koppeling: 'fout', reden: String((err as Error).message ?? err).slice(0, 200) });
    }
  });

  /** After the bank login: the new accounts to choose from. */
  app.get('/api/banks/pending/:token', async (req, reply) => {
    const { token } = z.object({ token: z.string() }).parse(req.params);
    const p = await getPending(ctx, token);
    if (!p) return reply.code(404).send({ error: 'Deze keuze is verlopen. Koppel de bank opnieuw.' });
    return { bank: p.aspsp.name, vanaf: p.vanaf, unknown: p.unknown, known: (p.session.accounts ?? []).length - p.unknown.length };
  });

  app.post('/api/banks/pending/:token', async (req, reply) => {
    const { token } = z.object({ token: z.string() }).parse(req.params);
    const b = z.object({ add: z.array(z.string().min(1).max(200)).max(50) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige keuze.' });
    const p = await getPending(ctx, token, true);
    if (!p) return reply.code(404).send({ error: 'Deze keuze is verlopen. Koppel de bank opnieuw.' });
    const eb = enableBanking(ctx);
    if (!eb) return reply.code(409).send({ error: 'Enable Banking is niet ingesteld.' });
    const add = new Set(b.data.add.filter((uid) => p.unknown.some((u) => u.uid === uid)));
    await rememberSkipped(ctx, p.unknown.filter((u) => !add.has(u.uid)).map((u) => u.iban));
    try {
      const r = await finishLink(ctx, eb, { ...p, add });
      return { ok: true, bank: p.aspsp.name, accounts: r.accounts, created: r.linked.filter((l) => l.created).length, skipped: r.skipped };
    } catch (err) {
      return reply.code(400).send({ error: String((err as Error).message ?? err).slice(0, 300) });
    }
  });

  /**
   * Upload of a bank export (manual bank, e.g. NN): passed to the Data Importer with the saved
   * configuration. Body = the file itself (application/octet-stream), ?filename=…
   */
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 10 * 1024 * 1024 }, (_r, body, done) => done(null, body));
    scope.post('/api/banks/:id/upload', async (req, reply) => {
      const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
      const { filename } = z.object({ filename: z.string().min(1).max(200) }).parse(req.query);
      const row = await ctx.db.prepare('SELECT * FROM bank_connection WHERE id = ?').get(id) as ConnectionRow | undefined;
      if (!row || row.method !== 'handmatig') return reply.code(404).send({ error: 'Onbekende handmatige bank.' });
      if (!/\.(xml|csv|txt)$/i.test(filename)) return reply.code(400).send({ error: 'Alleen CAMT.053 (.xml) of CSV.' });
      const secret = ctx.config.AUTO_IMPORT_SECRET;
      if (!secret) return reply.code(409).send({ error: 'Uploaden via de app is niet ingesteld (AUTO_IMPORT_SECRET ontbreekt bij de backend).' });
      const file = req.body as Buffer;
      if (!Buffer.isBuffer(file) || file.length === 0) return reply.code(400).send({ error: 'Leeg bestand.' });

      const cfg = readFileSync(join(ctx.config.IMPORTER_CONFIG_DIR, row.config_file));
      const form = new FormData();
      form.set('importable', new Blob([new Uint8Array(file)]), filename);
      form.set('json', new Blob([new Uint8Array(cfg)], { type: 'application/json' }), 'config.json');
      // The secret goes in the body, not the URL, so it stays out of the importer's access log.
      form.set('secret', secret);
      const res = await fetch(`${ctx.config.IMPORTER_URL}/autoupload`, { method: 'POST', body: form, signal: AbortSignal.timeout(300_000) });
      const text = (await res.text()).slice(-4000);
      if (!res.ok) return reply.code(502).send({ error: `De importer gaf ${res.status}.`, log: lastLines(text) });
      await ctx.db.prepare(`UPDATE bank_connection SET last_import = ? WHERE id = ?`).run(ctx.now().toISOString(), id);
      invalidateLedger();
      return { ok: true, log: lastLines(text) };
    });
  });
}

function lastLines(text: string): string[] {
  return text
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-8);
}

/** Writes the importer configuration (with the chosen new accounts), then fetches the history and imports. */
async function finishLink(ctx: AppContext, eb: EnableBanking, p: { connectionId: number | null; aspsp: { name: string; country: string }; vanaf: string | null; session: EbSession; add: Set<string> }) {
  const today = ctx.now().toISOString().slice(0, 10);
  const from = linkFrom(p.vanaf, today);
  const r = await applySession(ctx, p.connectionId, p.aspsp, p.session, { add: p.add, openingDate: addDays(from, -1), vanaf: p.vanaf });
  if (p.vanaf || r.linked.some((l) => l.created)) await startBackfill(ctx, eb, { file: r.file, bank: p.aspsp.name, vanaf: p.vanaf, linked: r.linked });
  else requestImport(ctx);
  return r;
}
