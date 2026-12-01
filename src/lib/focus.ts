import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";

/*
 * Focus (design v3, 1 december): een focusblok met een eindtijd. Zolang het loopt, worden pushmeldingen
 * vastgehouden (behalve systeemmeldingen) en daarna in één bericht samengevat.
 * Opgeslagen in settings.focus, dus geen migratie.
 */

export type HeldPush = { title: string; body: string; url?: string; kind?: string; at: string };
export type FocusState = { startedAt: string; until: string; taskId: string | null; blockTitle: string | null; held: HeldPush[] };

const KEY = "focus";

async function read(): Promise<FocusState | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  const v = row?.value as FocusState | null | undefined;
  return v && typeof v === "object" && v.until ? { ...v, held: Array.isArray(v.held) ? v.held : [] } : null;
}

async function write(v: FocusState | null) {
  if (!v) {
    await db.delete(settings).where(eq(settings.key, KEY));
    return;
  }
  await db
    .insert(settings)
    .values({ key: KEY, value: v })
    .onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: new Date() } });
}

export const isActive = (f: FocusState | null, now = Date.now()): boolean => !!f && new Date(f.until).getTime() > now;

/** Huidige focus (ook als hij net voorbij is, zodat vastgehouden meldingen nog vrijgegeven kunnen worden). */
export async function getFocus(): Promise<FocusState | null> {
  return read();
}

export async function startFocus(opts: { minutes: number; taskId?: string | null; blockTitle?: string | null }): Promise<FocusState> {
  const minutes = Math.max(5, Math.min(240, Math.round(opts.minutes)));
  const prev = await read();
  const now = new Date();
  const state: FocusState = {
    startedAt: now.toISOString(),
    until: new Date(now.getTime() + minutes * 60_000).toISOString(),
    taskId: opts.taskId ?? null,
    blockTitle: opts.blockTitle ?? null,
    // Nog niet vrijgegeven meldingen van een vorige focus blijven bewaard
    held: prev?.held ?? [],
  };
  await write(state);
  return state;
}

/** Stopt de focus en geeft de vastgehouden meldingen terug (de beller stuurt de samenvatting). */
export async function endFocus(): Promise<HeldPush[]> {
  const prev = await read();
  await write(null);
  return prev?.held ?? [];
}

export async function setFocusTask(taskId: string | null) {
  const prev = await read();
  if (prev) await write({ ...prev, taskId });
}

/** Houdt een melding vast als er focus loopt. Geeft true als hij is vastgehouden. */
export async function holdIfFocused(msg: Omit<HeldPush, "at">): Promise<boolean> {
  const f = await read();
  if (!f || !isActive(f)) return false;
  await write({ ...f, held: [...f.held, { ...msg, at: new Date().toISOString() }].slice(-30) });
  return true;
}

/** Focus voorbij maar nog meldingen vast: die moeten eruit. */
export async function takeExpiredHeld(): Promise<HeldPush[] | null> {
  const f = await read();
  if (!f || isActive(f) || !f.held.length) return null;
  await write(null);
  return f.held;
}
