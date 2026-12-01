"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { addAttachmentsFromForm } from "@/lib/attachments";
import { ATTACHMENT_MAX_TOTAL } from "@/lib/attachments-shared";
import { deleteContract, deleteDocument, patchContract, saveContract, saveDocument, type ContractInput, type DocumentInput } from "@/lib/contracts";
import { today } from "@/lib/dates";
import { parseEuro } from "@/lib/money";

/* Server actions voor vaste lasten en documenten (1 december). */

export type ContractResult = { ok: true; message?: string } | { ok: false; error: string };

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const n = (fd: FormData, k: string) => {
  const v = s(fd, k);
  return v == null ? undefined : Number(v.replace(",", "."));
};

async function attempt(fn: () => Promise<string | void>): Promise<ContractResult> {
  try {
    await requireSession();
    const message = await fn();
    revalidatePath("/vaste-lasten", "layout");
    revalidatePath("/");
    return { ok: true, message: message || undefined };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg.startsWith("[") ? "Controleer de velden: iets klopt niet." : msg };
  }
}

function contractFromForm(fd: FormData): ContractInput {
  const renew = s(fd, "renew") ?? "1";
  return {
    name: s(fd, "name") ?? "",
    provider: s(fd, "provider"),
    kind: s(fd, "kind") ?? "subscription",
    area: (s(fd, "area") as "prive" | "zakelijk" | null) ?? "prive",
    amountCents: parseEuro(s(fd, "amount")) ?? 0,
    period: s(fd, "period") ?? "month",
    nextDate: s(fd, "nextDate"),
    startDate: s(fd, "startDate"),
    endDate: s(fd, "endDate"),
    noticeDays: n(fd, "noticeDays") ?? 30,
    autoRenew: renew !== "0",
    renewMonths: renew === "0" ? 12 : Number(renew),
    url: s(fd, "url"),
    notes: s(fd, "notes"),
  };
}

export async function saveContractAction(id: string | null, _: ContractResult | null, fd: FormData): Promise<ContractResult> {
  return attempt(async () => {
    const input = contractFromForm(fd);
    if (!input.name) throw new Error("Geef het een naam.");
    if (id) {
      await patchContract(id, input);
      return "Opgeslagen";
    }
    const c = await saveContract(input);
    return `${c.name} staat erbij.`;
  });
}

export async function setContractStatusAction(id: string, status: "active" | "cancelled" | "ended") {
  await requireSession();
  await patchContract(id, { status, cancelledAt: status === "cancelled" ? today() : null });
  revalidatePath("/vaste-lasten", "layout");
}

export async function deleteContractAction(id: string) {
  await requireSession();
  await deleteContract(id);
  revalidatePath("/vaste-lasten", "layout");
  redirect("/vaste-lasten");
}

function documentFromForm(fd: FormData): DocumentInput {
  return {
    title: s(fd, "title") ?? "",
    kind: s(fd, "kind") ?? "warranty",
    area: (s(fd, "area") as "prive" | "zakelijk" | null) ?? "prive",
    shop: s(fd, "shop"),
    purchaseDate: s(fd, "purchaseDate"),
    priceCents: parseEuro(s(fd, "price")),
    warrantyUntil: s(fd, "warrantyUntil"),
    warrantyYears: n(fd, "warrantyYears"),
    expiresAt: s(fd, "expiresAt"),
    contractId: s(fd, "contractId"),
    notes: s(fd, "notes"),
  };
}

function filesOf(fd: FormData) {
  const files = fd.getAll("files").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f && f.size > 0);
  if (files.reduce((t, f) => t + f.size, 0) > ATTACHMENT_MAX_TOTAL) throw new Error(`Samen te groot (meer dan ${Math.round(ATTACHMENT_MAX_TOTAL / 1024 / 1024)} MB).`);
  return files;
}

export async function saveDocumentAction(id: string | null, _: ContractResult | null, fd: FormData): Promise<ContractResult> {
  return attempt(async () => {
    const input = documentFromForm(fd);
    const files = filesOf(fd);
    if (!input.title && files[0]) input.title = files[0].name.replace(/\.[^.]+$/, "");
    if (!input.title) throw new Error("Geef het een titel.");
    const d = await saveDocument({ ...input, id: id ?? undefined });
    if (files.length) await addAttachmentsFromForm("document", d.id, files);
    return id ? "Opgeslagen" : `${d.title} staat erbij${files.length ? ", met bestand" : ""}.`;
  });
}

export async function deleteDocumentAction(id: string) {
  await requireSession();
  await deleteDocument(id);
  revalidatePath("/vaste-lasten", "layout");
  redirect("/vaste-lasten?tab=documenten");
}
