import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';

/*
 * In het Huishoudboekje had de backend een eigen login (wachtwoord en code-app) en eigen sessies.
 * In Marc OS controleert de route /api/hb/* de sessie van Marc OS (met de tweede stap) voordat een
 * verzoek hier aankomt, en ook de herkomst (Origin) bij wijzigingen. Hier blijft alleen "wie ben ik".
 */
export async function authRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/auth/me', async () => ({ ok: true, demo: Boolean(ctx.demo) }));
}
