import { getOndernemingGegevens, setOndernemingGegevens, zelfInvullen } from './zelf-invullen';
import { AnbiError, anbiStatus, findAnbi, importAnbi } from './anbi';
import { addUnrecognized, HistoryFileError, importHistoryFromBankFile } from './history-bankfile';
import { extractDocument, extractsForYear, extractYear, getExtract } from './extract/store';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, ZodError } from 'zod';
import { IB_TAGS } from '../constants';
import type { AppContext } from '../context';
import {
  addDocument,
  DEFAULT_FIELDS,
  deleteDocument,
  DOCUMENT_FIELDS,
  DOCUMENT_KINDS,
  DocumentError,
  documentContent,
  getDocument,
  KIND_LABEL,
  listDocuments,
  MAX_DOCUMENT_BYTES,
  summarizeDocuments,
  updateDocument,
} from './documents';
import { decideHistory, fireflyTagMap, getHistoryImport, listHistory } from './history';
import { MappingError, ondernemingAangifte, setMapping } from './aangifte-onderneming';
import { administration, importYearFromMoneybird, moneybirdConfigured, MoneybirdError } from './moneybird';
import { requiredDocuments, setSituation, setSkip, SITUATION_KEYS, SITUATION_LABEL } from './slots';
import { PARAMS } from './params';
import { applyPrefill, prefill, setReview } from './prefill';
import { fmt, sections } from './present';
import {
  addAsset,
  calculateYear,
  createReport,
  deleteAsset,
  getInputs,
  getReport,
  reportFile,
  listAssets,
  listYears,
  yearOverview,
  saveInputs,
  setStatus,
  updateAsset,
} from './service';

/** Report sections as display strings, the same lines as in the Excel and Word exports. */
function presentSections(report: Parameters<typeof sections>[0]) {
  return sections(report).map((s) => ({
    title: s.title,
    rows: s.rows.map((r) => ({ label: r.label, value: fmt(r.value), open: r.value?.kind === 'text', emphasis: r.emphasis ?? null, note: r.note ?? null })),
  }));
}

const yearParam = z.object({ year: z.coerce.number().int().min(2020).max(2100) });
const idParam = z.object({ id: z.coerce.number().int().positive() });

function badInput(reply: FastifyReply, err: unknown) {
  if (err instanceof ZodError) {
    return reply.code(400).send({ error: 'Ongeldige invoer.', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  }
  throw err;
}

export async function ibRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/anbi', async (req) => {
    const { naam, jaar } = z.object({ naam: z.string().max(200).optional(), jaar: z.coerce.number().int().optional() }).parse(req.query);
    return { status: await anbiStatus(ctx), ...(naam ? { hit: await findAnbi(ctx, naam, jaar ?? new Date().getFullYear()) } : {}) };
  });

  app.get('/api/ib/years', async () => {
    const supported = Object.keys(PARAMS).map(Number);
    const onderneming = (await ctx.db.prepare('SELECT year FROM moneybird_year ORDER BY year').all() as { year: number }[]).map((r) => r.year);
    return { years: await listYears(ctx), supported, ledgerStart: ctx.config.LEDGER_START, overview: await yearOverview(ctx, supported), onderneming };
  });

  app.get('/api/ib/:year/zelf-invullen', async (req) => {
    const { year } = yearParam.parse(req.params);
    return await zelfInvullen(ctx, year, await calculateYear(ctx, year));
  });

  app.get('/api/ib/onderneming/gegevens', async () => ({ gegevens: await getOndernemingGegevens(ctx) }));
  app.put('/api/ib/onderneming/gegevens', async (req, reply) => {
    try {
      return { gegevens: await setOndernemingGegevens(ctx, req.body) };
    } catch (err) {
      return badInput(reply, err);
    }
  });

  app.get('/api/ib/:year/inputs', async (req) => {
    const { year } = yearParam.parse(req.params);
    return await getInputs(ctx, year);
  });

  app.put('/api/ib/:year/inputs', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    try {
      return { inputs: await saveInputs(ctx, year, req.body) };
    } catch (err) {
      return badInput(reply, err);
    }
  });

  app.put('/api/ib/:year/status', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    const body = z.object({ status: z.enum(['open', 'ingediend']) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Status moet "open" of "ingediend" zijn.' });
    await setStatus(ctx, year, body.data.status);
    return { ok: true };
  });

  // Firefly accounts, for classifying them for box 3 (bank / overig / schuld / uitsluiten).
  app.get('/api/ib/:year/accounts', async (req) => {
    const { year } = yearParam.parse(req.params);
    const date = `${year - 1}-12-31`;
    const [assets, liabilities] = await Promise.all([ctx.ff.listAccounts('asset', date), ctx.ff.listAccounts('liabilities', date)]);
    return {
      date,
      accounts: [...assets, ...liabilities].map((a) => ({
        id: a.id,
        name: a.attributes.name,
        type: a.attributes.type,
        role: a.attributes.account_role,
        liabilityType: a.attributes.liability_type,
        iban: a.attributes.iban,
        balance: a.attributes.current_balance,
      })),
    };
  });

  app.get('/api/ib/:year/assets', async (req) => ({ assets: await listAssets(ctx, yearParam.parse(req.params).year) }));

  app.post('/api/ib/:year/assets', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    try {
      return await addAsset(ctx, year, req.body);
    } catch (err) {
      return badInput(reply, err);
    }
  });

  app.put('/api/ib/assets/:id', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    try {
      return await updateAsset(ctx, id, req.body) ? { ok: true } : reply.code(404).send({ error: 'Onbekend.' });
    } catch (err) {
      return badInput(reply, err);
    }
  });

  app.delete('/api/ib/assets/:id', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    return await deleteAsset(ctx, id) ? { ok: true } : reply.code(404).send({ error: 'Onbekend.' });
  });

  // Calculate without storing (live preview in the UI). Body `{ inputs, assets }` previews unsaved input.
  app.post('/api/ib/:year/calculate', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    if (!PARAMS[year]) return reply.code(400).send({ error: `Geen fiscale parameters voor ${year}.` });
    const body = (req.body ?? {}) as { inputs?: unknown; assets?: unknown };
    const preview = body.inputs !== undefined || body.assets !== undefined
      ? { inputs: body.inputs, assets: Array.isArray(body.assets) ? body.assets : undefined }
      : undefined;
    try {
      const report = await calculateYear(ctx, year, preview);
      return { ...report, sections: presentSections(report) };
    } catch (err) {
      return badInput(reply, err);
    }
  });

  // Calculate, store and export.
  app.post('/api/ib/:year/reports', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    if (!PARAMS[year]) return reply.code(400).send({ error: `Geen fiscale parameters voor ${year}.` });
    const r = await createReport(ctx, year);
    return { id: r.id, kenmerk: r.kenmerk, checklist: r.report.checklist };
  });

  // --- Document store per tax year ----------------------------------------------------------
  const docFail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof DocumentError) return reply.code(err.status).send({ error: err.message, existingId: err.existingId });
    return badInput(reply, err);
  };

  app.get('/api/ib/documents/meta', async () => ({
    kinds: DOCUMENT_KINDS.map((k) => ({ kind: k, label: KIND_LABEL[k], fields: DEFAULT_FIELDS[k] })),
    fields: Object.entries(DOCUMENT_FIELDS).map(([field, label]) => ({ field, label })),
    maxBytes: MAX_DOCUMENT_BYTES,
  }));

  app.get('/api/ib/:year/documents', async (req) => {
    const { year } = yearParam.parse(req.params);
    const s = await summarizeDocuments(ctx, year);
    const ex = await extractsForYear(ctx, year);
    const extracts = Object.fromEntries([...ex.values()].map((e) => [e.documentId, { status: e.status, error: e.error, warnings: e.result?.warnings ?? [], type: e.result?.recognized.type ?? null }]));
    return { documents: await listDocuments(ctx, year), perField: s.perField, missingFromLastYear: s.missingFromLastYear, extracts };
  });

  // Step 1 of the return: what the app can fill in from links and imports (Voorinvullen).
  app.get('/api/ib/:year/prefill', async (req) => prefill(ctx, yearParam.parse(req.params).year));

  app.put('/api/ib/:year/review', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    try {
      await setReview(ctx, year, req.body);
      return { ok: true };
    } catch (err) {
      return badInput(reply, err);
    }
  });

  app.post('/api/ib/:year/prefill/apply', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    try {
      return { ok: true, message: await applyPrefill(ctx, year, req.body) };
    } catch (err) {
      return badInput(reply, err);
    }
  });

  // Required documents (Benodigde stukken) and the situation of the year.
  app.get('/api/ib/:year/required', async (req) => {
    const { year } = yearParam.parse(req.params);
    const r = await requiredDocuments(ctx, year);
    return { ...r, situationKeys: SITUATION_KEYS.map((k) => ({ key: k, label: SITUATION_LABEL[k] })) };
  });

  app.put('/api/ib/:year/situation', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    const b = z.object({ key: z.enum(SITUATION_KEYS), value: z.boolean().nullable() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    await setSituation(ctx, year, b.data.key, b.data.value);
    return { ok: true };
  });

  app.put('/api/ib/:year/required/skip', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    const b = z.object({ slot: z.string().min(1).max(120), skip: z.boolean(), note: z.string().max(300).nullable().default(null) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    await setSkip(ctx, year, b.data.slot, b.data.skip, b.data.note);
    return { ok: true };
  });

  // Moneybird (business administration): profit-and-loss and hours of a year, as a proposal + document.
  app.get('/api/ib/moneybird/status', async () => {
    if (!moneybirdConfigured(ctx)) return { configured: false };
    try {
      return { configured: true, administration: (await administration(ctx)).name };
    } catch (err) {
      return { configured: true, error: err instanceof Error ? err.message : String(err) };
    }
  });

  app.post('/api/ib/:year/moneybird/import', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    if (!moneybirdConfigured(ctx)) return reply.code(409).send({ error: 'Moneybird is niet ingesteld (secrets/moneybird.token ontbreekt).' });
    try {
      const r = await importYearFromMoneybird(ctx, year);
      req.log.info({ year, lines: r.profitLoss.lines.length, hours: r.hours?.entries ?? 0 }, 'moneybird year imported');
      return r;
    } catch (err) {
      if (err instanceof MoneybirdError) return reply.code(err.status === 401 || err.status === 403 ? 502 : err.status).send({ error: err.message });
      throw err;
    }
  });

  // The Belastingdienst fields for the ondernemer (W&V, balans, KIA, privé, niet-aftrekbaar, reserves).
  app.get('/api/ib/:year/onderneming/aangifte', async (req) => {
    const { year } = yearParam.parse(req.params);
    return await ondernemingAangifte(ctx, year);
  });

  app.put('/api/ib/:year/onderneming/mapping', async (req, reply) => {
    const { year } = yearParam.parse(req.params);
    const b = z.object({ ledgerId: z.string().min(1).max(40), field: z.string().min(1).max(40).nullable() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      await setMapping(ctx, year, b.data.ledgerId, b.data.field);
    } catch (err) {
      if (err instanceof MappingError) return reply.code(400).send({ error: err.message });
      throw err;
    }
    return await ondernemingAangifte(ctx, year);
  });

  // Upload: the body is the file itself (application/octet-stream); metadata in the query string.
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_DOCUMENT_BYTES + 1024 }, (_r, body, done) => done(null, body));
    // A bank file for the return only: possible IB items to the history, nothing into the ledger.
    scope.post('/api/ib/:year/history/bankfile', async (req, reply) => {
      const { year } = yearParam.parse(req.params);
      const q = z.object({ filename: z.string().min(1).max(200) }).safeParse(req.query);
      if (!q.success || !Buffer.isBuffer(req.body) || req.body.length === 0) return reply.code(400).send({ error: 'Stuur het bankbestand als application/octet-stream met een bestandsnaam.' });
      let known = new Map() as Awaited<ReturnType<typeof fireflyTagMap>>;
      try {
        known = await fireflyTagMap(ctx);
      } catch {
        // Without Firefly: keyword hints only.
      }
      try {
        const r = await importHistoryFromBankFile(ctx, year, q.data.filename, req.body, known);
        req.log.info({ year, accounts: r.accounts.length, added: r.added }, 'history from bank file');
        return r;
      } catch (err) {
        if (err instanceof HistoryFileError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });
    scope.post('/api/ib/:year/history/bankfile/:token/add', async (req, reply) => {
      const { year } = yearParam.parse(req.params);
      const { token } = z.object({ token: z.string().uuid() }).parse(req.params);
      const b = z.object({ groups: z.array(z.object({ key: z.string().min(1).max(300), tag: z.enum(IB_TAGS) })).min(1).max(500) }).safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: 'Kies per tegenpartij een soort post.' });
      try {
        return await addUnrecognized(ctx, year, token, b.data.groups);
      } catch (err) {
        if (err instanceof HistoryFileError) return reply.code(404).send({ error: err.message });
        throw err;
      }
    });
    // The ANBI register (open data file of the Belastingdienst), read in once a year.
    scope.post('/api/anbi/import', async (req, reply) => {
      const q = z.object({ filename: z.string().min(1).max(200) }).safeParse(req.query);
      if (!q.success || !Buffer.isBuffer(req.body) || req.body.length === 0) return reply.code(400).send({ error: 'Stuur het bestand als application/octet-stream met een bestandsnaam.' });
      try {
        const r = await importAnbi(ctx, q.data.filename, req.body);
        req.log.info({ count: r.count }, 'anbi register imported');
        return { ...r, status: await anbiStatus(ctx) };
      } catch (err) {
        if (err instanceof AnbiError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });
    scope.post('/api/ib/:year/documents', async (req, reply) => {
      const { year } = yearParam.parse(req.params);
      const q = z
        .object({ filename: z.string().min(1).max(200), kind: z.string(), sender: z.string(), title: z.string().optional(), note: z.string().optional(), fields: z.string().optional(), slot: z.string().optional() })
        .safeParse(req.query);
      if (!q.success) return reply.code(400).send({ error: 'Bestandsnaam, soort en afzender zijn verplicht.' });
      const body = req.body;
      if (!Buffer.isBuffer(body)) return reply.code(400).send({ error: 'Stuur het bestand als application/octet-stream.' });
      try {
        const doc = await addDocument(ctx, year, q.data.filename, body, {
                  kind: q.data.kind,
                  sender: q.data.sender,
                  title: q.data.title || null,
                  note: q.data.note || null,
                  fields: q.data.fields !== undefined ? q.data.fields.split(',').filter(Boolean) : undefined,
                  slot: q.data.slot || null,
                });
        req.log.info({ year, id: doc.id, kind: doc.kind, size: doc.size }, 'tax document stored');
        // Read it right away (locally); a failure only marks the extract, the upload stands.
        const extract = await extractDocument(ctx, doc.id);
        req.log.info({ id: doc.id, status: extract?.status }, 'tax document read');
        return reply.code(201).send({ document: doc, extract });
      } catch (err) {
        return docFail(reply, err);
      }
    });
  });

  app.put('/api/ib/documents/:id', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    try {
      const before = await getDocument(ctx, id);
      const doc = await updateDocument(ctx, id, req.body ?? {});
      if (!doc) return reply.code(404).send({ error: 'Onbekend document.' });
      // The kind decides how the document is read.
      if (before && before.kind !== doc.kind) await extractDocument(ctx, id);
      return { document: doc };
    } catch (err) {
      return docFail(reply, err);
    }
  });

  app.get('/api/ib/documents/:id/extract', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    if (!await getDocument(ctx, id)) return reply.code(404).send({ error: 'Onbekend document.' });
    return { extract: await getExtract(ctx, id) };
  });

  app.post('/api/ib/documents/:id/extract', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const e = await extractDocument(ctx, id);
    return e ? { extract: e } : reply.code(404).send({ error: 'Onbekend document.' });
  });

  app.post('/api/ib/:year/documents/extract', async (req) => {
    const { year } = yearParam.parse(req.params);
    const { force } = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
    return extractYear(ctx, year, force);
  });

  app.delete('/api/ib/documents/:id', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    return await deleteDocument(ctx, id) ? { ok: true } : reply.code(404).send({ error: 'Onbekend document.' });
  });

  app.get('/api/ib/documents/:id/file', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { download } = z.object({ download: z.string().optional() }).parse(req.query);
    const row = await getDocument(ctx, id);
    if (!row) return reply.code(404).send({ error: 'Onbekend document.' });
    const file = await documentContent(ctx, id);
    if (!file) return reply.code(404).send({ error: 'Bestand niet gevonden.' });
    const inline = !download && (row.mime === 'application/pdf' || row.mime.startsWith('image/'));
    return reply
      .header('Content-Type', row.mime)
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${row.filename.replace(/"/g, '')}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-store')
      .send(file);
  });

  // --- History before the ledger start (snapshot) ----------------------------------------------
  app.get('/api/ib/:year/history', async (req) => {
    const { year } = yearParam.parse(req.params);
    return { import: await getHistoryImport(ctx, year), items: await listHistory(ctx, year), ledgerStart: ctx.config.LEDGER_START, tags: IB_TAGS };
  });

  app.post('/api/ib/history/decide', async (req, reply) => {
    const b = z
      .object({ ids: z.array(z.number().int().positive()).min(1).max(5000), status: z.enum(['open', 'bevestigd', 'afgewezen']), tag: z.enum(IB_TAGS).nullable().optional() })
      .safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    return { changed: await decideHistory(ctx, b.data.ids, b.data.status, b.data.tag) };
  });

  app.get('/api/ib/reports/:id', async (req, reply) => {
    const r = await getReport(ctx, idParam.parse(req.params).id);
    if (!r) return reply.code(404).send({ error: 'Onbekend rapport.' });
    return { id: r.id, year: r.year, createdAt: r.created_at, report: JSON.parse(r.summary) };
  });

  app.get('/api/ib/reports/:id/:format', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { format } = z.object({ format: z.enum(['xlsx', 'docx']) }).parse(req.params);
    const file = await reportFile(ctx, id, format);
    if (!file) return reply.code(404).send({ error: 'Bestand niet gevonden.' });
    const type =
      format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return reply
      .header('Content-Type', type)
      .header('Content-Disposition', `attachment; filename="${file.name}"`)
      .header('Cache-Control', 'no-store')
      .send(file.data);
  });
}
