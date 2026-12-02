import type { FastifyInstance } from 'fastify';
import { alertsSoon } from '../alerts/service';
import type { AppContext } from '../context';
import type { FfWebhookMessage } from '../firefly/types';
import { handleWebhookMessage } from './handler';
import { splitRecognizer } from '../ib/recognize-ib';
import { webhookSecret } from './register';
import { verifySignature } from './signature';

/**
 * POST /webhooks/firefly — called by Firefly over the internal Docker network.
 * Not reachable through Caddy. Authenticated only by the HMAC signature.
 */
export async function webhookRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(async (scope) => {
    // Keep the raw body: the signature covers the exact bytes Firefly sent.
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 2 * 1024 * 1024 }, (_req, body, done) =>
      done(null, body),
    );

    scope.post('/webhooks/firefly', async (req, reply) => {
      const raw = typeof req.body === 'string' ? req.body : '';
      const secret = await webhookSecret(ctx.db);
      if (!secret) {
        req.log.warn('webhook received but no secret is stored yet (run: cli register-webhook)');
        return reply.code(503).send({ error: 'webhook not configured' });
      }
      const sig = verifySignature(
        req.headers['signature'] as string | undefined,
        raw,
        secret,
        ctx.config.WEBHOOK_TOLERANCE_SECONDS,
      );
      if (!sig.ok) {
        req.log.warn({ reason: sig.reason }, 'webhook rejected');
        return reply.code(401).send({ error: 'invalid signature' });
      }
      let msg: FfWebhookMessage;
      try {
        msg = JSON.parse(raw) as FfWebhookMessage;
      } catch {
        return reply.code(400).send({ error: 'invalid json' });
      }
      if (!msg.uuid || !msg.trigger) return reply.code(400).send({ error: 'not a Firefly webhook message' });

      const result = await handleWebhookMessage(ctx.db, msg, await splitRecognizer(ctx));
      req.log.info({ uuid: msg.uuid, trigger: msg.trigger, result }, 'webhook handled');
      if (result === 'processed' && ctx.config.NODE_ENV !== 'test') alertsSoon(ctx, (m, err) => req.log.error({ err: String(err) }, m));
      return reply.send({ result });
    });
  });
}
