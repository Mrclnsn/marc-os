import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';
import { addCredit, atmToCash, cashView, countCash, CreditError, ensureCash, listCredits, spend, topUp, updateCredit } from './credits';
import { createGoal, deleteGoal, GoalError, listGoals, updateGoal } from './goals';
import { listRecurring, monthlyCost, refreshRecurring, setRecurring } from './recurring';
import { closeClaim, createClaim, deleteClaim, linkPayment, listClaims, ReimburseError, unlinkPayment } from './reimburse';
import { splitTransaction, SplitError } from './split';
import { txLog } from './txlog';
import { addExtra, addLiability, deleteExtra, Extra, updateExtra, vermogen } from './vermogen';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const euros = z.number().positive().max(10_000_000);
const cents = (e: number) => Math.round(e * 100);
const idNum = z.object({ id: z.coerce.number().int().positive() });
const idStr = z.object({ id: z.string().regex(/^\d+$/) });

function known(reply: FastifyReply, err: unknown) {
  if (err instanceof GoalError || err instanceof ReimburseError || err instanceof CreditError || err instanceof SplitError) return reply.code(err.status).send({ error: err.message });
  throw err;
}

export type Level = 'overzicht' | 'volledig';
export const level = async (ctx: AppContext): Promise<Level> => (await getSetting(ctx.db, 'level') === 'overzicht' ? 'overzicht' : 'volledig');

/** Fase B (bouwplan 25-10): vaste lasten, spaardoelen, terug te vragen, tegoeden, kas, vermogen, splitsen, log. */
export async function geldRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // --- gebruiksniveau -------------------------------------------------------------------
  app.get('/api/settings/level', async () => ({ level: await level(ctx) }));
  app.put('/api/settings/level', async (req, reply) => {
    const b = z.object({ level: z.enum(['overzicht', 'volledig']) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Kies overzicht of volledig.' });
    await setSetting(ctx.db, 'level', b.data.level);
    return { level: b.data.level };
  });

  // --- vaste lasten ---------------------------------------------------------------------
  app.get('/api/recurring', async (req) => {
    const { refresh } = z.object({ refresh: z.coerce.boolean().default(true) }).parse(req.query);
    const list = refresh ? await refreshRecurring(ctx) : await listRecurring(ctx);
    return { items: list, monthlyCents: monthlyCost(list) };
  });
  app.put('/api/recurring/:key', async (req, reply) => {
    const { key } = z.object({ key: z.string().min(1).max(300) }).parse(req.params);
    const b = z.object({ status: z.enum(['voorstel', 'bevestigd', 'afgewezen']).optional(), category: z.string().max(255).nullable().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    return await setRecurring(ctx, key, b.data) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' });
  });

  // --- spaardoelen ----------------------------------------------------------------------
  app.get('/api/goals', async () => listGoals(ctx));
  app.post('/api/goals', async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(1).max(100), accountId: z.string().regex(/^\d+$/), target: euros, reserved: z.number().min(0).max(10_000_000).default(0), endDate: isoDay.nullable().default(null) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een naam, een rekening en een streefbedrag.' });
    try {
      return await createGoal(ctx, { name: b.data.name, accountId: b.data.accountId, targetCents: cents(b.data.target), reservedCents: cents(b.data.reserved), endDate: b.data.endDate });
    } catch (err) {
      return known(reply, err);
    }
  });
  app.put('/api/goals/:id', async (req, reply) => {
    const { id } = idNum.parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(100).optional(), target: euros.optional(), reserved: z.number().min(0).max(10_000_000).optional(), endDate: isoDay.nullable().optional(), closed: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      await updateGoal(ctx, id, { name: b.data.name, targetCents: b.data.target === undefined ? undefined : cents(b.data.target), reservedCents: b.data.reserved === undefined ? undefined : cents(b.data.reserved), endDate: b.data.endDate, closed: b.data.closed });
      return { ok: true };
    } catch (err) {
      return known(reply, err);
    }
  });
  app.delete('/api/goals/:id', async (req, reply) => (await deleteGoal(ctx, idNum.parse(req.params).id) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' })));

  // --- terug te vragen ------------------------------------------------------------------
  app.get('/api/claims', async () => listClaims(ctx));
  app.post('/api/claims', async (req, reply) => {
    const b = z.object({ groupId: z.number().int().positive(), journalId: z.number().int().positive(), party: z.string().trim().min(1).max(100), amount: euros.optional(), note: z.string().max(500).nullable().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef de uitgave en bij wie je het terugvraagt.' });
    try {
      return await createClaim(ctx, { ...b.data, amountCents: b.data.amount === undefined ? undefined : cents(b.data.amount) });
    } catch (err) {
      return known(reply, err);
    }
  });
  app.post('/api/claims/:id/payments', async (req, reply) => {
    const { id } = idNum.parse(req.params);
    const b = z.object({ groupId: z.number().int().positive(), journalId: z.number().int().positive(), amount: euros.optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Kies de ontvangst.' });
    try {
      await linkPayment(ctx, id, { ...b.data, amountCents: b.data.amount === undefined ? undefined : cents(b.data.amount) });
      return { ok: true };
    } catch (err) {
      return known(reply, err);
    }
  });
  app.delete('/api/claims/:id/payments/:journalId', async (req, reply) => {
    const p = z.object({ id: z.coerce.number().int().positive(), journalId: z.coerce.number().int().positive() }).parse(req.params);
    return await unlinkPayment(ctx, p.id, p.journalId) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' });
  });
  app.put('/api/claims/:id', async (req, reply) => {
    const { id } = idNum.parse(req.params);
    const b = z.object({ closed: z.boolean() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    return await closeClaim(ctx, id, b.data.closed) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' });
  });
  app.delete('/api/claims/:id', async (req, reply) => (await deleteClaim(ctx, idNum.parse(req.params).id) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' })));

  // --- tegoeden -------------------------------------------------------------------------
  app.get('/api/credits', async () => ({ credits: await listCredits(ctx) }));
  app.post('/api/credits', async (req, reply) => {
    const b = z.object({ issuer: z.string().trim().min(1).max(80), balance: z.number().min(0).max(100_000), expires: isoDay.nullable().default(null), last4: z.string().regex(/^\d{4}$/).nullable().default(null), note: z.string().max(300).nullable().default(null) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef de uitgever en het saldo. Alleen de laatste vier cijfers van het kaartnummer, nooit een pincode.' });
    try {
      return await addCredit(ctx, { issuer: b.data.issuer, balanceCents: cents(b.data.balance), expires: b.data.expires, last4: b.data.last4, note: b.data.note });
    } catch (err) {
      return known(reply, err);
    }
  });
  app.put('/api/credits/:id', async (req, reply) => {
    const { id } = idStr.parse(req.params);
    const b = z.object({ expires: isoDay.nullable().optional(), note: z.string().max(300).nullable().optional(), closed: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    return await updateCredit(ctx, id, b.data) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' });
  });
  const spendBody = z.object({ amount: euros, description: z.string().trim().min(1).max(200), category: z.string().max(255).nullable().default(null), date: isoDay.optional() });
  app.post('/api/credits/:id/spend', async (req, reply) => {
    const { id } = idStr.parse(req.params);
    const b = spendBody.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een bedrag en een omschrijving.' });
    try {
      return await spend(ctx, id, 'tegoed', { amountCents: cents(b.data.amount), description: b.data.description, category: b.data.category, date: b.data.date });
    } catch (err) {
      return known(reply, err);
    }
  });
  app.post('/api/credits/:id/topup', async (req, reply) => {
    const { id } = idStr.parse(req.params);
    const b = z.object({ amount: euros, fromAccountId: z.string().regex(/^\d+$/).nullable().default(null), date: isoDay.optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een bedrag.' });
    try {
      await topUp(ctx, id, { amountCents: cents(b.data.amount), fromAccountId: b.data.fromAccountId, date: b.data.date });
      return { ok: true };
    } catch (err) {
      return known(reply, err);
    }
  });

  // --- kas ------------------------------------------------------------------------------
  app.get('/api/cash', async () => cashView(ctx));
  app.post('/api/cash', async (req, reply) => {
    const b = z.object({ start: z.number().min(0).max(100_000).default(0) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Ongeldig startbedrag.' });
    return ensureCash(ctx, cents(b.data.start));
  });
  app.post('/api/cash/expense', async (req, reply) => {
    const b = spendBody.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een bedrag en een omschrijving.' });
    try {
      const v = await cashView(ctx);
      if (!v.account) return reply.code(409).send({ error: 'Maak eerst een kasrekening aan.' });
      return await spend(ctx, v.account.id, 'kas', { amountCents: cents(b.data.amount), description: b.data.description, category: b.data.category, date: b.data.date });
    } catch (err) {
      return known(reply, err);
    }
  });
  app.post('/api/cash/from-atm', async (req, reply) => {
    const b = z.object({ groupId: z.number().int().positive(), journalId: z.number().int().positive() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    try {
      await atmToCash(ctx, b.data.groupId, b.data.journalId);
      return { ok: true };
    } catch (err) {
      return known(reply, err);
    }
  });
  app.post('/api/cash/count', async (req, reply) => {
    const b = z.object({ counted: z.number().min(0).max(100_000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef het getelde bedrag.' });
    try {
      return await countCash(ctx, cents(b.data.counted));
    } catch (err) {
      return known(reply, err);
    }
  });

  // --- vermogen -------------------------------------------------------------------------
  app.get('/api/vermogen', async (req) => {
    const { months } = z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }).parse(req.query);
    return vermogen(ctx, months);
  });
  app.post('/api/vermogen/extra', async (req, reply) => {
    const b = Extra.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een naam, soort, bedrag en datum.' });
    return await addExtra(ctx, b.data);
  });
  app.put('/api/vermogen/extra/:id', async (req, reply) => {
    const { id } = idNum.parse(req.params);
    const b = Extra.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    return await updateExtra(ctx, id, b.data) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' });
  });
  app.delete('/api/vermogen/extra/:id', async (req, reply) => (await deleteExtra(ctx, idNum.parse(req.params).id) ? { ok: true } : reply.code(404).send({ error: 'Niet gevonden.' })));
  app.post('/api/vermogen/schulden', async (req, reply) => {
    const b = z.object({ naam: z.string().trim().min(1).max(100), soort: z.enum(['mortgage', 'loan', 'debt']), saldo: euros, rente: z.number().min(0).max(100).nullable().default(null), datum: isoDay }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef een naam, soort, saldo en datum.' });
    return addLiability(ctx, { naam: b.data.naam, soort: b.data.soort, saldoCents: cents(b.data.saldo), rente: b.data.rente, datum: b.data.datum });
  });

  // --- splitsen en wijzigingslog --------------------------------------------------------
  app.post('/api/transactions/:groupId/split', async (req, reply) => {
    const { groupId } = z.object({ groupId: z.coerce.number().int().positive() }).parse(req.params);
    const b = z.object({ parts: z.array(z.object({ amount: euros, category: z.string().max(255).nullable(), description: z.string().max(200).optional(), tag: z.string().max(50).nullable().optional() })).min(1).max(20) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Geef de delen met een bedrag.' });
    try {
      return await splitTransaction(ctx, groupId, b.data.parts.map((p) => ({ amountCents: cents(p.amount), category: p.category, description: p.description, tag: p.tag ?? null })));
    } catch (err) {
      return known(reply, err);
    }
  });
  app.get('/api/transactions/:groupId/log', async (req) => {
    const { groupId } = z.object({ groupId: z.coerce.number().int().positive() }).parse(req.params);
    return { log: await txLog(ctx, groupId) };
  });
}
