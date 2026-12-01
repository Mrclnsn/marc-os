import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, lte, ne, or, sql, gte } from "drizzle-orm";
import { z } from "zod";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { clientContacts, clientDocuments, clients, goals, notes, projectMilestones, projects, reviews, tasks, websites, type ProjectMilestone, type Task } from "@/db/schema";
import { addDaysIso, nextOccurrence, today, type Recurrence } from "./dates";
import { listAgreements, listInstallments, markProjectDelivered } from "./agreements";
import { onTaskCompleted, onTaskReopened } from "./filings";
import { deleteLinksFrom, syncLinks } from "./brain";
import { queueIndex, queueRemove } from "./search";
import { deleteAttachmentsOf, moveAttachments } from "./attachments";

export * from "./agreements";
export * from "./time";
export * from "./pipeline";
export * from "./filings";
export * from "./brain";
export * from "./rhythm";
export * from "./habits";
export * from "./health";
export * from "./goals";
export * from "./learning";
export * from "./training";
export * from "./attachments";
export { searchKnowledge, searchStatus, syncEmbeddings, type SearchHit, type SearchResult } from "./search";

/* ------------------------------------------------------------------ */
/* Invoerschema's (gedeeld door formulieren en de MCP-server)          */
/* ------------------------------------------------------------------ */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Gebruik YYYY-MM-DD");
const optDate = isoDate.nullable().optional();
const optId = z.string().uuid().nullable().optional();
const optText = z.string().nullable().optional();

export const areaSchema = z.enum(["zakelijk", "prive"]);
export const taskStatusSchema = z.enum(["todo", "doing", "waiting", "done"]);
export const recurrenceSchema = z.enum(["none", "daily", "weekdays", "weekly", "monthly", "quarterly", "yearly"]);
export const projectStatusSchema = z.enum(["idea", "planned", "active", "waiting", "done", "archived"]);
export const clientStatusSchema = z.enum(["lead", "active", "on_hold", "past"]);
export const dpaStatusSchema = z.enum(["not_applicable", "needed", "sent", "signed"]);
export const documentKindSchema = z.enum(["quote", "agreement", "dpa", "other"]);
export const noteTypeSchema = z.enum(["inbox", "note", "meeting", "call", "email", "decision", "info", "idea"]);
export const reviewKindSchema = z.enum(["day", "week", "month"]);

export const taskInput = z.object({
  title: z.string().min(1),
  area: areaSchema.optional(),
  clientId: optId,
  projectId: optId,
  status: taskStatusSchema.optional(),
  planDate: optDate,
  dueDate: optDate,
  priority: z.number().int().min(1).max(3).optional(),
  estimateMin: z.number().int().positive().nullable().optional(),
  planBlockId: optId,
  planTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Tijd als HH:mm").nullable().optional(),
  recurrence: recurrenceSchema.optional(),
  notes: optText,
  /** Stap in het leerplan van een leeronderwerp (gesprek 10) */
  learningId: optId,
  /** Hoofdtaak: maakt hier een subtaak van (één niveau diep) */
  parentId: optId,
  /** Draagt direct bij aan dit doel */
  goalId: optId,
  /** Wachten op (1 december): op wie of wat; sinds wordt vanzelf gezet */
  waitingFor: optText,
  waitingSince: optDate,
});
export type TaskInput = z.infer<typeof taskInput>;

export const projectInput = z.object({
  name: z.string().min(1),
  area: areaSchema.optional(),
  clientId: optId,
  status: projectStatusSchema.optional(),
  startDate: optDate,
  dueDate: optDate,
  description: optText,
  /** Draagt bij aan dit doel */
  goalId: optId,
});
export type ProjectInput = z.infer<typeof projectInput>;

export const clientInput = z.object({
  name: z.string().min(1),
  legalForm: optText,
  status: clientStatusSchema.optional(),
  clientSince: optDate,
  source: optText,
  kvkNumber: optText,
  vatNumber: optText,
  address: optText,
  postcode: optText,
  city: optText,
  country: z.string().min(2).optional(),
  invoiceAddress: optText,
  invoicePostcode: optText,
  invoiceCity: optText,
  invoiceCountry: optText,
  invoiceEmail: optText,
  paymentTermDays: z.number().int().min(0).max(365).optional(),
  moneybirdContactId: optText,
  dpaStatus: dpaStatusSchema.optional(),
  dpaDate: optDate,
  personalData: optText,
  vaultRef: optText,
  tags: z.array(z.string().min(1)).optional(),
  info: optText,
});
export type ClientInput = z.infer<typeof clientInput>;

export const contactInput = z.object({
  clientId: z.string().uuid(),
  name: z.string().min(1),
  role: optText,
  email: optText,
  phone: optText,
  isPrimary: z.boolean().optional(),
  notes: optText,
});
export type ContactInput = z.infer<typeof contactInput>;

export const websiteInput = z.object({
  clientId: z.string().uuid(),
  domain: z.string().min(1),
  registrar: optText,
  domainExpiresAt: optDate,
  hostingLocation: optText,
  cms: optText,
  liveDate: optDate,
  hostingByUs: z.boolean().optional(),
  maintenanceByUs: z.boolean().optional(),
  notes: optText,
});
export type WebsiteInput = z.infer<typeof websiteInput>;

export const documentInput = z.object({
  clientId: z.string().uuid(),
  kind: documentKindSchema.optional(),
  title: z.string().min(1),
  url: optText,
  docDate: optDate,
  notes: optText,
});
export type DocumentInput = z.infer<typeof documentInput>;

/** Tags netjes maken: getrimd, kleine letters, uniek. */
export function cleanTags(tags: string[] | string | null | undefined): string[] {
  const list = Array.isArray(tags) ? tags : (tags ?? "").split(",");
  return [...new Set(list.map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

/** Domein zonder protocol, www-voorvoegsel en pad. */
export function cleanDomain(input: string): string {
  return input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}

export const noteInput = z.object({
  title: z.string().min(1),
  body: optText,
  type: noteTypeSchema.optional(),
  area: areaSchema.nullable().optional(),
  clientId: optId,
  projectId: optId,
  noteDate: optDate,
});
export type NoteInput = z.infer<typeof noteInput>;

/* ------------------------------------------------------------------ */
/* Taken                                                               */
/* ------------------------------------------------------------------ */

export type SubtaskItem = Pick<Task, "id" | "title" | "status" | "sortOrder" | "planDate" | "dueDate">;

export type TaskWithRefs = Task & {
  clientName: string | null;
  projectName: string | null;
  /** Titel van de hoofdtaak, als dit een subtaak is */
  parentTitle?: string | null;
  /** Subtaken, op volgorde (alleen bij hoofdtaken uit listTasks/getTask) */
  subtasks?: SubtaskItem[];
};

const parentTask = alias(tasks, "parent_task");

const taskSelect = {
  task: tasks,
  clientName: clients.name,
  projectName: projects.name,
  parentTitle: parentTask.title,
};

function withRefs(rows: { task: Task; clientName: string | null; projectName: string | null; parentTitle: string | null }[]): TaskWithRefs[] {
  return rows.map((r) => ({ ...r.task, clientName: r.clientName, projectName: r.projectName, parentTitle: r.parentTitle }));
}

const subtaskOrder = [sql`${tasks.sortOrder} asc nulls last`, asc(tasks.createdAt)];

/** Subtaken per hoofdtaak, op volgorde. */
export async function subtasksOf(parentIds: string[]): Promise<Map<string, SubtaskItem[]>> {
  const out = new Map<string, SubtaskItem[]>();
  if (!parentIds.length) return out;
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, status: tasks.status, sortOrder: tasks.sortOrder, planDate: tasks.planDate, dueDate: tasks.dueDate, parentId: tasks.parentId })
    .from(tasks)
    .where(inArray(tasks.parentId, parentIds))
    .orderBy(...subtaskOrder);
  for (const { parentId, ...r } of rows) out.set(parentId!, [...(out.get(parentId!) ?? []), r]);
  return out;
}

async function attachSubtasks(list: TaskWithRefs[]): Promise<TaskWithRefs[]> {
  const parents = list.filter((t) => !t.parentId).map((t) => t.id);
  const subs = await subtasksOf(parents);
  return list.map((t) => (t.parentId ? t : { ...t, subtasks: subs.get(t.id) ?? [] }));
}

export type TaskView = "today" | "overdue" | "upcoming" | "open" | "someday" | "waiting" | "done" | "all";

export type TaskFilter = {
  view?: TaskView;
  area?: "zakelijk" | "prive";
  clientId?: string;
  projectId?: string;
  /** "general" = zakelijk zonder klant */
  general?: boolean;
  search?: string;
  days?: number; // voor upcoming
  limit?: number;
  /** "eigen" = de volgorde die je zelf sleept; standaard op datum */
  order?: "datum" | "eigen";
};

export async function listTasks(filter: TaskFilter = {}): Promise<TaskWithRefs[]> {
  const t = today();
  const conds = [];
  const view = filter.view ?? "open";

  // "Wanneer" = planDate, anders dueDate
  const when = sql`coalesce(${tasks.planDate}, ${tasks.dueDate})`;

  switch (view) {
    case "today":
      conds.push(ne(tasks.status, "done"), sql`${when} <= ${t}`);
      break;
    case "overdue":
      conds.push(ne(tasks.status, "done"), sql`${when} < ${t}`);
      break;
    case "upcoming":
      conds.push(
        ne(tasks.status, "done"),
        sql`${when} > ${t}`,
        sql`${when} <= ${addDaysIso(t, filter.days ?? 7)}`,
      );
      break;
    case "someday":
      conds.push(ne(tasks.status, "done"), isNull(tasks.planDate), isNull(tasks.dueDate));
      break;
    case "open":
      conds.push(ne(tasks.status, "done"));
      break;
    case "done":
      conds.push(eq(tasks.status, "done"));
      break;
    case "waiting":
      conds.push(eq(tasks.status, "waiting"));
      break;
  }
  if (filter.area) conds.push(eq(tasks.area, filter.area));
  if (filter.clientId) conds.push(eq(tasks.clientId, filter.clientId));
  if (filter.projectId) conds.push(eq(tasks.projectId, filter.projectId));
  if (filter.general) conds.push(eq(tasks.area, "zakelijk"), isNull(tasks.clientId));
  if (filter.search) conds.push(ilike(tasks.title, `%${filter.search}%`));
  // Subtaken staan onder hun hoofdtaak; alleen met een eigen datum tellen ze los mee
  if (!filter.search) conds.push(or(isNull(tasks.parentId), sql`${when} is not null`)!);

  const sortOrder = sql`${tasks.sortOrder} asc nulls last`;
  const order =
    view === "done"
      ? [desc(tasks.completedAt)]
      : filter.order === "eigen"
        ? [sortOrder, sql`${when} asc nulls last`, asc(tasks.priority), asc(tasks.createdAt)]
        : [sql`${when} asc nulls last`, sortOrder, asc(tasks.priority), asc(tasks.createdAt)];

  const rows = await db
    .select(taskSelect)
    .from(tasks)
    .leftJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(parentTask, eq(tasks.parentId, parentTask.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(...order)
    .limit(filter.limit ?? 500);
  return attachSubtasks(withRefs(rows));
}

export async function getTask(id: string): Promise<TaskWithRefs | null> {
  const rows = await db
    .select(taskSelect)
    .from(tasks)
    .leftJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(parentTask, eq(tasks.parentId, parentTask.id))
    .where(eq(tasks.id, id));
  const [task] = await attachSubtasks(withRefs(rows));
  return task ?? null;
}

/**
 * Controleert een hoofdtaak en neemt gebied, klant en project ervan over.
 * Eén niveau: een subtaak kan zelf geen subtaken hebben.
 */
async function inheritFromParent<T extends { parentId?: string | null; projectId?: string | null; clientId?: string | null; area?: "zakelijk" | "prive" }>(input: T, selfId?: string): Promise<T> {
  if (!input.parentId) return input;
  if (input.parentId === selfId) throw new Error("Een taak kan niet onder zichzelf hangen");
  const [p] = await db.select().from(tasks).where(eq(tasks.id, input.parentId));
  if (!p) throw new Error("Hoofdtaak niet gevonden");
  if (p.parentId) throw new Error("Subtaken gaan één niveau diep: kies de hoofdtaak zelf");
  if (selfId) {
    const [child] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, selfId)).limit(1);
    if (child) throw new Error("Deze taak heeft zelf subtaken en kan geen subtaak worden");
  }
  return {
    ...input,
    area: input.area ?? p.area,
    clientId: input.clientId === undefined ? p.clientId : input.clientId,
    projectId: input.projectId === undefined ? p.projectId : input.projectId,
  };
}

/** Plaats voor een nieuwe subtaak: onderaan de lijst. */
async function nextSubtaskOrder(parentId: string) {
  const [r] = await db
    .select({ max: sql<number | null>`max(${tasks.sortOrder})` })
    .from(tasks)
    .where(eq(tasks.parentId, parentId));
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(tasks).where(eq(tasks.parentId, parentId));
  return Math.max(r?.max ?? -1, (c?.n ?? 0) - 1) + 1;
}

/**
 * Eigen volgorde: zet de taken in deze volgorde (0, 1, 2 ...).
 * Werkt voor een lijst taken en voor de subtaken van één hoofdtaak.
 */
export async function reorderTasks(ids: string[]) {
  const list = z.array(z.string().uuid()).max(1000).parse(ids);
  if (!list.length) return;
  await db.execute(sql`
    update ${tasks} set sort_order = v.pos
    from (values ${sql.join(list.map((id, i) => sql`(${id}::uuid, ${i}::int)`), sql`, `)}) as v(id, pos)
    where ${tasks.id} = v.id`);
}

/** Als een taak aan een project hangt, neem dan klant en gebied van het project over. */
async function inheritFromProject<T extends { projectId?: string | null; clientId?: string | null; area?: "zakelijk" | "prive" }>(input: T): Promise<T> {
  if (!input.projectId) return input;
  const [p] = await db.select().from(projects).where(eq(projects.id, input.projectId));
  if (!p) return input;
  return {
    ...input,
    clientId: input.clientId ?? p.clientId,
    area: input.area ?? p.area,
  };
}

/** Wachten op: status waiting zet "sinds"; een andere status wist wacht op. */
function waitingFields<T extends Partial<TaskInput>>(data: T): T {
  // Een naam bij "wacht op" betekent wachten, tenzij de taak af is; leegmaken = niet meer wachten
  if (data.waitingFor && data.status !== "done") data.status = "waiting";
  else if (data.waitingFor === null && data.status === "waiting") data.status = "todo";
  if (data.status === "waiting") data.waitingSince ??= today();
  else if (data.status) {
    data.waitingFor = null;
    data.waitingSince = null;
  }
  return data;
}

export async function createTask(input: TaskInput) {
  const data = waitingFields(await inheritFromProject(await inheritFromParent(taskInput.parse(input))));
  const sortOrder = data.parentId ? await nextSubtaskOrder(data.parentId) : null;
  const [row] = await db
    .insert(tasks)
    .values({ ...data, sortOrder, completedAt: data.status === "done" ? new Date() : null })
    .returning();
  return row;
}

/** Meerdere subtaken in één keer onder een hoofdtaak (bijv. een voorstel van Hermes). */
export async function createSubtasks(parentId: string, titles: string[]) {
  const out = [];
  for (const title of titles.map((t) => t.trim()).filter(Boolean)) out.push(await createTask({ title, parentId }));
  return out;
}

export async function updateTask(id: string, patch: Partial<TaskInput>) {
  const data = waitingFields(await inheritFromProject(await inheritFromParent(taskInput.partial().parse(patch), id)));
  // Al aan het wachten: de oorspronkelijke datum houden
  if (data.status === "waiting" && !patch.waitingSince) {
    const [cur] = await db.select({ status: tasks.status, since: tasks.waitingSince }).from(tasks).where(eq(tasks.id, id));
    if (cur?.status === "waiting" && cur.since) data.waitingSince = cur.since;
  }
  // Zonder plandatum hoort een taak ook niet in een blok of op een tijd
  if (data.planDate === null) {
    data.planBlockId = null;
    data.planTime = null;
  }
  const [row] = await db.update(tasks).set(data).where(eq(tasks.id, id)).returning();
  if (!row) throw new Error("Taak niet gevonden");
  if (data.status === "done") return completeTask(id);
  if (data.status && row.completedAt) {
    await db.update(tasks).set({ completedAt: null }).where(eq(tasks.id, id));
    await onTaskReopened(id);
  }
  return row;
}

/**
 * Rondt een taak af. Bij een terugkerende taak wordt de volgende keer
 * automatisch aangemaakt (de afgeronde taak blijft bewaard als historie).
 */
export async function completeTask(id: string) {
  const [row] = await db
    .update(tasks)
    .set({ status: "done", completedAt: new Date() })
    .where(eq(tasks.id, id))
    .returning();
  if (!row) throw new Error("Taak niet gevonden");
  await onTaskCompleted(row.id);

  // Hoofdtaak af = alle open subtaken af
  const subs = row.parentId ? [] : await db.select().from(tasks).where(eq(tasks.parentId, row.id)).orderBy(...subtaskOrder);
  const openSubs = subs.filter((x) => x.status !== "done");
  if (openSubs.length) {
    await db
      .update(tasks)
      .set({ status: "done", completedAt: new Date() })
      .where(inArray(tasks.id, openSubs.map((x) => x.id)));
  }

  let next = null;
  if (row.recurrence !== "none") {
    const base = row.planDate ?? row.dueDate ?? today();
    // Nooit een volgende keer in het verleden plannen
    let nextPlan = nextOccurrence(base, row.recurrence as Recurrence)!;
    while (nextPlan <= today()) nextPlan = nextOccurrence(nextPlan, row.recurrence as Recurrence)!;
    const shift = row.dueDate && row.planDate ? daysDiff(row.planDate, row.dueDate) : null;
    [next] = await db
      .insert(tasks)
      .values({
        title: row.title,
        area: row.area,
        clientId: row.clientId,
        projectId: row.projectId,
        priority: row.priority,
        estimateMin: row.estimateMin,
        recurrence: row.recurrence,
        notes: row.notes,
        learningId: row.learningId,
        planDate: row.planDate || !row.dueDate ? nextPlan : null,
        // Vast blok en tijd gaan mee (blok kan op de volgende dag ontbreken: dan staat hij bij "zonder blok")
        planBlockId: row.planDate ? row.planBlockId : null,
        planTime: row.planDate ? row.planTime : null,
        dueDate: row.dueDate ? (shift !== null ? addDaysIso(nextPlan, shift) : nextPlan) : null,
        sortOrder: row.sortOrder,
      })
      .returning();
    // De subtaken komen open mee naar de volgende keer
    if (subs.length) {
      await db.insert(tasks).values(
        subs.map((x, i) => ({
          title: x.title,
          area: next!.area,
          clientId: next!.clientId,
          projectId: next!.projectId,
          parentId: next!.id,
          priority: x.priority,
          estimateMin: x.estimateMin,
          notes: x.notes,
          sortOrder: i,
        })),
      );
    }
  }
  return { completed: row, next };
}

function daysDiff(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

export async function reopenTask(id: string) {
  const [row] = await db
    .update(tasks)
    .set({ status: "todo", completedAt: null })
    .where(eq(tasks.id, id))
    .returning();
  await onTaskReopened(id);
  return row;
}

export async function deleteTask(id: string) {
  // Subtaken gaan mee (cascade); hun bijlagen ruimen we zelf op
  const subs = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, id));
  await db.delete(tasks).where(eq(tasks.id, id));
  for (const x of [{ id }, ...subs]) await deleteAttachmentsOf("task", x.id);
}

/* ------------------------------------------------------------------ */
/* Projecten                                                           */
/* ------------------------------------------------------------------ */

export type ProjectRow = {
  project: typeof projects.$inferSelect;
  clientName: string | null;
  goalTitle: string | null;
  openTasks: number;
  doneTasks: number;
  /** Eerstvolgende open mijlpaal */
  nextMilestone: { title: string; dueDate: string | null } | null;
  /** Eerstvolgende open taak (eigen volgorde, dan datum) */
  nextTask: string | null;
};

/** Voortgang van een project in procenten (afgeronde taken van alle taken, subtaken tellen mee). */
export const projectPct = (r: { openTasks: number; doneTasks: number }) =>
  r.openTasks + r.doneTasks ? Math.round((r.doneTasks / (r.openTasks + r.doneTasks)) * 100) : 0;

export async function listProjects(filter: { area?: "zakelijk" | "prive"; clientId?: string; general?: boolean; includeClosed?: boolean; goalId?: string; board?: boolean } = {}): Promise<ProjectRow[]> {
  const conds = [];
  if (filter.board) {
    // Bord: alles behalve gearchiveerd, afgerond alleen de laatste 30 dagen
    conds.push(ne(projects.status, "archived"), sql`(${projects.status} <> 'done' or ${projects.updatedAt} > now() - interval '30 days')`);
  } else if (!filter.includeClosed) conds.push(inArray(projects.status, ["idea", "planned", "active", "waiting"]));
  if (filter.area) conds.push(eq(projects.area, filter.area));
  if (filter.clientId) conds.push(eq(projects.clientId, filter.clientId));
  if (filter.general) conds.push(eq(projects.area, "zakelijk"), isNull(projects.clientId));
  if (filter.goalId) conds.push(eq(projects.goalId, filter.goalId));

  // Let op: in subqueries kolommen expliciet met tabelnaam; drizzle laat die weg als de hoofdquery één tabel heeft
  const openCount = sql<number>`(select count(*)::int from "tasks" t where t.project_id = "projects"."id" and t.status <> 'done')`;
  const doneCount = sql<number>`(select count(*)::int from "tasks" t where t.project_id = "projects"."id" and t.status = 'done')`;
  const nextMs = sql<{ title: string; dueDate: string | null } | null>`(select json_build_object('title', m.title, 'dueDate', m.due_date) from "project_milestones" m where m.project_id = "projects"."id" and not m.done order by m.due_date asc nulls last, m.sort_order asc limit 1)`;
  const nextTask = sql<string | null>`(select t.title from "tasks" t where t.project_id = "projects"."id" and t.status <> 'done' and t.parent_id is null order by t.sort_order asc nulls last, coalesce(t.plan_date, t.due_date) asc nulls last, t.priority asc, t.created_at asc limit 1)`;

  return db
    .select({ project: projects, clientName: clients.name, goalTitle: goals.title, openTasks: openCount, doneTasks: doneCount, nextMilestone: nextMs, nextTask })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(goals, eq(projects.goalId, goals.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(...(filter.board ? [sql`${projects.sortOrder} asc nulls last`] : []), sql`${projects.dueDate} asc nulls last`, asc(projects.name));
}

export async function getProject(id: string) {
  const [row] = await db
    .select({ project: projects, clientName: clients.name, goalTitle: goals.title })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(goals, eq(projects.goalId, goals.id))
    .where(eq(projects.id, id));
  if (!row) return null;
  const [counts] = await db
    .select({
      openTasks: sql<number>`count(*) filter (where ${tasks.status} <> 'done')::int`,
      doneTasks: sql<number>`count(*) filter (where ${tasks.status} = 'done')::int`,
    })
    .from(tasks)
    .where(eq(tasks.projectId, id));
  return { ...row, openTasks: counts?.openTasks ?? 0, doneTasks: counts?.doneTasks ?? 0 };
}

/**
 * Bord: zet een project in een kolom (status) en de kolom in deze volgorde.
 * Afgerond via het bord werkt net als in het formulier (termijnen bij oplevering).
 */
export async function moveProject(id: string, status: z.infer<typeof projectStatusSchema>, orderedIds: string[]) {
  const st = projectStatusSchema.parse(status);
  const [cur] = await db.select({ status: projects.status }).from(projects).where(eq(projects.id, id));
  if (!cur) throw new Error("Project niet gevonden");
  if (cur.status !== st) await updateProject(id, { status: st });
  const list = z.array(z.string().uuid()).max(500).parse(orderedIds);
  if (list.length)
    await db.execute(sql`
      update ${projects} set sort_order = v.pos
      from (values ${sql.join(list.map((x, i) => sql`(${x}::uuid, ${i}::int)`), sql`, `)}) as v(id, pos)
      where ${projects.id} = v.id`);
}

/* ---------------- Mijlpalen van een project ---------------- */

export const projectMilestoneInput = z.object({
  title: z.string().min(1),
  dueDate: optDate,
});

export async function listProjectMilestones(projectId: string): Promise<ProjectMilestone[]> {
  return db
    .select()
    .from(projectMilestones)
    .where(eq(projectMilestones.projectId, projectId))
    .orderBy(sql`${projectMilestones.dueDate} asc nulls last`, asc(projectMilestones.sortOrder), asc(projectMilestones.createdAt));
}

export async function addProjectMilestone(projectId: string, input: z.infer<typeof projectMilestoneInput>) {
  const data = projectMilestoneInput.parse(input);
  const [p] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
  if (!p) throw new Error("Project niet gevonden");
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(projectMilestones).where(eq(projectMilestones.projectId, projectId));
  const [row] = await db.insert(projectMilestones).values({ ...data, projectId, sortOrder: c?.n ?? 0 }).returning();
  return row;
}

export async function updateProjectMilestone(id: string, patch: Partial<z.infer<typeof projectMilestoneInput>> & { done?: boolean }) {
  const { done, ...rest } = patch;
  const data = projectMilestoneInput.partial().parse(rest);
  const set: Partial<ProjectMilestone> = { ...data };
  if (done !== undefined) {
    set.done = done;
    set.doneAt = done ? today() : null;
  }
  const [row] = await db.update(projectMilestones).set(set).where(eq(projectMilestones.id, id)).returning();
  if (!row) throw new Error("Mijlpaal niet gevonden");
  return row;
}

export async function deleteProjectMilestone(id: string) {
  await db.delete(projectMilestones).where(eq(projectMilestones.id, id));
}

/** Wat er aan een doel bijdraagt: projecten met voortgang en losse taken (direct gekoppeld). */
export async function goalContributions(goalId: string) {
  const [projectRows, taskRows] = await Promise.all([
    listProjects({ goalId, includeClosed: true }),
    db
      .select({ task: tasks, projectName: projects.name })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(eq(tasks.goalId, goalId))
      .orderBy(asc(tasks.status), sql`coalesce(${tasks.planDate}, ${tasks.dueDate}) asc nulls last`, asc(tasks.createdAt)),
  ]);
  return {
    projects: projectRows.filter((r) => r.project.status !== "archived"),
    tasks: taskRows.map((r) => ({ ...r.task, projectName: r.projectName })),
  };
}

/** Lopende doelen om aan te koppelen (keuzelijst). */
export async function goalOptions() {
  return db
    .select({ id: goals.id, name: goals.title })
    .from(goals)
    .where(and(isNull(goals.archivedAt), sql`${goals.endDate} >= ${today()}`))
    .orderBy(asc(goals.sortOrder), asc(goals.title));
}

export async function createProject(input: ProjectInput) {
  const data = projectInput.parse(input);
  const [row] = await db.insert(projects).values(data).returning();
  return row;
}

export async function updateProject(id: string, patch: Partial<ProjectInput>) {
  const data = projectInput.partial().parse(patch);
  const [before] = await db.select({ status: projects.status }).from(projects).where(eq(projects.id, id));
  const [row] = await db.update(projects).set(data).where(eq(projects.id, id)).returning();
  // Project afgerond = opgeleverd: termijnen "bij oplevering" worden klaar om te factureren
  if (row && row.status === "done" && before?.status !== "done") await markProjectDelivered(id);
  return row;
}

export async function deleteProject(id: string) {
  await db.delete(projects).where(eq(projects.id, id));
  await deleteAttachmentsOf("project", id);
}

/* ------------------------------------------------------------------ */
/* Klanten                                                             */
/* ------------------------------------------------------------------ */

export async function listClients(filter: { includePast?: boolean; tag?: string; status?: z.infer<typeof clientStatusSchema> } = {}) {
  // Let op: in subqueries kolommen expliciet met tabelnaam; drizzle laat die weg als de hoofdquery één tabel heeft
  const openTasks = sql<number>`(select count(*)::int from "tasks" t where t.client_id = "clients"."id" and t.status <> 'done')`;
  const activeProjects = sql<number>`(select count(*)::int from "projects" p where p.client_id = "clients"."id" and p.status in ('planned','active','waiting'))`;
  const websiteCount = sql<number>`(select count(*)::int from "websites" w where w.client_id = "clients"."id")`;
  const primaryContact = sql<string | null>`(select c.name from "client_contacts" c where c.client_id = "clients"."id" order by c.is_primary desc, c.created_at asc limit 1)`;
  const conds = [];
  if (filter.status) conds.push(eq(clients.status, filter.status));
  else if (!filter.includePast) conds.push(ne(clients.status, "past"));
  if (filter.tag) conds.push(sql`${filter.tag.toLowerCase()} = any(${clients.tags})`);
  return db
    .select({ client: clients, openTasks, activeProjects, websiteCount, primaryContact })
    .from(clients)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(clients.name));
}

/** Alle tags die in gebruik zijn, alfabetisch. */
export async function listClientTags(): Promise<string[]> {
  const rows = await db.execute<{ tag: string }>(sql`select distinct unnest(${clients.tags}) as tag from ${clients} order by tag`);
  return rows.map((r) => r.tag);
}

export async function getClient(id: string) {
  const [row] = await db.select().from(clients).where(eq(clients.id, id));
  return row ?? null;
}

/** Klant met contactpersonen (primair eerst), websites en documenten. */
export async function getClientDossier(id: string) {
  const client = await getClient(id);
  if (!client) return null;
  const [contacts, sites, documents] = await Promise.all([
    listContacts(id),
    listWebsites({ clientId: id }),
    db.select().from(clientDocuments).where(eq(clientDocuments.clientId, id)).orderBy(desc(clientDocuments.docDate), desc(clientDocuments.createdAt)),
  ]);
  return { client, contacts, websites: sites.map((w) => w.website), documents };
}

/** Dossier plus afspraken, termijnen en MRR van de klant. */
export async function getClientDossierFull(id: string) {
  const dossier = await getClientDossier(id);
  if (!dossier) return null;
  const [agreementRows, installmentRows] = await Promise.all([listAgreements({ clientId: id }), listInstallments({ clientId: id })]);
  const mrrCents = Math.round(agreementRows.filter((a) => a.running).reduce((s, a) => s + a.monthlyCents, 0));
  return { ...dossier, agreements: agreementRows, installments: installmentRows, mrrCents };
}

export async function findClientByName(name: string) {
  const [row] = await db.select().from(clients).where(ilike(clients.name, `%${name}%`)).limit(1);
  return row ?? null;
}

/**
 * Nieuwe klant. Optioneel direct een primaire contactpersoon (zo blijven
 * snelle invoer en oudere MCP-aanroepen met contactPerson/email/phone werken).
 */
export async function createClient(input: ClientInput, contact?: { name?: string | null; email?: string | null; phone?: string | null; role?: string | null }) {
  const data = clientInput.parse(input);
  if (data.tags) data.tags = cleanTags(data.tags);
  const [row] = await db.insert(clients).values(data).returning();
  if (contact && (contact.name || contact.email || contact.phone)) {
    await createContact({ clientId: row.id, name: contact.name || "Contactpersoon", email: contact.email, phone: contact.phone, role: contact.role, isPrimary: true });
  }
  return row;
}

export async function updateClient(id: string, patch: Partial<ClientInput>) {
  const data = clientInput.partial().parse(patch);
  if (data.tags) data.tags = cleanTags(data.tags);
  const [row] = await db.update(clients).set(data).where(eq(clients.id, id)).returning();
  return row;
}

export async function deleteClient(id: string) {
  // Contactpersonen, websites en documenten gaan mee (cascade); taken, projecten en notities blijven
  await db.delete(clients).where(eq(clients.id, id));
}

/* ------------------------------------------------------------------ */
/* Contactpersonen                                                     */
/* ------------------------------------------------------------------ */

export async function listContacts(clientId: string) {
  return db
    .select()
    .from(clientContacts)
    .where(eq(clientContacts.clientId, clientId))
    .orderBy(desc(clientContacts.isPrimary), asc(clientContacts.createdAt));
}

export async function getContact(id: string) {
  const [row] = await db.select().from(clientContacts).where(eq(clientContacts.id, id));
  return row ?? null;
}

/** Zorgt dat er per klant precies één primaire contactpersoon is (als er contacten zijn). */
async function settlePrimary(clientId: string, primaryId?: string) {
  if (primaryId) {
    await db
      .update(clientContacts)
      .set({ isPrimary: false })
      .where(and(eq(clientContacts.clientId, clientId), ne(clientContacts.id, primaryId), eq(clientContacts.isPrimary, true)));
    return;
  }
  const rows = await listContacts(clientId);
  if (rows.length > 0 && !rows.some((r) => r.isPrimary)) {
    await db.update(clientContacts).set({ isPrimary: true }).where(eq(clientContacts.id, rows[0].id));
  }
}

export async function createContact(input: ContactInput) {
  const data = contactInput.parse(input);
  const [row] = await db.insert(clientContacts).values(data).returning();
  await settlePrimary(row.clientId, row.isPrimary ? row.id : undefined);
  return (await getContact(row.id))!;
}

export async function updateContact(id: string, patch: Partial<Omit<ContactInput, "clientId">>) {
  const data = contactInput.omit({ clientId: true }).partial().parse(patch);
  const [row] = await db.update(clientContacts).set(data).where(eq(clientContacts.id, id)).returning();
  if (!row) return null;
  await settlePrimary(row.clientId, row.isPrimary ? row.id : undefined);
  return (await getContact(row.id))!;
}

export async function deleteContact(id: string) {
  const [row] = await db.delete(clientContacts).where(eq(clientContacts.id, id)).returning();
  if (row) await settlePrimary(row.clientId);
  return row ?? null;
}

/* ------------------------------------------------------------------ */
/* Websites                                                            */
/* ------------------------------------------------------------------ */

export async function listWebsites(filter: { clientId?: string; expiringWithinDays?: number } = {}) {
  const conds = [];
  if (filter.clientId) conds.push(eq(websites.clientId, filter.clientId));
  if (filter.expiringWithinDays !== undefined) {
    conds.push(isNotNull(websites.domainExpiresAt), lte(websites.domainExpiresAt, addDaysIso(today(), filter.expiringWithinDays)));
  }
  return db
    .select({ website: websites, clientName: clients.name, clientStatus: clients.status })
    .from(websites)
    .innerJoin(clients, eq(websites.clientId, clients.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(filter.expiringWithinDays !== undefined ? asc(websites.domainExpiresAt) : asc(websites.domain));
}

/** Websites waarvan het domein binnen `days` dagen verloopt (of al verlopen is). Standaard 30 dagen. */
export async function expiringDomains(days = 30) {
  return listWebsites({ expiringWithinDays: days });
}

export async function getWebsite(id: string) {
  const [row] = await db.select().from(websites).where(eq(websites.id, id));
  return row ?? null;
}

export async function createWebsite(input: WebsiteInput) {
  const data = websiteInput.parse(input);
  data.domain = cleanDomain(data.domain);
  const [row] = await db.insert(websites).values(data).returning();
  return row;
}

export async function updateWebsite(id: string, patch: Partial<WebsiteInput>) {
  const data = websiteInput.partial().parse(patch);
  if (data.domain) data.domain = cleanDomain(data.domain);
  const [row] = await db.update(websites).set(data).where(eq(websites.id, id)).returning();
  return row ?? null;
}

export async function deleteWebsite(id: string) {
  const [row] = await db.delete(websites).where(eq(websites.id, id)).returning();
  return row ?? null;
}

/* ------------------------------------------------------------------ */
/* Documenten (links naar offertes, overeenkomsten, VWO's)             */
/* ------------------------------------------------------------------ */

export async function createDocument(input: DocumentInput) {
  const data = documentInput.parse(input);
  const [row] = await db.insert(clientDocuments).values(data).returning();
  return row;
}

export async function updateDocument(id: string, patch: Partial<Omit<DocumentInput, "clientId">>) {
  const data = documentInput.omit({ clientId: true }).partial().parse(patch);
  const [row] = await db.update(clientDocuments).set(data).where(eq(clientDocuments.id, id)).returning();
  return row ?? null;
}

export async function deleteDocument(id: string) {
  const [row] = await db.delete(clientDocuments).where(eq(clientDocuments.id, id)).returning();
  return row ?? null;
}

/* ------------------------------------------------------------------ */
/* Notities en inbox                                                   */
/* ------------------------------------------------------------------ */

export async function listNotes(filter: { type?: z.infer<typeof noteTypeSchema>; excludeInbox?: boolean; clientId?: string; projectId?: string; area?: "zakelijk" | "prive"; search?: string; limit?: number } = {}) {
  const conds = [];
  if (filter.type) conds.push(eq(notes.type, filter.type));
  if (filter.excludeInbox) conds.push(ne(notes.type, "inbox"));
  if (filter.clientId) conds.push(eq(notes.clientId, filter.clientId));
  if (filter.projectId) conds.push(eq(notes.projectId, filter.projectId));
  if (filter.area) conds.push(eq(notes.area, filter.area));
  if (filter.search) conds.push(or(ilike(notes.title, `%${filter.search}%`), ilike(notes.body, `%${filter.search}%`)));
  return db
    .select({ note: notes, clientName: clients.name, projectName: projects.name })
    .from(notes)
    .leftJoin(clients, eq(notes.clientId, clients.id))
    .leftJoin(projects, eq(notes.projectId, projects.id))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(sql`coalesce(${notes.noteDate}::timestamptz, ${notes.createdAt}) desc`)
    .limit(filter.limit ?? 200);
}

export async function getNote(id: string) {
  const [row] = await db
    .select({ note: notes, clientName: clients.name, projectName: projects.name })
    .from(notes)
    .leftJoin(clients, eq(notes.clientId, clients.id))
    .leftJoin(projects, eq(notes.projectId, projects.id))
    .where(eq(notes.id, id));
  return row ?? null;
}

export async function createNote(input: NoteInput) {
  const data = noteInput.parse(input);
  const [row] = await db
    .insert(notes)
    .values({ ...data, noteDate: data.noteDate ?? (data.type && data.type !== "inbox" ? today() : null) })
    .returning();
  await syncLinks("note", row.id, row.body);
  queueIndex("note", row.id);
  return row;
}

/** Snel iets in de inbox gooien (braindump). */
export async function capture(text: string, extra: { body?: string | null } = {}) {
  const trimmed = text.trim();
  const [first, ...rest] = trimmed.split("\n");
  const body = [rest.join("\n").trim(), extra.body?.trim()].filter(Boolean).join("\n\n");
  return createNote({ title: first.slice(0, 200), body: body || null, type: "inbox" });
}

export async function updateNote(id: string, patch: Partial<NoteInput>) {
  const data = noteInput.partial().parse(patch);
  const [row] = await db.update(notes).set(data).where(eq(notes.id, id)).returning();
  if (row) {
    if (data.body !== undefined) await syncLinks("note", id, row.body);
    queueIndex("note", id);
  }
  return row;
}

export async function deleteNote(id: string) {
  await db.delete(notes).where(eq(notes.id, id));
  await deleteAttachmentsOf("note", id);
  await deleteLinksFrom("note", id);
  queueRemove("note", id);
}

/** Zet een inbox-item om naar een taak en verwijdert het inbox-item. */
export async function inboxToTask(noteId: string, extra: Partial<TaskInput> = {}) {
  const [n] = await db.select().from(notes).where(eq(notes.id, noteId));
  if (!n) throw new Error("Inbox-item niet gevonden");
  const task = await createTask({
    title: n.title,
    notes: n.body,
    area: n.area ?? undefined,
    clientId: n.clientId,
    projectId: n.projectId,
    ...extra,
  });
  // Bijlagen gaan mee naar de taak
  await moveAttachments({ kind: "note", id: noteId }, { kind: "task", id: task.id });
  await deleteNote(noteId);
  return task;
}

/* ------------------------------------------------------------------ */
/* Reviews                                                             */
/* ------------------------------------------------------------------ */

export async function listReviews(kind?: z.infer<typeof reviewKindSchema>, limit = 30) {
  return db
    .select()
    .from(reviews)
    .where(kind ? eq(reviews.kind, kind) : undefined)
    .orderBy(desc(reviews.periodDate))
    .limit(limit);
}

export async function saveReview(kind: z.infer<typeof reviewKindSchema>, periodDate: string, body: string, append = false) {
  const [existing] = await db
    .select()
    .from(reviews)
    .where(and(eq(reviews.kind, kind), eq(reviews.periodDate, periodDate)));
  if (existing) {
    const next = append ? `${existing.body}\n\n---\n\n${body}` : body;
    const [row] = await db.update(reviews).set({ body: next }).where(eq(reviews.id, existing.id)).returning();
    return row;
  }
  const [row] = await db.insert(reviews).values({ kind, periodDate, body }).returning();
  return row;
}

/* ------------------------------------------------------------------ */
/* Overzichten                                                         */
/* ------------------------------------------------------------------ */

export async function completedBetween(fromIso: string, toIso: string) {
  return db
    .select(taskSelect)
    .from(tasks)
    .leftJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(parentTask, eq(tasks.parentId, parentTask.id))
    .where(
      and(
        eq(tasks.status, "done"),
        isNotNull(tasks.completedAt),
        gte(tasks.completedAt, new Date(`${fromIso}T00:00:00`)),
        lte(tasks.completedAt, new Date(`${toIso}T23:59:59`)),
      ),
    )
    .orderBy(asc(tasks.completedAt))
    .then(withRefs);
}

export async function inboxCount() {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(notes).where(eq(notes.type, "inbox"));
  return r?.n ?? 0;
}
