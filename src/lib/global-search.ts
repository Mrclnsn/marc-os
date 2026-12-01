import "server-only";
import { desc, eq, ilike, or, sql, type Column } from "drizzle-orm";
import { db } from "@/db";
import {
  clients,
  contracts,
  documents,
  goals,
  habits,
  journalEntries,
  learningTopics,
  mediaItems,
  recipes,
  notes,
  projects,
  sources,
  tasks,
  taskTemplates,
  wishes,
} from "@/db/schema";

/*
 * Eén zoekveld voor alles (1 december): taken, projecten, klanten, notities, inbox, bronnen, doelen, leren,
 * gewoontes, verlanglijst, vaste lasten, documenten, dagboek, sjablonen en de pagina's zelf.
 * Gewoon "bevat" (ilike) op titel en de belangrijkste tekstvelden: snel genoeg voor één persoon en
 * werkt overal (ook PGlite). Semantisch zoeken in de second brain blijft op /notities/zoeken.
 */

export type GlobalKind =
  | "page"
  | "task"
  | "project"
  | "client"
  | "note"
  | "inbox"
  | "source"
  | "goal"
  | "learning"
  | "habit"
  | "wish"
  | "contract"
  | "document"
  | "journal"
  | "template"
  | "media"
  | "recipe";

export const KIND_LABEL: Record<GlobalKind, string> = {
  page: "Pagina",
  task: "Taak",
  project: "Project",
  client: "Klant",
  note: "Notitie",
  inbox: "Inbox",
  source: "Bron",
  goal: "Doel",
  learning: "Leren",
  habit: "Gewoonte",
  wish: "Verlanglijst",
  contract: "Vaste last",
  document: "Document",
  journal: "Dagboek",
  template: "Sjabloon",
  media: "Media",
  recipe: "Recept",
};

export type GlobalHit = { kind: GlobalKind; id: string; title: string; sub: string | null; href: string; score: number };

const PAGES: { title: string; href: string; words?: string }[] = [
  { title: "Vandaag", href: "/", words: "dashboard cockpit home" },
  { title: "Mijn dag", href: "/dag", words: "telefoon dagplan" },
  { title: "Focus", href: "/focus", words: "timer concentratie" },
  { title: "Planning", href: "/planning", words: "week dagritme agenda" },
  { title: "Gewoontes", href: "/planning/gewoontes", words: "habits" },
  { title: "Gezondheid", href: "/gezondheid", words: "sport training slaap stappen gewicht" },
  { title: "Dagboek", href: "/dagboek", words: "stemming journal" },
  { title: "Doelen", href: "/doelen", words: "goals" },
  { title: "Verlanglijst", href: "/verlanglijst", words: "wensen kopen prijzen" },
  { title: "Leren", href: "/leren", words: "cursus" },
  { title: "Boodschappen", href: "/boodschappen", words: "lijst supermarkt ah jumbo lidl prijzen" },
  { title: "Recepten", href: "/boodschappen/recepten", words: "koken eten" },
  { title: "Media en lezen", href: "/media", words: "boeken films series podcasts leeslijst" },
  { title: "Inbox", href: "/inbox", words: "braindump" },
  { title: "Taken", href: "/taken", words: "todo" },
  { title: "Taaksjablonen", href: "/taken/sjablonen", words: "templates" },
  { title: "Projecten", href: "/projecten", words: "bord" },
  { title: "Klanten", href: "/klanten", words: "dossier" },
  { title: "Geld", href: "/geld", words: "moneybird omzet winst kosten" },
  { title: "Privégeld", href: "/geld/prive", words: "huishoudboekje firefly rekeningen uitgaven vermogen prive" },
  { title: "Vaste lasten", href: "/vaste-lasten", words: "abonnementen verzekering opzeggen" },
  { title: "Documenten en garanties", href: "/vaste-lasten?tab=documenten", words: "bon garantie paspoort polis" },
  { title: "Notities", href: "/notities", words: "second brain" },
  { title: "Bronnen", href: "/notities/bronnen", words: "links artikelen" },
  { title: "Zoeken in de second brain", href: "/notities/zoeken", words: "semantisch" },
  { title: "Reviews", href: "/reviews", words: "weekreview" },
  { title: "Hermes", href: "/hermes", words: "assistent voorstellen" },
  { title: "Instellingen", href: "/instellingen", words: "meldingen modules back-up" },
];

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Hoe goed past de titel: begint ermee > woord begint ermee > bevat. Tekst elders telt minder. */
function score(title: string, q: string): number {
  const t = norm(title);
  const n = norm(q);
  if (t === n) return 100;
  if (t.startsWith(n)) return 80;
  if (new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t)) return 60;
  if (t.includes(n)) return 40;
  return 15;
}

const snip = (text: string | null | undefined, q: string, max = 90): string | null => {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  const i = norm(flat).indexOf(norm(q));
  if (i < 0) return flat.length > max ? `${flat.slice(0, max)}…` : flat;
  const start = Math.max(0, i - 30);
  const out = flat.slice(start, start + max);
  return `${start > 0 ? "…" : ""}${out}${start + max < flat.length ? "…" : ""}`;
};

export async function searchEverything(query: string, opts: { perKind?: number; limit?: number } = {}): Promise<GlobalHit[]> {
  const q = query.trim().slice(0, 100);
  if (q.length < 2) return [];
  const per = opts.perKind ?? 6;
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const has = (...cols: Column[]) => or(...cols.map((c) => ilike(c, like)))!;

  const [t, p, c, n, s, g, l, h, w, ct, d, j, tp, md, rc] = await Promise.all([
    db
      .select({ id: tasks.id, title: tasks.title, notes: tasks.notes, status: tasks.status, client: clients.name })
      .from(tasks)
      .leftJoin(clients, eq(tasks.clientId, clients.id))
      .where(has(tasks.title, tasks.notes, tasks.waitingFor))
      .orderBy(sql`${tasks.status} = 'done'`, desc(tasks.updatedAt))
      .limit(per * 2),
    db.select({ id: projects.id, title: projects.name, description: projects.description, status: projects.status }).from(projects).where(has(projects.name, projects.description)).limit(per),
    db.select({ id: clients.id, title: clients.name }).from(clients).where(has(clients.name)).limit(per),
    db
      .select({ id: notes.id, title: notes.title, body: notes.body, type: notes.type })
      .from(notes)
      .where(has(notes.title, notes.body))
      .orderBy(desc(notes.updatedAt))
      .limit(per * 2),
    db.select({ id: sources.id, title: sources.title, url: sources.url, summary: sources.summary }).from(sources).where(has(sources.title, sources.url, sources.summary, sources.author)).limit(per),
    db.select({ id: goals.id, title: goals.title }).from(goals).where(has(goals.title)).limit(per),
    db.select({ id: learningTopics.id, title: learningTopics.title, goal: learningTopics.goal }).from(learningTopics).where(has(learningTopics.title, learningTopics.goal)).limit(per),
    db.select({ id: habits.id, title: habits.title }).from(habits).where(has(habits.title)).limit(per),
    db.select({ id: wishes.id, title: wishes.title, notes: wishes.notes, status: wishes.status }).from(wishes).where(has(wishes.title, wishes.notes)).limit(per),
    db.select({ id: contracts.id, title: contracts.name, provider: contracts.provider, notes: contracts.notes, status: contracts.status }).from(contracts).where(has(contracts.name, contracts.provider, contracts.notes)).limit(per),
    db.select({ id: documents.id, title: documents.title, shop: documents.shop, notes: documents.notes }).from(documents).where(has(documents.title, documents.shop, documents.notes)).limit(per),
    db
      .select({ date: journalEntries.date, body: journalEntries.body, gratitude: journalEntries.gratitude })
      .from(journalEntries)
      .where(or(has(journalEntries.body, journalEntries.gratitude), sql`${q.toLowerCase()} = any(${journalEntries.tags})`))
      .orderBy(desc(journalEntries.date))
      .limit(per),
    db.select({ id: taskTemplates.id, title: taskTemplates.name, taskTitle: taskTemplates.title }).from(taskTemplates).where(has(taskTemplates.name, taskTemplates.title)).limit(per),
    db.select({ id: mediaItems.id, title: mediaItems.title, creator: mediaItems.creator, notes: mediaItems.notes }).from(mediaItems).where(has(mediaItems.title, mediaItems.creator, mediaItems.notes)).limit(per),
    db.select({ id: recipes.id, title: recipes.title, ingredients: recipes.ingredients }).from(recipes).where(has(recipes.title, recipes.ingredients)).limit(per),
  ]);

  const hits: GlobalHit[] = [];
  const push = (kind: GlobalKind, id: string, title: string, sub: string | null, href: string, bonus = 0) => hits.push({ kind, id, title, sub, href, score: score(title, q) + bonus });

  for (const pg of PAGES) {
    if (norm(pg.title).includes(norm(q)) || norm(pg.words ?? "").includes(norm(q))) push("page", pg.href, pg.title, null, pg.href, 5);
  }
  for (const r of t) push("task", r.id, r.title, [r.status === "done" ? "afgerond" : null, r.client, snip(r.notes, q)].filter(Boolean).join(" · ") || null, `/taken/${r.id}`, r.status === "done" ? -20 : 0);
  for (const r of p) push("project", r.id, r.title, snip(r.description, q), `/projecten/${r.id}`, r.status === "done" || r.status === "archived" ? -10 : 5);
  for (const r of c) push("client", r.id, r.title, null, `/klanten/${r.id}`, 5);
  for (const r of n) {
    const inbox = r.type === "inbox";
    push(inbox ? "inbox" : "note", r.id, r.title, snip(r.body, q), inbox ? "/inbox" : `/notities/${r.id}`);
  }
  for (const r of s) push("source", r.id, r.title, snip(r.summary, q) ?? r.url, `/notities/bronnen/${r.id}`);
  for (const r of g) push("goal", r.id, r.title, null, `/doelen/${r.id}`, 5);
  for (const r of l) push("learning", r.id, r.title, snip(r.goal, q), `/leren/${r.id}`);
  for (const r of h) push("habit", r.id, r.title, null, "/planning/gewoontes");
  for (const r of w) push("wish", r.id, r.title, r.status === "bought" ? "gekocht" : snip(r.notes, q), `/verlanglijst/${r.id}`);
  for (const r of ct) push("contract", r.id, r.title, [r.provider, r.status !== "active" ? "gestopt" : null].filter(Boolean).join(" · ") || null, `/vaste-lasten/${r.id}`);
  for (const r of d) push("document", r.id, r.title, r.shop ?? snip(r.notes, q), `/vaste-lasten/documenten/${r.id}`);
  for (const r of j) push("journal", r.date, `Dagboek ${r.date.split("-").reverse().join("-")}`, snip(r.body ?? r.gratitude, q), `/dagboek?dag=${r.date}`, -10);
  for (const r of rc) push("recipe", r.id, r.title, snip(r.ingredients, q), `/boodschappen/recepten/${r.id}`);
  for (const r of md) push("media", r.id, r.title, r.creator ?? snip(r.notes, q), `/media/${r.id}`);
  for (const r of tp) push("template", r.id, r.title, r.taskTitle, "/taken/sjablonen");

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "nl"));
  return hits.slice(0, opts.limit ?? 40);
}

