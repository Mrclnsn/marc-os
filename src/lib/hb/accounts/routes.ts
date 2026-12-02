import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { ledgerStart } from '../import/coverage';
import { invalidateLedger } from '../ledger/cache';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';
import { isoDate } from '../ledger/cache';
import { accountKinds } from './valuations';
import { AccountError, accountTransactions, getAccountView, listAccounts, repairOpeningBalance, setOpeningBalance } from './service';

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

  /** Wat er meegaat als je deze rekening verwijdert (voor de bevestiging). */
  const removalInfo = async (id: string) => {
    const a = await ctx.ff.getAccount(id);
    const links = (await ctx.db.prepare('SELECT id, bank, config_file, account_ids FROM bank_connection').all() as { id: number; bank: string; config_file: string; account_ids: string }[])
      .filter((c) => (JSON.parse(c.account_ids) as string[]).map(String).includes(id));
    return { id, name: a.attributes.name, type: a.attributes.type, transactions: await ctx.ff.countAccountTransactions(id), links };
  };

  app.get('/api/accounts/:id/remove', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    try {
      const r = await removalInfo(id);
      return { name: r.name, transactions: r.transactions, bankLinks: r.links.map((l) => l.bank) };
    } catch (err) {
      if ((err as { status?: number }).status === 404) return reply.code(404).send({ error: 'Onbekende rekening.' });
      throw err;
    }
  });

  /** Koppelingen die alleen deze rekening importeren (een koppeling met meer rekeningen blijft buiten schot). */
  const onlyLinks = async (id: string) =>
    (await ctx.db.prepare('SELECT id, bank, config_file, account_ids FROM bank_connection').all() as { id: number; bank: string; config_file: string; account_ids: string }[])
      .filter((c) => {
        const ids = (JSON.parse(c.account_ids) as string[]).map(String);
        return ids.includes(id) && ids.every((x) => x === id);
      });
  const inDir = (file: string) => {
    const dir = ctx.config.IMPORTER_CONFIG_DIR;
    const full = join(dir, file);
    return full.startsWith(join(dir) + '/') ? full : null;
  };

  /**
   * Rekening (de)activeren. Uit: Firefly zet de rekening op niet actief, de boekingen blijven staan en
   * een bankkoppeling die alleen deze rekening importeert pauzeert (<bestand>.gepauzeerd).
   * Weer aan: de rekening is weer actief en een gepauzeerde koppeling loopt weer mee.
   */
  app.put('/api/accounts/:id/active', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const b = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Ongeldige invoer.' });
    let name: string;
    try {
      name = (await ctx.ff.getAccount(id)).attributes.name;
    } catch (err) {
      if ((err as { status?: number }).status === 404) return reply.code(404).send({ error: 'Onbekende rekening.' });
      throw err;
    }
    await ctx.ff.updateAccount(id, { name, active: b.data.active });
    let paused = 0;
    let resumed = 0;
    if (!b.data.active) {
      for (const l of await onlyLinks(id)) {
        const full = inDir(l.config_file);
        if (full && existsSync(full)) renameSync(full, `${full}.gepauzeerd`);
        await ctx.db.prepare('DELETE FROM bank_connection WHERE id = ?').run(l.id);
        paused++;
      }
    } else {
      const dir = ctx.config.IMPORTER_CONFIG_DIR;
      for (const sub of ['', 'manual/']) {
        const d = join(dir, sub);
        if (!existsSync(d)) continue;
        for (const f of readdirSync(d).filter((x) => x.endsWith('.json.gepauzeerd'))) {
          try {
            const cfg = JSON.parse(readFileSync(join(d, f), 'utf8')) as { accounts?: Record<string, unknown>; default_account?: unknown };
            const ids = [...Object.values(cfg.accounts ?? {}), ...(cfg.default_account != null ? [cfg.default_account] : [])].map(String);
            if (ids.includes(id)) {
              renameSync(join(d, f), join(d, f.replace(/\.gepauzeerd$/, '')));
              resumed++;
            }
          } catch {
            /* geen geldige instelling: laten liggen */
          }
        }
      }
    }
    invalidateLedger();
    return { ok: true, active: b.data.active, paused, resumed };
  });

  /**
   * Rekening verwijderen, met alle boekingen (Firefly verwijdert ze mee, ook overboekingen naar andere
   * rekeningen). Alleen eigen rekeningen en schulden, en alleen als de naam ter bevestiging klopt.
   * Een bankkoppeling die alleen deze rekening importeert gaat opzij; de gegevens van de app over deze
   * rekening (soort, periode, waarderingen, dekking, tegoed, spaardoelen) verdwijnen ook.
   */
  app.delete('/api/accounts/:id', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const b = z.object({ name: z.string() }).safeParse(req.body);
    let r: Awaited<ReturnType<typeof removalInfo>>;
    try {
      r = await removalInfo(id);
    } catch (err) {
      if ((err as { status?: number }).status === 404) return reply.code(404).send({ error: 'Onbekende rekening.' });
      throw err;
    }
    if (!['asset', 'liabilities', 'liability'].includes(r.type)) return reply.code(400).send({ error: 'Alleen eigen rekeningen en schulden kun je hier verwijderen.' });
    if (!b.success || b.data.name.trim() !== r.name.trim()) return reply.code(400).send({ error: 'Typ de naam van de rekening precies over om te bevestigen.' });

    await ctx.ff.deleteAccount(id);
    const dir = ctx.config.IMPORTER_CONFIG_DIR;
    const day = ctx.now().toISOString().slice(0, 10);
    for (const l of r.links) {
      const others = (JSON.parse(l.account_ids) as string[]).map(String).filter((x) => x !== id);
      if (others.length) continue; // de koppeling importeert ook andere rekeningen: laten staan
      const full = join(dir, l.config_file);
      if (full.startsWith(join(dir) + '/') && existsSync(full)) renameSync(full, `${full}.verwijderd-${day}`);
      await ctx.db.prepare('DELETE FROM bank_connection WHERE id = ?').run(l.id);
    }
    for (const t of ['account_kind', 'account_period', 'valuation', 'account_coverage', 'credit_meta', 'savings_goal'])
      await ctx.db.prepare(`DELETE FROM ${t} WHERE account_id = ?`).run(id);
    invalidateLedger();
    return { ok: true, transactions: r.transactions };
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

  /** Opening balance dated on or after transactions: move it before the first one. */
  app.post('/api/accounts/:id/opening-balance/repair', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    try {
      return await repairOpeningBalance(ctx, id);
    } catch (err) {
      return fail(reply, err);
    }
  });
}
