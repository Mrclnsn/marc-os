/* Zonder "server-only": brain.ts (ook gebruikt door scripts) importeert dit. */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { attachments, contracts, documents, notes, projects, sources, tasks } from "@/db/schema";
import { ATTACHMENT_MAX_BYTES, cleanFilename, guessMime, type AttachmentOwner } from "./attachments-shared";

export * from "./attachments-shared";

/** Kolommen zonder de inhoud: lijsten lezen nooit `data`. */
const meta = {
  id: attachments.id,
  ownerKind: attachments.ownerKind,
  ownerId: attachments.ownerId,
  filename: attachments.filename,
  mime: attachments.mime,
  size: attachments.size,
  createdAt: attachments.createdAt,
};

export type AttachmentMeta = {
  id: string;
  ownerKind: AttachmentOwner;
  ownerId: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: Date;
};

export async function listAttachments(kind: AttachmentOwner, ownerId: string): Promise<AttachmentMeta[]> {
  return db.select(meta).from(attachments).where(and(eq(attachments.ownerKind, kind), eq(attachments.ownerId, ownerId))).orderBy(asc(attachments.createdAt));
}

/** Bijlagen van meerdere eigenaren in één keer (bijv. alle inbox-items), per eigenaar-id. */
export async function attachmentsFor(kind: AttachmentOwner, ownerIds: string[]): Promise<Map<string, AttachmentMeta[]>> {
  const out = new Map<string, AttachmentMeta[]>();
  if (!ownerIds.length) return out;
  const rows = await db.select(meta).from(attachments).where(and(eq(attachments.ownerKind, kind), inArray(attachments.ownerId, ownerIds))).orderBy(asc(attachments.createdAt));
  for (const r of rows) out.set(r.ownerId, [...(out.get(r.ownerId) ?? []), r]);
  return out;
}

export async function getAttachment(id: string) {
  const [row] = await db.select().from(attachments).where(eq(attachments.id, id));
  return row ?? null;
}

export async function addAttachment(kind: AttachmentOwner, ownerId: string, file: { name: string; type?: string; bytes: Buffer }) {
  if (!file.bytes.length) throw new Error(`"${file.name}" is leeg.`);
  if (file.bytes.length > ATTACHMENT_MAX_BYTES) throw new Error(`"${file.name}" is groter dan ${Math.round(ATTACHMENT_MAX_BYTES / 1024 / 1024)} MB.`);
  const filename = cleanFilename(file.name);
  const [row] = await db
    .insert(attachments)
    .values({ ownerKind: kind, ownerId, filename, mime: guessMime(filename, file.type), size: file.bytes.length, data: file.bytes })
    .returning(meta);
  return row;
}

/** Bestanden uit een formulier (veld "files"); lege velden (niets gekozen) worden overgeslagen. */
export async function addAttachmentsFromForm(kind: AttachmentOwner, ownerId: string, files: FormDataEntryValue[]) {
  const real = files.filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0);
  // Eerst alles controleren, dan pas opslaan: niet half
  for (const f of real) if (f.size > ATTACHMENT_MAX_BYTES) throw new Error(`"${f.name}" is groter dan ${Math.round(ATTACHMENT_MAX_BYTES / 1024 / 1024)} MB.`);
  const out = [];
  for (const f of real) out.push(await addAttachment(kind, ownerId, { name: f.name, type: f.type, bytes: Buffer.from(await f.arrayBuffer()) }));
  return out;
}

export async function deleteAttachment(id: string) {
  const [row] = await db.delete(attachments).where(eq(attachments.id, id)).returning(meta);
  return row ?? null;
}

export async function renameAttachment(id: string, name: string) {
  const [row] = await db.update(attachments).set({ filename: cleanFilename(name) }).where(eq(attachments.id, id)).returning(meta);
  return row ?? null;
}

/** Bijlagen naar een andere eigenaar (inbox-item wordt taak of bron). */
export async function moveAttachments(from: { kind: AttachmentOwner; id: string }, to: { kind: AttachmentOwner; id: string }) {
  await db
    .update(attachments)
    .set({ ownerKind: to.kind, ownerId: to.id })
    .where(and(eq(attachments.ownerKind, from.kind), eq(attachments.ownerId, from.id)));
}

export async function deleteAttachmentsOf(kind: AttachmentOwner, ownerId: string) {
  await db.delete(attachments).where(and(eq(attachments.ownerKind, kind), eq(attachments.ownerId, ownerId)));
}

/**
 * Bijlagen waarvan de eigenaar niet meer bestaat (bijv. weg via het verwijderen van een klant) opruimen.
 * Draait 's nachts mee met de second-brain-taak.
 */
export async function cleanupOrphanAttachments() {
  const res = await db.execute(sql`
    delete from ${attachments} a where
      (a.owner_kind = 'note' and not exists (select 1 from ${notes} n where n.id = a.owner_id)) or
      (a.owner_kind = 'task' and not exists (select 1 from ${tasks} t where t.id = a.owner_id)) or
      (a.owner_kind = 'project' and not exists (select 1 from ${projects} p where p.id = a.owner_id)) or
      (a.owner_kind = 'source' and not exists (select 1 from ${sources} s where s.id = a.owner_id)) or
      (a.owner_kind = 'contract' and not exists (select 1 from ${contracts} c where c.id = a.owner_id)) or
      (a.owner_kind = 'document' and not exists (select 1 from ${documents} d where d.id = a.owner_id))
    returning a.id`);
  return (res as unknown as { rows?: unknown[] }).rows?.length ?? (Array.isArray(res) ? res.length : 0);
}

/** Totale omvang, voor Instellingen (bijlagen tellen mee in elke back-up). */
export async function attachmentUsage() {
  const [r] = await db.select({ count: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${attachments.size}),0)::bigint` }).from(attachments);
  return { count: r?.count ?? 0, bytes: Number(r?.bytes ?? 0) };
}
