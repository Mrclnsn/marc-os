import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { contracts, documents, type Contract, type DocumentRow } from "@/db/schema";
import { deleteAttachmentsOf, attachmentsFor } from "./attachments";
import { formatNear, today } from "./dates";
import { formatEuro } from "./money";
import {
  addMonths,
  cancelInfo,
  CANCEL_REMIND_DAYS,
  CONTRACT_KINDS,
  CONTRACT_PERIODS,
  daysUntil,
  DOC_KINDS,
  EXPIRY_REMIND_DAYS,
  monthlyCents,
  nextPayment,
  relDays,
  WARRANTY_REMIND_DAYS,
} from "./contracts-shared";

export * from "./contracts-shared";

/*
 * Vaste lasten en documenten (1 december): abonnementen, verzekeringen en andere vaste lasten met opzegdatum,
 * en documenten (bonnen met garantie, polissen, paspoort) met het bestand als bijlage.
 * Herinneringen gaan mee met de pushmelding van 09:00 (deadlines).
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Gebruik YYYY-MM-DD");
const optDate = isoDate.nullable().optional();
const optText = z.string().trim().max(2000).nullable().optional();

export const contractInput = z.object({
  name: z.string().trim().min(1).max(200),
  provider: optText,
  kind: z.enum(Object.keys(CONTRACT_KINDS) as [string, ...string[]]).optional(),
  area: z.enum(["prive", "zakelijk"]).optional(),
  amountCents: z.number().int().min(0).max(100_000_000),
  period: z.enum(Object.keys(CONTRACT_PERIODS) as [string, ...string[]]).optional(),
  nextDate: optDate,
  startDate: optDate,
  endDate: optDate,
  noticeDays: z.number().int().min(0).max(730).optional(),
  autoRenew: z.boolean().optional(),
  renewMonths: z.number().int().min(1).max(60).optional(),
  status: z.enum(["active", "cancelled", "ended"]).optional(),
  cancelledAt: optDate,
  url: optText,
  notes: optText,
});
export type ContractInput = z.infer<typeof contractInput>;

export const documentInput = z.object({
  title: z.string().trim().min(1).max(200),
  kind: z.enum(Object.keys(DOC_KINDS) as [string, ...string[]]).optional(),
  area: z.enum(["prive", "zakelijk"]).optional(),
  shop: optText,
  purchaseDate: optDate,
  priceCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  warrantyUntil: optDate,
  /** Garantie in jaren vanaf de aankoopdatum, als warrantyUntil ontbreekt */
  warrantyYears: z.number().min(0).max(30).optional(),
  expiresAt: optDate,
  contractId: z.string().uuid().nullable().optional(),
  notes: optText,
});
export type DocumentInput = z.infer<typeof documentInput>;

/* ---------------- Vaste lasten ---------------- */

export type ContractView = Contract & {
  monthlyCents: number;
  nextPay: string | null;
  termEnd: string | null;
  cancelBy: string | null;
  flexible: boolean;
  endsItself: boolean;
  /** Dagen tot de opzegdatum (alleen als er een harde datum is) */
  cancelInDays: number | null;
};

function view(c: Contract, t: string): ContractView {
  const info = cancelInfo(c, t);
  return {
    ...c,
    monthlyCents: monthlyCents(c.amountCents, c.period),
    nextPay: c.status === "active" ? nextPayment(c.nextDate, c.period, t) : null,
    ...info,
    cancelInDays: info.cancelBy ? daysUntil(t, info.cancelBy) : null,
  };
}

export async function listContracts(opts: { status?: "active" | "all" } = {}): Promise<ContractView[]> {
  const t = today();
  const rows = await db.select().from(contracts).orderBy(asc(contracts.name));
  return rows.filter((c) => opts.status === "all" || c.status === "active").map((c) => view(c, t));
}

export async function getContract(id: string) {
  const [c] = await db.select().from(contracts).where(eq(contracts.id, id));
  if (!c) return null;
  const docs = await db.select().from(documents).where(eq(documents.contractId, id)).orderBy(asc(documents.title));
  return { ...view(c, today()), documents: docs };
}

const clean = (v: string | null | undefined) => (v == null ? v : v.trim() === "" ? null : v.trim());

export async function saveContract(input: ContractInput & { id?: string }) {
  const { id, ...rest } = input;
  const v = contractInput.parse(rest);
  const values = {
    ...v,
    provider: clean(v.provider),
    url: clean(v.url),
    notes: clean(v.notes),
    cancelledAt: v.status === "cancelled" ? (v.cancelledAt ?? today()) : v.status ? null : v.cancelledAt,
  };
  if (id) {
    const [row] = await db.update(contracts).set({ ...values, updatedAt: new Date() }).where(eq(contracts.id, id)).returning();
    if (!row) throw new Error("Vaste last niet gevonden.");
    return view(row, today());
  }
  const [row] = await db.insert(contracts).values(values).returning();
  return view(row!, today());
}

/** Alleen de velden die meekomen bijwerken (voor de assistent). */
export async function patchContract(id: string, patch: Partial<ContractInput>) {
  const [cur] = await db.select().from(contracts).where(eq(contracts.id, id));
  if (!cur) throw new Error("Vaste last niet gevonden.");
  const merged: ContractInput = {
    name: cur.name,
    provider: cur.provider,
    kind: cur.kind,
    area: cur.area,
    amountCents: cur.amountCents,
    period: cur.period,
    nextDate: cur.nextDate,
    startDate: cur.startDate,
    endDate: cur.endDate,
    noticeDays: cur.noticeDays,
    autoRenew: cur.autoRenew,
    renewMonths: cur.renewMonths,
    cancelledAt: cur.cancelledAt,
    url: cur.url,
    notes: cur.notes,
    ...patch,
    status: patch.status ?? (cur.status as ContractInput["status"]),
  };
  if (!patch.status) merged.cancelledAt = cur.cancelledAt;
  return saveContract({ ...merged, id });
}

export async function deleteContract(id: string) {
  await deleteAttachmentsOf("contract", id);
  await db.delete(contracts).where(eq(contracts.id, id));
}

/** Een vaste last zoeken op id of (deel van de) naam, voor de assistent. */
export async function findContract(ref: string): Promise<Contract> {
  const rows = await db.select().from(contracts);
  const q = ref.trim().toLowerCase();
  const hit = rows.find((c) => c.id === ref) ?? rows.find((c) => c.name.toLowerCase() === q) ?? rows.find((c) => c.name.toLowerCase().includes(q) || c.provider?.toLowerCase().includes(q));
  if (!hit) throw new Error(`Geen vaste last gevonden voor "${ref}".`);
  return hit;
}

/* ---------------- Documenten ---------------- */

export type DocumentView = DocumentRow & { warrantyInDays: number | null; expiresInDays: number | null; files: number };

function docView(d: DocumentRow, t: string, files = 0): DocumentView {
  return {
    ...d,
    warrantyInDays: d.warrantyUntil ? daysUntil(t, d.warrantyUntil) : null,
    expiresInDays: d.expiresAt ? daysUntil(t, d.expiresAt) : null,
    files,
  };
}

export async function listDocuments(): Promise<DocumentView[]> {
  const t = today();
  const rows = await db.select().from(documents).orderBy(asc(documents.title));
  const files = await attachmentsFor("document", rows.map((r) => r.id));
  return rows.map((d) => docView(d, t, files.get(d.id)?.length ?? 0));
}

export async function getDocument(id: string) {
  const [d] = await db.select().from(documents).where(eq(documents.id, id));
  if (!d) return null;
  const [contract] = d.contractId ? await db.select({ id: contracts.id, name: contracts.name }).from(contracts).where(eq(contracts.id, d.contractId)) : [];
  return { ...docView(d, today()), contract: contract ?? null };
}

export async function saveDocument(input: DocumentInput & { id?: string }) {
  const { warrantyYears, ...rest } = documentInput.parse(input);
  const values = { ...rest, shop: clean(rest.shop), notes: clean(rest.notes) };
  if (!values.warrantyUntil && warrantyYears && values.purchaseDate) values.warrantyUntil = addMonths(values.purchaseDate, Math.round(warrantyYears * 12));
  const docId = input.id;
  if (docId) {
    const [row] = await db.update(documents).set({ ...values, updatedAt: new Date() }).where(eq(documents.id, docId)).returning();
    if (!row) throw new Error("Document niet gevonden.");
    return docView(row, today());
  }
  const [row] = await db.insert(documents).values(values).returning();
  return docView(row!, today());
}

export async function patchDocument(id: string, patch: Partial<DocumentInput>) {
  const [cur] = await db.select().from(documents).where(eq(documents.id, id));
  if (!cur) throw new Error("Document niet gevonden.");
  const base: DocumentInput = {
    title: cur.title,
    kind: cur.kind,
    area: cur.area,
    shop: cur.shop,
    purchaseDate: cur.purchaseDate,
    priceCents: cur.priceCents,
    warrantyUntil: cur.warrantyUntil,
    expiresAt: cur.expiresAt,
    contractId: cur.contractId,
    notes: cur.notes,
  };
  return saveDocument({ ...base, ...patch, id });
}

export async function deleteDocument(id: string) {
  await deleteAttachmentsOf("document", id);
  await db.delete(documents).where(eq(documents.id, id));
}

/* ---------------- Overzicht ---------------- */

export async function fixedCostsOverview(horizonDays = 60) {
  const t = today();
  const [all, docs] = await Promise.all([listContracts({ status: "all" }), listDocuments()]);
  const active = all.filter((c) => c.status === "active");
  const sum = (xs: ContractView[]) => xs.reduce((n, c) => n + c.monthlyCents, 0);
  const byKind = Object.entries(CONTRACT_KINDS)
    .map(([k, label]) => ({ kind: k, label, monthlyCents: sum(active.filter((c) => c.kind === k)), count: active.filter((c) => c.kind === k).length }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.monthlyCents - a.monthlyCents);
  const prive = sum(active.filter((c) => c.area === "prive"));
  const zakelijk = sum(active.filter((c) => c.area === "zakelijk"));
  const end = addMonths(t, 1);
  const payments = active
    .filter((c) => c.nextPay && c.nextPay <= end)
    .sort((a, b) => a.nextPay!.localeCompare(b.nextPay!))
    .map((c) => ({ id: c.id, name: c.name, date: c.nextPay!, amountCents: c.amountCents }));
  const cancelSoon = active.filter((c) => c.cancelInDays != null && c.cancelInDays <= horizonDays).sort((a, b) => a.cancelInDays! - b.cancelInDays!);
  const warrantySoon = docs.filter((d) => d.warrantyInDays != null && d.warrantyInDays >= 0 && d.warrantyInDays <= horizonDays).sort((a, b) => a.warrantyInDays! - b.warrantyInDays!);
  const expiringSoon = docs.filter((d) => d.expiresInDays != null && d.expiresInDays <= 120).sort((a, b) => a.expiresInDays! - b.expiresInDays!);
  return {
    monthlyCents: prive + zakelijk,
    yearlyCents: (prive + zakelijk) * 12,
    prive,
    zakelijk,
    activeCount: active.length,
    byKind,
    payments,
    paymentsCents: payments.reduce((n, p) => n + p.amountCents, 0),
    cancelSoon,
    warrantySoon,
    expiringSoon,
  };
}

/* ---------------- Herinneringen (cron 09:00) ---------------- */

export type ReminderMessage = { title: string; body: string; url: string; tag: string };

export async function contractReminderMessages(): Promise<ReminderMessage[]> {
  const [all, docs] = await Promise.all([listContracts(), listDocuments()]);
  const out: ReminderMessage[] = [];
  for (const c of all) {
    if (c.cancelInDays == null || !CANCEL_REMIND_DAYS.includes(c.cancelInDays)) continue;
    out.push({
      title: c.cancelInDays === 0 ? `Vandaag opzeggen: ${c.name}` : `Opzeggen ${relDays(c.cancelInDays)}: ${c.name}`,
      body: `Anders loopt het door na ${formatNear(c.termEnd)}. ${formatEuro(c.amountCents)} ${CONTRACT_PERIODS[c.period as keyof typeof CONTRACT_PERIODS] ?? ""}. Nog nodig?`,
      url: `/vaste-lasten/${c.id}`,
      tag: `opzeggen-${c.id}`,
    });
  }
  for (const d of docs) {
    if (d.warrantyInDays != null && WARRANTY_REMIND_DAYS.includes(d.warrantyInDays)) {
      out.push({
        title: d.warrantyInDays === 0 ? `Garantie loopt vandaag af: ${d.title}` : `Garantie nog ${d.warrantyInDays} dagen: ${d.title}`,
        body: "Werkt alles nog? Meld een gebrek vóór die datum bij de winkel.",
        url: `/vaste-lasten/documenten/${d.id}`,
        tag: `garantie-${d.id}`,
      });
    }
    if (d.expiresInDays != null && EXPIRY_REMIND_DAYS.includes(d.expiresInDays)) {
      out.push({
        title: `${d.title} verloopt ${relDays(d.expiresInDays)}`,
        body: d.kind === "identity" ? "Maak op tijd een afspraak bij de gemeente." : "Tijd om te verlengen of te vervangen.",
        url: `/vaste-lasten/documenten/${d.id}`,
        tag: `verloopt-${d.id}`,
      });
    }
  }
  return out;
}
