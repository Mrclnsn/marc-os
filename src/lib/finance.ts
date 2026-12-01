import "server-only";
import { and, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { finAccounts, finTransactions, settings } from "@/db/schema";
import { addDaysIso, today } from "./dates";

/*
 * Privéfinanciën, fase 1 van het samenvoegen met het Huishoudboekje (1 december).
 * Het Huishoudboekje op de Mac (Firefly III met de bankimport) blijft de bron tot Marc OS alles kan.
 * scripts/firefly-mac.sh haalt elke ochtend rekeningen en transacties uit Firefly en stuurt de ruwe
 * Firefly-pagina's naar /api/finance/import; hier worden ze platgeslagen zoals het Huishoudboekje dat doet
 * (ledger/flatten.ts): bedrag vanuit Marc gezien, geld eruit negatief. Marc OS schrijft niets terug.
 */

/* ---------------- Firefly-formaat (alleen wat we gebruiken) ---------------- */

type FfSplit = {
  transaction_journal_id: string | number;
  type: string;
  date: string;
  amount: string;
  description: string;
  source_id?: string | null;
  source_name?: string | null;
  source_type?: string | null;
  destination_id?: string | null;
  destination_name?: string | null;
  destination_type?: string | null;
  category_name?: string | null;
  budget_name?: string | null;
  tags?: string[] | null;
};
type FfGroup = { id: string | number; attributes: { transactions: FfSplit[] } };
type FfAccount = {
  id: string | number;
  attributes: {
    name: string;
    type: string;
    account_role?: string | null;
    liability_type?: string | null;
    current_balance?: string | null;
    current_balance_date?: string | null;
    iban?: string | null;
    active?: boolean;
  };
};

const toCents = (s: string | number | null | undefined) => Math.round(Number(s ?? 0) * 100);
const BOOKKEEPING = new Set(["Initial balance account", "Reconciliation account", "initial-balance", "reconciliation"]);

export type FlatTx = {
  extId: string;
  groupId: string;
  date: string;
  type: string;
  description: string;
  accountExt: string | null;
  account: string | null;
  toAccount: string | null;
  counterparty: string | null;
  cents: number;
  category: string | null;
  budget: string | null;
  tags: string[];
};

/** Eén Firefly-split naar een boeking vanuit Marc gezien. */
export function flattenSplit(groupId: string, s: FfSplit): FlatTx {
  const amount = Math.abs(toCents(s.amount));
  const base = {
    extId: String(s.transaction_journal_id),
    groupId,
    date: s.date.slice(0, 10),
    type: s.type,
    description: s.description ?? "",
    category: s.category_name || null,
    budget: s.budget_name || null,
    tags: s.tags ?? [],
    toAccount: null as string | null,
  };
  if (s.type === "opening balance" || s.type === "reconciliation") {
    const ownIsDest = !BOOKKEEPING.has(s.destination_type ?? "");
    return {
      ...base,
      accountExt: (ownIsDest ? s.destination_id : s.source_id) ?? null,
      account: (ownIsDest ? s.destination_name : s.source_name) ?? null,
      counterparty: s.type === "opening balance" ? "Beginsaldo" : "Correctie",
      cents: ownIsDest ? amount : -amount,
    };
  }
  if (s.type === "deposit") {
    return { ...base, accountExt: s.destination_id ?? null, account: s.destination_name ?? null, counterparty: s.source_name ?? null, cents: amount };
  }
  if (s.type === "transfer") {
    return { ...base, accountExt: s.source_id ?? null, account: s.source_name ?? null, toAccount: s.destination_name ?? null, counterparty: s.destination_name ?? null, cents: -amount };
  }
  return { ...base, accountExt: s.source_id ?? null, account: s.source_name ?? null, counterparty: s.destination_name ?? null, cents: -amount };
}

/* ---------------- Import ---------------- */

export async function importAccounts(data: FfAccount[]) {
  let n = 0;
  for (const a of data) {
    const t = a.attributes;
    if (!t || (t.type !== "asset" && t.type !== "liabilities" && t.type !== "liability")) continue;
    const iban = (t.iban ?? "").replace(/\s/g, "");
    const values = {
      name: t.name,
      type: t.type === "asset" ? "asset" : "liabilities",
      role: t.account_role ?? t.liability_type ?? null,
      balanceCents: toCents(t.current_balance),
      balanceDate: t.current_balance_date ? t.current_balance_date.slice(0, 10) : today(),
      ibanTail: iban ? iban.slice(-4) : null,
      active: t.active !== false,
      updatedAt: new Date(),
    };
    await db
      .insert(finAccounts)
      .values({ source: "firefly", extId: String(a.id), ...values })
      .onConflictDoUpdate({ target: [finAccounts.source, finAccounts.extId], set: values });
    n++;
  }
  return n;
}

export async function importTransactions(groups: FfGroup[], runId: string) {
  const rows = groups.flatMap((g) => (g.attributes?.transactions ?? []).map((s) => flattenSplit(String(g.id), s)));
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => ({ source: "firefly", ...r, runId, updatedAt: new Date() }));
    await db
      .insert(finTransactions)
      .values(chunk)
      .onConflictDoUpdate({
        target: [finTransactions.source, finTransactions.extId],
        set: {
          groupId: sql`excluded.group_id`,
          date: sql`excluded.date`,
          type: sql`excluded.type`,
          description: sql`excluded.description`,
          accountExt: sql`excluded.account_ext`,
          account: sql`excluded.account`,
          toAccount: sql`excluded.to_account`,
          counterparty: sql`excluded.counterparty`,
          cents: sql`excluded.cents`,
          category: sql`excluded.category`,
          budget: sql`excluded.budget`,
          tags: sql`excluded.tags`,
          runId: sql`excluded.run_id`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }
  return rows.length;
}

/** Na de laatste pagina: boekingen in het venster die Firefly niet meer heeft, weghalen. */
export async function finishImport(runId: string, from: string, to: string, counts: { accounts?: number; transactions?: number }) {
  const removed = await db
    .delete(finTransactions)
    .where(and(gte(finTransactions.date, from), lte(finTransactions.date, to), or(isNull(finTransactions.runId), ne(finTransactions.runId, runId))))
    .returning({ id: finTransactions.id });
  const value = { at: new Date().toISOString(), from, to, runId, ...counts, removed: removed.length };
  await db.insert(settings).values({ key: "finance_sync", value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  return value;
}

export async function lastSync(): Promise<{ at: string; from: string; to: string; transactions?: number; removed?: number } | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, "finance_sync"));
  return (row?.value as { at: string; from: string; to: string } | undefined) ?? null;
}

/* ---------------- Overzicht ---------------- */

const monthStart = (m: string) => `${m}-01`;
const monthEnd = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};
export const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const monthFmt = new Intl.DateTimeFormat("nl-NL", { month: "long", year: "numeric", timeZone: "UTC" });
const monthShort = new Intl.DateTimeFormat("nl-NL", { month: "short", timeZone: "UTC" });
export const monthLabel = (m: string, short = false) => (short ? monthShort : monthFmt).format(new Date(`${m}-01T00:00:00Z`));

/** Telt mee als inkomen of uitgave: geen overboeking tussen eigen rekeningen, geen beginsaldo of correctie. */
const REAL = ["withdrawal", "deposit"];

export async function privateOverview(month: string) {
  const from = monthStart(month);
  const to = monthEnd(month);
  const histFrom = monthStart(shiftMonth(month, -5));
  const [accounts, monthTx, hist, sync, uncategorized] = await Promise.all([
    db.select().from(finAccounts).where(eq(finAccounts.active, true)),
    db
      .select()
      .from(finTransactions)
      .where(and(gte(finTransactions.date, from), lte(finTransactions.date, to)))
      .orderBy(desc(finTransactions.date), desc(finTransactions.extId)),
    db
      .select({
        month: sql<string>`to_char(${finTransactions.date}, 'YYYY-MM')`,
        income: sql<number>`coalesce(sum(case when ${finTransactions.cents} > 0 then ${finTransactions.cents} else 0 end), 0)::int`,
        expenses: sql<number>`coalesce(sum(case when ${finTransactions.cents} < 0 then -${finTransactions.cents} else 0 end), 0)::int`,
      })
      .from(finTransactions)
      .where(and(gte(finTransactions.date, histFrom), lte(finTransactions.date, to), inArray(finTransactions.type, REAL)))
      .groupBy(sql`to_char(${finTransactions.date}, 'YYYY-MM')`),
    lastSync(),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(finTransactions)
      .where(and(inArray(finTransactions.type, REAL), isNull(finTransactions.category), gte(finTransactions.date, addDaysIso(today(), -60)))),
  ]);
  const real = monthTx.filter((t) => REAL.includes(t.type));
  const income = real.filter((t) => t.cents > 0).reduce((n, t) => n + t.cents, 0);
  const expenses = real.filter((t) => t.cents < 0).reduce((n, t) => n - t.cents, 0);

  // Uitgaven per categorie, met het gemiddelde van de drie maanden ervoor
  const prevFrom = monthStart(shiftMonth(month, -3));
  const prevTo = monthEnd(shiftMonth(month, -1));
  const prevCats = await db
    .select({ category: finTransactions.category, cents: sql<number>`coalesce(sum(-${finTransactions.cents}), 0)::int` })
    .from(finTransactions)
    .where(and(gte(finTransactions.date, prevFrom), lte(finTransactions.date, prevTo), eq(finTransactions.type, "withdrawal")))
    .groupBy(finTransactions.category);
  const prevMap = new Map(prevCats.map((c) => [c.category ?? "Zonder categorie", c.cents / 3]));
  const cat = new Map<string, number>();
  for (const t of real) if (t.cents < 0) cat.set(t.category ?? "Zonder categorie", (cat.get(t.category ?? "Zonder categorie") ?? 0) - t.cents);
  const categories = [...cat]
    .map(([name, cents]) => ({ name, cents, avgPrev: Math.round(prevMap.get(name) ?? 0) }))
    .sort((a, b) => b.cents - a.cents);

  const histMap = new Map(hist.map((h) => [h.month, h]));
  const series = Array.from({ length: 6 }, (_, i) => {
    const m = shiftMonth(month, i - 5);
    const h = histMap.get(m);
    return { month: m, income: h?.income ?? 0, expenses: h?.expenses ?? 0 };
  });

  const assets = accounts.filter((a) => a.type === "asset");
  const debts = accounts.filter((a) => a.type === "liabilities");
  const assetCents = assets.reduce((n, a) => n + a.balanceCents, 0);
  // Firefly toont schulden als negatief saldo of als positief bedrag, afhankelijk van de richting
  const debtCents = debts.reduce((n, a) => n + Math.abs(a.balanceCents), 0);

  const counterparties = new Map<string, number>();
  for (const t of real) if (t.cents < 0 && t.counterparty) counterparties.set(t.counterparty, (counterparties.get(t.counterparty) ?? 0) - t.cents);

  return {
    month,
    hasData: accounts.length > 0 || !!sync,
    sync,
    income,
    expenses,
    saved: income - expenses,
    categories,
    series,
    accounts: [...assets.sort((a, b) => b.balanceCents - a.balanceCents), ...debts],
    assetCents,
    debtCents,
    netWorth: assetCents - debtCents,
    topCounterparties: [...counterparties].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, cents]) => ({ name, cents })),
    transactions: monthTx,
    uncategorized: uncategorized[0]?.n ?? 0,
  };
}
