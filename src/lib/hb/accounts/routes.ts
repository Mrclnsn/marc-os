import { ledgerStart } from '../import/coverage';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { isoDate } from '../ledger/cache';
import { accountKinds } from './valuations';
import { AccountError, accountTransactions, getAccountView, listAccounts, setOpeningBalance } from './service';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const accountId = z.object({ id: z.string().regex(/^\d{1,12}$/) });
const cents = z.number().int().min(-1e12).max(1e12);

export async function accountRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const fail = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
    if (err instanceof AccountError) return reply.code(err.status).send({ error: err.message });
    throw err;
  };

  app.get('/api/accounts', async () => {
    const accounts = await listAccounts(ctx);
    const counted = accounts.filter((a) => a.active && a.includeNetWorth);
    const totalCents = counted.reduce((s, a) => s + (a.kind === 'asset' ? a.balanceCents : -Math.abs(a.balanceCents)), 0);
    return { today: isoDate(ctx.now()), ledgerStart: await ledgerStart(ctx), totalCents, accounts, kinds: await accountKinds(ctx) };
  });

  app.get('/api/accounts/:id', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    try {
      return await getAccountView(ctx, id);
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.get('/api/accounts/:id/transactions', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const q = z.object({ start: isoDay.optional(), end: isoDay.optional() }).parse(req.query);
    const today = isoDate(ctx.now());
    const end = q.end ?? today;
    const start = q.start ?? `${end.slice(0, 8)}01`;
    if (start > end) return reply.code(400).send({ error: 'Begindatum ligt na de einddatum.' });
    try {
      return await accountTransactions(ctx, id, start, end);
    } catch (err) {
      return fail(reply, err);
    }
  });

  const body = z.union([
    z.object({ date: isoDay, amountCents: cents }),
    z.object({ date: isoDay, bankCents: cents, bankDate: isoDay }),
  ]);

  app.put('/api/accounts/:id/opening-balance', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const b = body.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      return await setOpeningBalance(ctx, id, b.data);
    } catch (err) {
      return fail(reply, err);
    }
  });
}
