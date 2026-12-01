import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { clients, taskTemplates } from "@/db/schema";
import { createSubtasks, createTask } from "./data";

/*
 * Taaksjablonen (1 december): vaste stappen voor terugkerend werk.
 * In de titel worden {klant}, {maand} en {jaar} ingevuld bij gebruik.
 */

export const templateInput = z.object({
  name: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  area: z.enum(["zakelijk", "prive"]).optional(),
  priority: z.number().int().min(1).max(3).optional(),
  estimateMin: z.number().int().positive().nullable().optional(),
  notes: z.string().nullable().optional(),
  subtasks: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
});
export type TemplateInput = z.infer<typeof templateInput>;

export async function listTemplates() {
  return db.select().from(taskTemplates).orderBy(asc(taskTemplates.sortOrder), asc(taskTemplates.name));
}

async function resolve(ref: string) {
  const all = await listTemplates();
  const q = ref.trim().toLowerCase();
  const t = all.find((x) => x.id === ref) ?? all.find((x) => x.name.toLowerCase() === q) ?? all.find((x) => x.name.toLowerCase().includes(q));
  if (!t) throw new Error(`Sjabloon "${ref}" niet gevonden. Sjablonen: ${all.map((x) => x.name).join(", ") || "geen"}.`);
  return t;
}

export async function createTemplate(input: TemplateInput) {
  const d = templateInput.parse(input);
  const [row] = await db.insert(taskTemplates).values({ ...d, subtasks: d.subtasks ?? [] }).returning();
  return row!;
}

export async function updateTemplate(ref: string, patch: Partial<TemplateInput>) {
  const t = await resolve(ref);
  const d = templateInput.partial().parse(patch);
  const [row] = await db.update(taskTemplates).set({ ...d, updatedAt: new Date() }).where(eq(taskTemplates.id, t.id)).returning();
  return row!;
}

export async function deleteTemplate(ref: string) {
  const t = await resolve(ref);
  await db.delete(taskTemplates).where(eq(taskTemplates.id, t.id));
}

const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

/** Taak met subtaken uit een sjabloon. */
export async function applyTemplate(ref: string, opts: { planDate?: string | null; dueDate?: string | null; clientId?: string | null; projectId?: string | null } = {}) {
  const t = await resolve(ref);
  const date = opts.planDate ?? opts.dueDate ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
  const [client] = opts.clientId ? await db.select({ name: clients.name }).from(clients).where(eq(clients.id, opts.clientId)) : [];
  const fill = (s: string) =>
    s
      .replaceAll("{klant}", client?.name ?? "")
      .replaceAll("{maand}", MONTHS[Number(date.slice(5, 7)) - 1]!)
      .replaceAll("{jaar}", date.slice(0, 4))
      .replace(/\s+/g, " ")
      .trim();
  const task = await createTask({
    title: fill(t.title),
    area: opts.clientId ? "zakelijk" : (t.area as "zakelijk" | "prive"),
    priority: t.priority,
    estimateMin: t.estimateMin,
    notes: t.notes,
    planDate: opts.planDate ?? null,
    dueDate: opts.dueDate ?? null,
    clientId: opts.clientId ?? null,
    projectId: opts.projectId ?? null,
  });
  const subs = t.subtasks.length ? await createSubtasks(task.id, t.subtasks.map(fill)) : [];
  return { task, subtasks: subs, template: t };
}
