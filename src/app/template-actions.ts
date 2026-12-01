"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { parseDuration } from "@/lib/duration";
import { applyTemplate, createTemplate, deleteTemplate, updateTemplate } from "@/lib/templates";

/* Taaksjablonen (1 december). */

export type TemplateResult = { ok: true; message?: string } | { ok: false; error: string };

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};

function fromForm(fd: FormData) {
  const est = s(fd, "estimate");
  return {
    name: s(fd, "name") ?? "",
    title: s(fd, "title") ?? s(fd, "name") ?? "",
    area: (s(fd, "area") ?? "zakelijk") as "zakelijk" | "prive",
    estimateMin: est ? parseDuration(est) : null,
    notes: s(fd, "notes"),
    subtasks: (s(fd, "subtasks") ?? "").split("\n").map((x) => x.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean),
  };
}

async function attempt(fn: () => Promise<string | void>): Promise<TemplateResult> {
  try {
    await requireSession();
    const message = await fn();
    revalidatePath("/taken", "layout");
    revalidatePath("/");
    return { ok: true, message: message || undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveTemplateAction(id: string | null, _: TemplateResult | null, fd: FormData): Promise<TemplateResult> {
  return attempt(async () => {
    const d = fromForm(fd);
    if (id) await updateTemplate(id, d);
    else await createTemplate(d);
    return id ? "Opgeslagen." : `Sjabloon "${d.name}" staat klaar.`;
  });
}

export async function deleteTemplateAction(id: string) {
  return attempt(() => deleteTemplate(id));
}

export async function applyTemplateAction(id: string, _: TemplateResult | null, fd: FormData): Promise<TemplateResult> {
  return attempt(async () => {
    const r = await applyTemplate(id, { planDate: s(fd, "planDate"), clientId: s(fd, "clientId"), projectId: s(fd, "projectId") });
    return `"${r.task.title}" aangemaakt${r.subtasks.length ? ` met ${r.subtasks.length} subtaken` : ""}.`;
  });
}
