import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { setSetting } from '../db/index';
import { invalidateLedger } from '../ledger/cache';
import { backupProblem, latestGeldBackup } from './backup';

export const PURGE_CONFIRM = 'OPRUIMEN';

/**
 * Verwijderde gegevens in Firefly definitief wissen. Firefly verbergt wat je verwijdert en onthoudt het
 * kenmerk van de bank, waardoor de importer zulke boekingen als dubbel overslaat. Niet terug te draaien,
 * daarom alleen met een recente back-up en een getypte bevestiging.
 */
export async function purgeRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const status = () => {
    const backup = latestGeldBackup();
    return { backup, problem: backupProblem(backup, ctx.now()) };
  };

  app.get('/api/purge', async () => status());

  app.post('/api/purge', async (req, reply) => {
    const body = z.object({ confirm: z.literal(PURGE_CONFIRM) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: `Typ ${PURGE_CONFIRM} om te bevestigen.` });
    const { backup, problem } = status();
    if (problem) return reply.code(409).send({ error: `${problem} Draai eerst een back-up en probeer het dan opnieuw.` });
    const at = ctx.now().toISOString();
    // Herleidbaar (ISO 27001): vastleggen voordat het gebeurt, zonder inhoud van boekingen
    await setSetting(ctx.db, 'firefly_purge', JSON.stringify({ at, backup: backup!.name, status: 'gestart' }));
    await ctx.ff.purgeDeleted();
    await setSetting(ctx.db, 'firefly_purge', JSON.stringify({ at, backup: backup!.name, status: 'klaar' }));
    console.info(`[geld] verwijderde gegevens in Firefly opgeruimd (${at}, back-up ${backup!.name})`);
    invalidateLedger();
    return { ok: true };
  });
}
