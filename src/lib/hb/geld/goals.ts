import type { AppContext } from '../context';
import { isoDate } from '../ledger/cache';
import { toCents } from '../money';

/**
 * Spaardoelen (bouwplan 5.2): a goal reserves part of the balance of one savings account and can
 * never reserve more than is free on that account (vaste regel 5).
 * Needed per month = (target − reserved) / months to the end date.
 */

export class GoalError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Goal {
  id: number;
  name: string;
  accountId: string;
  accountName: string | null;
  targetCents: number;
  reservedCents: number;
  endDate: string | null;
  pct: number;
  /** Per month to reach the target by the end date; null without an end date or when reached. */
  perMonthCents: number | null;
  monthsLeft: number | null;
  reached: boolean;
  closedAt: string | null;
}

export interface GoalAccount {
  id: string;
  name: string;
  balanceCents: number;
  reservedCents: number;
  freeCents: number;
}

type Row = { id: number; name: string; account_id: string; target_cents: number; reserved_cents: number; end_date: string | null; closed_at: string | null };

export function monthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  return Math.max(0, (ty - fy) * 12 + (tm - fm) + (td >= fd ? 0 : -1));
}

export async function listGoals(ctx: AppContext): Promise<{ goals: Goal[]; accounts: GoalAccount[] }> {
  const rows = await ctx.db.prepare('SELECT * FROM savings_goal ORDER BY closed_at IS NOT NULL, id').all() as Row[];
  const assets = (await ctx.ff.listAccounts('asset')).filter((a) => a.attributes.active);
  const today = isoDate(ctx.now());
  const goals = rows.map((r): Goal => {
    const acc = assets.find((a) => a.id === r.account_id);
    const rest = Math.max(0, r.target_cents - r.reserved_cents);
    const monthsLeft = r.end_date ? monthsBetween(today, r.end_date) : null;
    return {
      id: r.id,
      name: r.name,
      accountId: r.account_id,
      accountName: acc?.attributes.name ?? null,
      targetCents: r.target_cents,
      reservedCents: r.reserved_cents,
      endDate: r.end_date,
      pct: Math.min(100, Math.round((r.reserved_cents / r.target_cents) * 100)),
      perMonthCents: rest === 0 || monthsLeft === null ? null : Math.ceil(rest / Math.max(1, monthsLeft)),
      monthsLeft,
      reached: rest === 0,
      closedAt: r.closed_at,
    };
  });
  const savings = assets.filter((a) => a.attributes.account_role === 'savingAsset' || rows.some((r) => r.account_id === a.id));
  const accounts = savings.map((a): GoalAccount => {
    const balanceCents = toCents(a.attributes.current_balance);
    const reservedCents = rows.filter((r) => r.account_id === a.id && !r.closed_at).reduce((t, r) => t + r.reserved_cents, 0);
    return { id: a.id, name: a.attributes.name, balanceCents, reservedCents, freeCents: balanceCents - reservedCents };
  });
  return { goals, accounts };
}

async function freeOn(ctx: AppContext, accountId: string, exceptGoal?: number): Promise<number> {
  const acc = await ctx.ff.getAccount(accountId).catch(() => null);
  if (!acc || acc.attributes.type !== 'asset') throw new GoalError(400, 'Kies een eigen rekening.');
  const reserved = (await ctx.db.prepare('SELECT COALESCE(SUM(reserved_cents), 0) AS t FROM savings_goal WHERE account_id = ? AND closed_at IS NULL AND id != ?').get(accountId, exceptGoal ?? -1) as { t: number }).t;
  return toCents(acc.attributes.current_balance) - reserved;
}

export async function createGoal(ctx: AppContext, g: { name: string; accountId: string; targetCents: number; reservedCents: number; endDate: string | null }): Promise<{ id: number }> {
  const free = await freeOn(ctx, g.accountId);
  if (g.reservedCents > free) throw new GoalError(409, `Op deze rekening is nog ${eur(Math.max(0, free))} vrij; meer kan het doel niet reserveren.`);
  if (g.endDate && g.endDate <= isoDate(ctx.now())) throw new GoalError(400, 'De einddatum moet in de toekomst liggen.');
  const r = await ctx.db.prepare('INSERT INTO savings_goal (name, account_id, target_cents, reserved_cents, end_date) VALUES (?, ?, ?, ?, ?)').run(g.name, g.accountId, g.targetCents, g.reservedCents, g.endDate);
  return { id: Number(r.lastInsertRowid) };
}

export async function updateGoal(ctx: AppContext, id: number, change: { name?: string; targetCents?: number; reservedCents?: number; endDate?: string | null; closed?: boolean }): Promise<void> {
  const cur = await ctx.db.prepare('SELECT * FROM savings_goal WHERE id = ?').get(id) as Row | undefined;
  if (!cur) throw new GoalError(404, 'Spaardoel niet gevonden.');
  if (change.reservedCents !== undefined && change.reservedCents > cur.reserved_cents) {
    const free = await freeOn(ctx, cur.account_id, id);
    if (change.reservedCents > free) throw new GoalError(409, `Op deze rekening is nog ${eur(Math.max(0, free - 0))} vrij voor dit doel.`);
  }
  await ctx.db
    .prepare('UPDATE savings_goal SET name = ?, target_cents = ?, reserved_cents = ?, end_date = ?, closed_at = ? WHERE id = ?')
    .run(
      change.name ?? cur.name,
      change.targetCents ?? cur.target_cents,
      change.reservedCents ?? cur.reserved_cents,
      change.endDate === undefined ? cur.end_date : change.endDate,
      change.closed === undefined ? cur.closed_at : change.closed ? new Date().toISOString() : null,
      id,
    );
}

export async function deleteGoal(ctx: AppContext, id: number): Promise<boolean> {
  return (await ctx.db.prepare('DELETE FROM savings_goal WHERE id = ?').run(id)).changes > 0;
}

const eur = (c: number) => `€ ${(c / 100).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
