"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createMedia, deleteMedia, updateMedia, type MediaInput } from "@/lib/media";

/* Server actions voor media en lezen (1 december). */

export type MediaResult = { ok: true; message?: string } | { ok: false; error: string };

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const int = (fd: FormData, k: string) => {
  const v = s(fd, k);
  return v == null ? null : Math.round(Number(v));
};

function refresh() {
  revalidatePath("/media", "layout");
}

async function attempt(fn: () => Promise<string | void>): Promise<MediaResult> {
  try {
    await requireSession();
    const message = await fn();
    refresh();
    return { ok: true, message: message || undefined };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg.startsWith("[") ? "Controleer de velden." : msg };
  }
}

export async function addMediaAction(_: MediaResult | null, fd: FormData): Promise<MediaResult> {
  return attempt(async () => {
    const title = s(fd, "title");
    if (!title) throw new Error("Geef een titel.");
    const m = await createMedia({ title, kind: s(fd, "kind") ?? "book", creator: s(fd, "creator"), status: s(fd, "status") ?? "want", progressTotal: int(fd, "progressTotal") });
    return `${m.title} staat erop.`;
  });
}

export async function saveMediaAction(id: string, _: MediaResult | null, fd: FormData): Promise<MediaResult> {
  return attempt(async () => {
    const patch: Partial<MediaInput> = {
      title: s(fd, "title") ?? undefined,
      kind: s(fd, "kind") ?? undefined,
      creator: s(fd, "creator"),
      status: s(fd, "status") ?? undefined,
      startedAt: s(fd, "startedAt"),
      finishedAt: s(fd, "finishedAt"),
      progress: int(fd, "progress"),
      progressTotal: int(fd, "progressTotal"),
      recommendedBy: s(fd, "recommendedBy"),
      url: s(fd, "url"),
      notes: s(fd, "notes"),
    };
    await updateMedia(id, patch);
    return "Opgeslagen";
  });
}

export async function setMediaStatusAction(id: string, status: string) {
  await requireSession();
  await updateMedia(id, { status });
  refresh();
}

export async function rateMediaAction(id: string, rating: number | null) {
  await requireSession();
  await updateMedia(id, { rating });
  refresh();
}

export async function setMediaProgressAction(id: string, progress: number) {
  await requireSession();
  await updateMedia(id, { progress: Math.max(0, Math.round(progress)) });
  refresh();
}

export async function deleteMediaAction(id: string) {
  await requireSession();
  await deleteMedia(id);
  refresh();
  redirect("/media");
}
