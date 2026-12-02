"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { deleteEntry, getEntry, saveEntry } from "@/lib/journal";

/* Dagboek (1 december). */

export type JournalResult = { ok: true; message?: string } | { ok: false; error: string };

export async function saveJournalAction(date: string, _: JournalResult | null, fd: FormData): Promise<JournalResult> {
  try {
    await requireSession();
    const num = (k: string) => {
      const v = Number(fd.get(k));
      return v >= 1 && v <= 5 ? v : null;
    };
    const str = (k: string) => String(fd.get(k) ?? "").trim() || null;
    await saveEntry({
      date,
      mood: num("mood"),
      energy: num("energy"),
      body: str("body"),
      gratitude: str("gratitude"),
      tags: (str("tags") ?? "").split(/[,\s]+/).map((x) => x.replace(/^#/, "").trim()).filter(Boolean),
    });
    revalidatePath("/dagboek");
    revalidatePath("/dag");
    return { ok: true, message: "Opgeslagen." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteJournalAction(date: string) {
  await requireSession();
  await deleteEntry(date);
  revalidatePath("/dagboek");
}

/** Alleen de stemming van vandaag zetten (Mijn dag: "Hoe begin je de dag?"); de rest van het dagboek blijft staan. */
export async function setMoodAction(date: string, mood: number) {
  await requireSession();
  const e = await getEntry(date);
  await saveEntry({
    date,
    mood: mood >= 1 && mood <= 5 ? mood : null,
    energy: e?.energy ?? null,
    body: e?.body ?? null,
    gratitude: e?.gratitude ?? null,
    tags: e?.tags ?? [],
  });
  revalidatePath("/dag");
  revalidatePath("/dagboek");
}
