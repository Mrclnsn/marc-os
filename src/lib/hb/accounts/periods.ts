import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context';

/**
 * Opening and closing date per own account. An account without a known date counts as existing
 * (the behaviour before this table existed); the checklist asks for the date when the history
 * suggests the account started later.
 */

export interface AccountPeriod {
  accountId: string;
  iban: string | null;
  name: string | null;
  openedOn: string | null;
  closedOn: string | null;
}

export type YearPresence =
  /** Existed on 1 January and was not closed before the end of the year (or dates unknown). */
  | 'heel-jaar'
  /** Opened during the year: no balance on 1 January, so not in box 3. */
  | 'geopend'
  /** Existed on 1 January, closed during the year. Counts in box 3. */
  | 'opgeheven'
  /** Opened and closed within the year. */
  | 'kort'
  /** Did not exist in this year at all. */
  | 'niet';

export function presence(p: Pick<AccountPeriod, 'openedOn' | 'closedOn'> | undefined, year: number): YearPresence {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const opened = p?.openedOn ?? null;
  const closed = p?.closedOn ?? null;
  if ((opened && opened > end) || (closed && closed < start)) return 'niet';
  const lateStart = Boolean(opened && opened > start);
  const earlyEnd = Boolean(closed && closed < end);
  if (lateStart && earlyEnd) return 'kort';
  if (lateStart) return 'geopend';
  if (earlyEnd) return 'opgeheven';
  return 'heel-jaar';
}

/** Whether the account existed on the box 3 reference date (1 January). */
export const onFirstJanuary = (pr: YearPresence) => pr === 'heel-jaar' || pr === 'opgeheven';

const normIban = (iban: string | null | undefined) => (iban ? iban.replace(/\s+/g, '').toUpperCase() : null);

export async function accountPeriods(ctx: AppContext): Promise<AccountPeriod[]> {
  return (
    await ctx.db.prepare('SELECT account_id, iban, name, opened_on, closed_on FROM account_period ORDER BY account_id').all() as {
      account_id: string;
      iban: string | null;
      name: string | null;
      opened_on: string | null;
      closed_on: string | null;
    }[]
  ).map((r) => ({ accountId: r.account_id, iban: r.iban, name: r.name, openedOn: r.opened_on, closedOn: r.closed_on }));
}

export async function periodMap(ctx: AppContext): Promise<Record<string, AccountPeriod>> {
  return Object.fromEntries((await accountPeriods(ctx)).map((p) => [p.accountId, p]));
}

/** Period of an account by IBAN, or by name when there is no IBAN (history coverage has no Firefly id). */
export function findPeriod(periods: AccountPeriod[], iban: string | null | undefined, name: string | null | undefined): AccountPeriod | undefined {
  const i = normIban(iban);
  if (i) {
    const hit = periods.find((p) => normIban(p.iban) === i);
    if (hit) return hit;
  }
  const n = name?.trim().toLowerCase();
  return n ? periods.find((p) => p.name?.trim().toLowerCase() === n) : undefined;
}

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PeriodInput = z
  .object({
    openedOn: isoDay.nullable().default(null),
    closedOn: isoDay.nullable().default(null),
    iban: z.string().max(40).nullable().default(null),
    name: z.string().max(200).nullable().default(null),
  })
  .refine((p) => !p.openedOn || !p.closedOn || p.openedOn <= p.closedOn, { message: 'De rekening kan niet opgeheven zijn vóór de opening.' });

export async function setPeriod(ctx: AppContext, accountId: string, raw: unknown): Promise<AccountPeriod> {
  const p = PeriodInput.parse(raw);
  if (!p.openedOn && !p.closedOn) {
    await ctx.db.prepare('DELETE FROM account_period WHERE account_id = ?').run(accountId);
  } else {
    await ctx.db
      .prepare(
        `INSERT INTO account_period (account_id, iban, name, opened_on, closed_on) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET iban = COALESCE(excluded.iban, account_period.iban), name = COALESCE(excluded.name, account_period.name),
           opened_on = excluded.opened_on, closed_on = excluded.closed_on, updated_at = datetime('now')`,
      )
      .run(accountId, normIban(p.iban), p.name, p.openedOn, p.closedOn);
  }
  return { accountId, iban: normIban(p.iban), name: p.name, openedOn: p.openedOn, closedOn: p.closedOn };
}

/**
 * Hint per account: the first transaction the app has seen (history snapshot per year, or the ledger
 * start). Only a hint: the snapshot itself may start later than the account.
 */
export async function firstSeen(ctx: AppContext): Promise<{ iban: string | null; name: string; from: string }[]> {
  const rows = await ctx.db.prepare('SELECT accounts FROM history_import').all() as { accounts: string }[];
  const best = new Map<string, { iban: string | null; name: string; from: string }>();
  for (const r of rows) {
    for (const a of JSON.parse(r.accounts) as { iban?: string | null; name: string; from: string }[]) {
      const key = normIban(a.iban) ?? a.name.toLowerCase();
      const cur = best.get(key);
      if (!cur || a.from < cur.from) best.set(key, { iban: normIban(a.iban), name: a.name, from: a.from });
    }
  }
  return [...best.values()];
}

const accountId = z.object({ id: z.string().regex(/^\d{1,12}$/) });

export async function periodRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/accounts/periods', async () => ({ periods: await accountPeriods(ctx), firstSeen: await firstSeen(ctx) }));

  app.put('/api/accounts/:id/period', async (req, reply) => {
    const { id } = accountId.parse(req.params);
    const b = PeriodInput.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: b.error.issues[0]?.message ?? 'Ongeldige datum.' });
    return { ok: true, period: await setPeriod(ctx, id, b.data) };
  });
}
