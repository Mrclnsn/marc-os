import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { FireflyError } from '../firefly/client';
import { budgetMonth, budgetYear, monthBounds, setBudgetYear, setFixed } from './service';

const ym = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export async function budgetRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/budgets', async (req) => {
    const { month } = z.object({ month: ym.optional() }).parse(req.query);
    return budgetMonth(ctx, month);
  });

  app.get('/api/budgets/year', async (req) => {
    const { year } = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }).parse(req.query);
    return budgetYear(ctx, year ?? ctx.now().getFullYear());
  });

  app.put('/api/budgets/:id/year', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    const b = z.object({ year: z.number().int().min(2000).max(2100), amount: z.number().positive().max(10_000_000).nullable() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een jaar en een bedrag (of leeg).' });
    await setBudgetYear(ctx, id, b.data.year, b.data.amount === null ? null : Math.round(b.data.amount * 100));
    return { ok: true };
  });

  const body = z.object({
    name: z.string().trim().min(1).max(100),
    /** Monthly amount in euros. */
    amount: z.number().positive().max(1_000_000),
    fixed: z.boolean().default(false),
  });

  /** New budget: a Firefly budget with a monthly auto-budget (reset), so Firefly's cron creates each month's limit. */
  app.post('/api/budgets', async (req, reply) => {
    const b = body.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een naam en een maandbedrag.' });
    try {
      const created = await ctx.ff.createBudget({
        name: b.data.name,
        active: true,
        auto_budget_type: 'reset',
        auto_budget_amount: b.data.amount.toFixed(2),
        auto_budget_period: 'monthly',
      });
      await setFixed(ctx, created.id, b.data.fixed);
      return { id: created.id };
    } catch (err) {
      if (err instanceof FireflyError && err.status === 422) return reply.code(400).send({ error: 'Firefly weigerde het budget (bestaat de naam al?).' });
      throw err;
    }
  });

  /** Change the monthly amount (from this month on) and/or the "vaste lasten" flag. */
  app.put('/api/budgets/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    const b = z.object({ amount: z.number().positive().max(1_000_000).optional(), fixed: z.boolean().optional(), month: ym.optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    if (b.data.fixed !== undefined) await setFixed(ctx, id, b.data.fixed);
    if (b.data.amount !== undefined) {
      const amount = b.data.amount.toFixed(2);
      await ctx.ff.updateBudget(id, { auto_budget_type: 'reset', auto_budget_amount: amount, auto_budget_period: 'monthly' });
      // Also this month's limit, so the change shows now and not only from next month.
      const month = b.data.month ?? (await budgetMonth(ctx)).month;
      const { start, end } = monthBounds(month);
      const limits = await ctx.ff.listBudgetLimits(id, start, end);
      const lim = limits.find((l) => l.attributes.start.slice(0, 10) <= start && l.attributes.end.slice(0, 10) >= end);
      if (lim) await ctx.ff.updateBudgetLimit(id, lim.id, { start, end, amount });
      else await ctx.ff.createBudgetLimit(id, { start, end, amount });
    }
    return { ok: true };
  });
}
