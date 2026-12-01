"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import * as data from "@/lib/data";
import { ATTACHMENT_MAX_TOTAL, type AttachmentOwner } from "@/lib/attachments-shared";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const OWNERS: AttachmentOwner[] = ["note", "task", "project", "source", "contract", "document"];

function refresh() {
  revalidatePath("/", "layout");
}

async function attempt(fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const message = await fn();
    refresh();
    return { ok: true, message: message ?? undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Er ging iets mis." };
  }
}

function filesOf(fd: FormData) {
  const files = fd.getAll("files").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > ATTACHMENT_MAX_TOTAL) throw new Error(`Samen te groot (meer dan ${Math.round(ATTACHMENT_MAX_TOTAL / 1024 / 1024)} MB). Sla ze in delen op.`);
  return files;
}

/**
 * Braindump (1 december): titel, optioneel tekst en bijlagen, in één keer naar de inbox.
 * Zonder tekst en bijlagen werkt het zoals altijd: één regel, enter.
 */
export async function captureFullAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireSession();
  return attempt(async () => {
    const title = String(fd.get("text") ?? "").trim();
    const body = String(fd.get("body") ?? "").trim();
    const files = filesOf(fd);
    if (!title && !body && !files.length) throw new Error("Typ iets of voeg een bestand toe.");
    // Alleen een bestand: de bestandsnaam wordt de titel
    const note = await data.capture(title || body.split("\n")[0] || files[0].name, { body: title ? body : body.split("\n").slice(1).join("\n") });
    await data.addAttachmentsFromForm("note", note.id, files);
    return files.length ? `In de inbox, met ${files.length === 1 ? "1 bijlage" : `${files.length} bijlagen`}` : "In de inbox";
  });
}

/** Inbox-item of notitie bijwerken: titel, tekst en eventueel bestanden erbij. */
export async function updateInboxItemAction(noteId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireSession();
  return attempt(async () => {
    const title = String(fd.get("title") ?? "").trim();
    if (!title) throw new Error("Geef het een titel.");
    const files = filesOf(fd);
    await data.updateNote(noteId, { title: title.slice(0, 200), body: String(fd.get("body") ?? "").trim() || null });
    await data.addAttachmentsFromForm("note", noteId, files);
    return "Opgeslagen";
  });
}

/** Bestanden toevoegen aan een notitie, taak, project of bron. */
export async function uploadAttachmentsAction(kind: AttachmentOwner, ownerId: string, _: ActionResult | null, fd: FormData): Promise<ActionResult> {
  await requireSession();
  return attempt(async () => {
    if (!OWNERS.includes(kind)) throw new Error("Onbekende plek voor een bijlage.");
    const files = filesOf(fd);
    if (!files.length) throw new Error("Kies eerst een bestand.");
    await data.addAttachmentsFromForm(kind, ownerId, files);
    return files.length === 1 ? "Bijlage toegevoegd" : `${files.length} bijlagen toegevoegd`;
  });
}

export async function deleteAttachmentAction(id: string) {
  await requireSession();
  await data.deleteAttachment(id);
  refresh();
}
