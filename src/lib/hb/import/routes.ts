import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { coverageOf, ledgerStart } from './coverage';
import { commitImport, ImportError, previewImport } from './service';

const MAX_BYTES = 20 * 1024 * 1024;
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function importRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_BYTES + 1024 }, (_r, body, done) => done(null, body));
    scope.post('/api/import/preview', async (req, reply) => {
      const q = z.object({ filename: z.string().min(1).max(200) }).safeParse(req.query);
      if (!q.success) return reply.code(400).send({ error: 'Bestandsnaam ontbreekt.' });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return reply.code(400).send({ error: 'Stuur het bestand als application/octet-stream.' });
      try {
        const r = await previewImport(ctx, q.data.filename, req.body);
        req.log.info({ format: r.format, accounts: r.accounts.length }, 'bank file read');
        return r;
      } catch (err) {
        if (err instanceof ImportError) return reply.code(err.status).send({ error: err.message });
        throw err;
      }
    });
  });

  app.post('/api/import/:id/commit', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z
      .object({
        vanaf: isoDay,
        accounts: z.array(z.object({ key: z.number().int().min(0), accountId: z.union([z.string().regex(/^\d{1,12}$/), z.literal('nieuw'), z.null()]), name: z.string().max(120).nullable().optional() })).min(1),
      })
      .safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Kies een datum en ten minste één rekening.' });
    try {
      const r = await commitImport(ctx, id, b.data.vanaf, b.data.accounts);
      req.log.info({ added: r.results.reduce((a, x) => a + x.added, 0) }, 'bank file imported');
      return r;
    } catch (err) {
      if (err instanceof ImportError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  /** Which periods the ledger covers for an account (bank link plus uploaded files). */
  app.get('/api/accounts/:id/coverage', async (req) => {
    const { id } = z.object({ id: z.string().regex(/^\d{1,12}$/) }).parse(req.params);
    const rows = await ctx.db.prepare('SELECT from_date AS "from", to_date AS "to", source, added, imported_at AS importedAt FROM account_coverage WHERE account_id = ? ORDER BY from_date').all(id);
    return { ranges: await coverageOf(ctx, id), imports: rows, ledgerStart: await ledgerStart(ctx), linkStart: ctx.config.LEDGER_START };
  });
}
