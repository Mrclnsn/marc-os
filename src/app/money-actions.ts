"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { monthsNeeded, monthsOf, periodOf, shiftMonth, staleMonths, syncMoneybird, type FinView } from "@/lib/moneybird";
import { today } from "@/lib/dates";

/* Geld (1 december): Moneybird nu bijwerken. */

export type SyncState = { ok: true; message: string } | { ok: false; error: string };

export async function syncMoneybirdAction(view: FinView, anchor: string): Promise<SyncState> {
  await requireSession();
  const cur = today().slice(0, 7);
  // De gekozen periode en de lopende en vorige maand altijd opnieuw, de rest van het overzicht als het ontbreekt
  const period = periodOf(view, anchor);
  const months = [...new Set([cur, shiftMonth(cur, -1), ...monthsOf(period), ...(await staleMonths(monthsNeeded(view, period)))])].filter((m) => m <= cur);
  const r = await syncMoneybird(months);
  revalidatePath("/geld");
  if (r.error) return { ok: false, error: r.error };
  return { ok: true, message: r.remaining ? `${r.fetched} maanden bijgewerkt; de rest volgt over een paar minuten.` : `${r.fetched} maanden bijgewerkt.` };
}
