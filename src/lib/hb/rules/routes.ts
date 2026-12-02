import { ledgerStart } from '../import/coverage';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { FireflyError } from '../firefly/client';
import type { FfRule } from '../firefly/types';
import { getLedger, getWholeLedger, invalidateLedger, isoDate } from '../ledger/cache';
import type { FlatTx } from '../ledger/flatten';
import { LOCAL_TRIGGERS, matchesTriggers, ruleGroupId } from '../review/service';

/**
 * Rule management (architecture, data flow 5): Firefly rules of all groups, shown and edited through the API.
 * Firefly applies the rules to new transactions; the app evaluates simple triggers locally for "test".
 */

const trigger = z.object({
  type: z.string().min(1).max(60),
  value: z.string().max(255),
  prohibited: z.boolean().optional(),
  active: z.boolean().optional(),
  stop_processing: z.boolean().optional(),
});
const action = z.object({ type: z.string().min(1).max(60), value: z.string().max(255).nullable(), active: z.boolean().optional(), stop_processing: z.boolean().optional() });
const ruleBody = z.object({
  title: z.string().trim().min(1).max(255),
  active: z.boolean().default(true),
  strict: z.boolean().default(true),
  stopProcessing: z.boolean().default(false),
  trigger: z.enum(['store-journal', 'update-journal']).default('store-journal'),
  triggers: z.array(trigger).min(1).max(20),
  actions: z.array(action).min(1).max(20),
  groupId: z.string().optional(),
});
type RuleBody = z.infer<typeof ruleBody>;

const toFirefly = (b: RuleBody, groupId: string): FfRule & { description?: string } => ({
  title: b.title,
  rule_group_id: groupId,
  trigger: b.trigger,
  active: b.active,
  strict: b.strict,
  stop_processing: b.stopProcessing,
  triggers: b.triggers.map((t) => ({ type: t.type, value: t.value, prohibited: t.prohibited ?? false, active: t.active ?? true, stop_processing: false })),
  actions: b.actions.map((a) => ({ type: a.type, value: a.value, active: a.active ?? true, stop_processing: false })),
});

export interface TestResult {
  count: number;
  changes: number;
  evaluable: boolean;
  /** Trigger types the app cannot evaluate (they still work in Firefly). */
  unknown: string[];
  examples: { date: string; counterparty: string | null; description: string; cents: number; category: string | null; newCategory: string | null }[];
}

export function testRule(txs: FlatTx[], triggers: { type: string; value: string; prohibited?: boolean; active?: boolean }[], actions: { type: string; value: string | null }[], strict: boolean): TestResult {
  const unknown = [...new Set(triggers.filter((t) => t.active !== false && !LOCAL_TRIGGERS.has(t.type)).map((t) => t.type))];
  const matches = unknown.length && strict ? [] : txs.filter((t) => matchesTriggers(t, triggers.filter((x) => LOCAL_TRIGGERS.has(x.type)), strict));
  const setCat = actions.find((a) => a.type === 'set_category')?.value ?? null;
  const changes = matches.filter((t) => setCat !== null && t.category !== setCat).length;
  return {
    count: matches.length,
    changes,
    evaluable: unknown.length === 0,
    unknown,
    examples: matches.slice(0, 8).map((t) => ({
      date: t.date,
      counterparty: t.counterparty,
      description: t.description,
      cents: t.cents,
      category: t.category,
      newCategory: setCat && setCat !== t.category ? setCat : null,
    })),
  };
}

export async function ruleRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const fail = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
    if (err instanceof FireflyError && err.status >= 400 && err.status < 500) {
      let msg = 'Firefly weigerde de regel.';
      try {
        const body = JSON.parse(err.body) as { message?: string; errors?: Record<string, string[]> };
        const first = body.errors ? Object.values(body.errors).flat()[0] : undefined;
        msg = `Firefly weigerde de regel: ${first ?? body.message ?? err.status}`;
      } catch {
        /* keep the generic text */
      }
      return reply.code(400).send({ error: msg });
    }
    throw err;
  };

  app.get('/api/rules', async () => {
    const [groups, rules] = await Promise.all([ctx.ff.listRuleGroups(), ctx.ff.listRules()]);
    const today = isoDate(ctx.now());
    const month = await getLedger(ctx, `${today.slice(0, 8)}01` < await ledgerStart(ctx) ? await ledgerStart(ctx) : `${today.slice(0, 8)}01`, today);
    const appGroup = await ruleGroupId(ctx).catch(() => null);
    return {
      appGroupId: appGroup,
      groups: groups.map((g) => ({ id: g.id, title: g.attributes.title, active: g.attributes.active })),
      rules: rules.map((r) => {
        const a = r.attributes;
        const evaluable = a.triggers.every((t) => t.active === false || LOCAL_TRIGGERS.has(t.type) || t.type === 'user_action');
        return {
          id: r.id,
          groupId: a.rule_group_id,
          title: a.title,
          active: a.active,
          strict: a.strict,
          stopProcessing: a.stop_processing,
          trigger: a.trigger,
          triggers: a.triggers.filter((t) => t.type !== 'user_action'),
          actions: a.actions,
          hitsThisMonth: evaluable ? month.filter((t) => matchesTriggers(t, a.triggers, a.strict)).length : null,
        };
      }),
    };
  });

  app.post('/api/rules', async (req, reply) => {
    const body = ruleBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Een regel heeft een naam, minstens één voorwaarde en één actie nodig.' });
    try {
      const groupId = body.data.groupId ?? (await ruleGroupId(ctx));
      const created = await ctx.ff.createRule({ ...toFirefly(body.data, groupId), description: 'Gemaakt in het huishoudboekje (regelbeheer).' });
      return { id: created.id };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.put('/api/rules/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    const body = ruleBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Een regel heeft een naam, minstens één voorwaarde en één actie nodig.' });
    try {
      const groupId = body.data.groupId ?? (await ruleGroupId(ctx));
      await ctx.ff.updateRule(id, toFirefly(body.data, groupId));
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.patch('/api/rules/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    const body = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      await ctx.ff.updateRule(id, { active: body.data.active });
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/api/rules/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    try {
      await ctx.ff.deleteRule(id);
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });

  /** Which existing transactions in the book would match (unsaved rule; evaluated in the app). */
  app.post('/api/rules/test', async (req, reply) => {
    const body = z
      .object({ triggers: z.array(trigger).min(1).max(20), actions: z.array(action).max(20).default([]), strict: z.boolean().default(true) })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Voeg minstens één voorwaarde toe.' });
    return testRule(await getWholeLedger(ctx), body.data.triggers, body.data.actions, body.data.strict);
  });

  /** Runs a stored rule in Firefly on a period of existing transactions. */
  app.post('/api/rules/:id/apply', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    const body = z.object({ start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(req.body);
    if (!body.success || body.data.start > body.data.end) return reply.code(400).send({ error: 'Kies een geldige periode.' });
    try {
      await ctx.ff.triggerRule(id, body.data.start, body.data.end);
      invalidateLedger();
      return { ok: true };
    } catch (err) {
      return fail(reply, err);
    }
  });
}
