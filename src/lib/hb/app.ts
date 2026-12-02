import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { accountRoutes } from './accounts/routes';
import { purgeRoutes } from './purge/routes';
import { periodRoutes } from './accounts/periods';
import { importRoutes } from './import/routes';
import { valuationRoutes } from './accounts/valuations';
import { authRoutes } from './auth/routes';
import type { AppContext } from './context';
import { FireflyError } from './firefly/client';
import { ibRoutes } from './ib/routes';
import { reviewRoutes } from './review/routes';
import { statusRoutes } from './status/routes';
import { transactionRoutes } from './transactions/routes';
import { alertRoutes } from './alerts/routes';
import { bankRoutes } from './bank/routes';
import { budgetRoutes } from './budgets/routes';
import { reportRoutes } from './reports/routes';
import { ruleRoutes } from './rules/routes';
import { settingsRoutes } from './settings/routes';
import { startlistRoutes } from './suggest/routes';
import { webhookRoutes } from './webhooks/routes';
import { geldRoutes } from './geld/routes';
import { overstapRoutes } from './overstap/routes';

export async function buildApp(ctx: AppContext, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: ctx.config.NODE_ENV === 'development' ? 'debug' : 'warn',
            // Never log cookies or authorization headers.
            redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers.signature'],
          },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });


  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    if (err instanceof FireflyError) {
      req.log.error({ status: err.status, body: err.body }, err.message);
      if (err.status === 503 && !err.body) return reply.code(503).send({ error: err.message });
      return reply.code(502).send({ error: `Firefly gaf een fout (${err.status})${fireflyReason(err.body)}`, status: err.status });
    }
    req.log.error(err);
    const e = err as { statusCode?: number };
    const status = e.statusCode && e.statusCode >= 400 && e.statusCode < 500 ? e.statusCode : 500;
    return reply.code(status).send({ error: status === 500 ? 'Interne fout.' : (err as Error).message });
  });

  // The webhook route registers its own raw-body parser in an encapsulated scope.
  await webhookRoutes(app, ctx);
  await authRoutes(app, ctx);
  await statusRoutes(app, ctx);
  await reviewRoutes(app, ctx);
  await transactionRoutes(app, ctx);
  await valuationRoutes(app, ctx);
  await periodRoutes(app, ctx);
  await importRoutes(app, ctx);
  await accountRoutes(app, ctx);
  await purgeRoutes(app, ctx);
  await startlistRoutes(app, ctx);
  await ruleRoutes(app, ctx);
  await budgetRoutes(app, ctx);
  await bankRoutes(app, ctx);
  await alertRoutes(app, ctx);
  await reportRoutes(app, ctx);
  await settingsRoutes(app, ctx);
  await ibRoutes(app, ctx);
  await overstapRoutes(app, ctx);
  await geldRoutes(app, ctx);

  return app;
}

/** De reden uit het antwoord van Firefly ({"message": ..., "errors": {veld: [...]}}), kort. */
function fireflyReason(body: string): string {
  try {
    const j = JSON.parse(body) as { message?: string; errors?: Record<string, string[]> };
    const first = j.errors ? Object.values(j.errors).flat()[0] : undefined;
    const why = [j.message, first].filter((x, i, a) => x && a.indexOf(x) === i).join(' ');
    return why ? `: ${why.slice(0, 200)}` : '.';
  } catch {
    return '.';
  }
}
