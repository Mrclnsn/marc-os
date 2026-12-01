import "server-only";
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mediaItems, type MediaItem } from "@/db/schema";
import { today } from "./dates";
import { MEDIA_KINDS, MEDIA_STATUS } from "./media-shared";

export * from "./media-shared";

/*
 * Media en lezen (1 december): boeken, films, series, podcasts en artikelen met status, voortgang,
 * beoordeling en notities. Uitgelezen boeken tellen mee voor een doel (bron books_read).
 */

const optText = z.string().trim().max(4000).nullable().optional();
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

export const mediaInput = z.object({
  title: z.string().trim().min(1).max(300),
  kind: z.enum(Object.keys(MEDIA_KINDS) as [string, ...string[]]).optional(),
  creator: optText,
  status: z.enum(Object.keys(MEDIA_STATUS) as [string, ...string[]]).optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  startedAt: optDate,
  finishedAt: optDate,
  progress: z.number().int().min(0).max(100000).nullable().optional(),
  progressTotal: z.number().int().min(1).max(100000).nullable().optional(),
  recommendedBy: optText,
  url: optText,
  notes: optText,
});
export type MediaInput = z.infer<typeof mediaInput>;

const blank = (v: string | null | undefined) => (v == null ? v : v.trim() === "" ? null : v.trim());

/** Datums bijhouden bij een statuswissel: bezig zet de startdatum, klaar de einddatum (en voortgang op het totaal). */
function withStatusDates(cur: Partial<MediaItem> | null, next: Partial<MediaInput>): Partial<MediaInput> {
  const out = { ...next };
  const t = today();
  if (next.status && next.status !== cur?.status) {
    if (next.status === "busy" && !(next.startedAt ?? cur?.startedAt)) out.startedAt = t;
    if (next.status === "done") {
      if (!(next.finishedAt ?? cur?.finishedAt)) out.finishedAt = t;
      if (!(next.startedAt ?? cur?.startedAt)) out.startedAt = out.finishedAt ?? t;
      const total = next.progressTotal ?? cur?.progressTotal;
      if (total) out.progress = total;
    }
    if (next.status === "want") {
      out.startedAt = next.startedAt ?? null;
      out.finishedAt = null;
    }
  }
  return out;
}

export async function listMedia(opts: { status?: string; kind?: string } = {}) {
  const where = [opts.status ? eq(mediaItems.status, opts.status) : undefined, opts.kind ? eq(mediaItems.kind, opts.kind) : undefined].filter(Boolean);
  return db
    .select()
    .from(mediaItems)
    .where(where.length ? and(...where) : undefined)
    .orderBy(
      sql`case ${mediaItems.status} when 'busy' then 0 when 'want' then 1 when 'done' then 2 else 3 end`,
      desc(mediaItems.finishedAt),
      asc(mediaItems.sortOrder),
      desc(mediaItems.createdAt),
    );
}

export async function getMedia(id: string) {
  const [m] = await db.select().from(mediaItems).where(eq(mediaItems.id, id));
  return m ?? null;
}

/** Op id of (deel van de) titel, voor de assistent. */
export async function findMedia(ref: string): Promise<MediaItem> {
  if (/^[0-9a-f-]{36}$/i.test(ref)) {
    const m = await getMedia(ref);
    if (m) return m;
  }
  const rows = await db.select().from(mediaItems);
  const q = ref.trim().toLowerCase();
  const hit = rows.find((r) => r.title.toLowerCase() === q) ?? rows.find((r) => r.title.toLowerCase().includes(q));
  if (!hit) throw new Error(`Niets gevonden voor "${ref}".`);
  return hit;
}

export async function createMedia(input: MediaInput) {
  const v = mediaInput.parse(input);
  const values = withStatusDates(null, { ...v, creator: blank(v.creator), recommendedBy: blank(v.recommendedBy), url: blank(v.url), notes: blank(v.notes) });
  const [row] = await db.insert(mediaItems).values({ ...values, title: v.title }).returning();
  return row!;
}

export async function updateMedia(id: string, patch: Partial<MediaInput>) {
  const cur = await getMedia(id);
  if (!cur) throw new Error("Niet gevonden.");
  const v = mediaInput.partial().parse(patch);
  const values = withStatusDates(cur, v);
  // Voortgang bijwerken op iets dat nog op de lijst staat: dan ben je ermee bezig
  if (v.progress != null && v.progress > 0 && cur.status === "want" && !v.status) {
    values.status = "busy";
    values.startedAt ??= cur.startedAt ?? today();
  }
  for (const k of ["creator", "recommendedBy", "url", "notes"] as const) if (k in values) values[k] = blank(values[k]);
  const [row] = await db.update(mediaItems).set({ ...values, updatedAt: new Date() }).where(eq(mediaItems.id, id)).returning();
  return row!;
}

export async function deleteMedia(id: string) {
  await db.delete(mediaItems).where(eq(mediaItems.id, id));
}

/** Uitgelezen boeken (of andere soort) tussen twee datums, voor doelen en het overzicht. */
export async function finishedCount(from: string, to: string, kind = "book"): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(mediaItems)
    .where(and(eq(mediaItems.kind, kind), eq(mediaItems.status, "done"), gte(mediaItems.finishedAt, from), lte(mediaItems.finishedAt, to)));
  return r?.n ?? 0;
}

export async function mediaStats() {
  const t = today();
  const year = t.slice(0, 4);
  const rows = await db.select({ kind: mediaItems.kind, status: mediaItems.status, rating: mediaItems.rating, finishedAt: mediaItems.finishedAt, progressTotal: mediaItems.progressTotal }).from(mediaItems);
  const doneYear = rows.filter((r) => r.status === "done" && r.finishedAt?.startsWith(year));
  const rated = rows.filter((r) => r.rating != null);
  return {
    year,
    booksThisYear: doneYear.filter((r) => r.kind === "book").length,
    pagesThisYear: doneYear.filter((r) => r.kind === "book").reduce((n, r) => n + (r.progressTotal ?? 0), 0),
    watchedThisYear: doneYear.filter((r) => r.kind === "film" || r.kind === "series").length,
    busy: rows.filter((r) => r.status === "busy").length,
    want: rows.filter((r) => r.status === "want").length,
    avgRating: rated.length ? Math.round((rated.reduce((n, r) => n + r.rating!, 0) / rated.length) * 10) / 10 : null,
  };
}
