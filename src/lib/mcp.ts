import "server-only";
import * as journal from "./journal";
import * as fixed from "./contracts";
import * as privfin from "./finance";
import * as media from "./media";
import * as groceries from "./groceries";
import { searchEverything } from "./global-search";
import * as templates from "./templates";
import { sendPush } from "./push";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import * as data from "./data";
import { getEvents, calendarConfigured } from "./calendar";
import { addDaysIso, today, weekStart } from "./dates";
import { formatDuration, parseDuration } from "./duration";
import { getModules, MODULES, type ModuleKey, type Modules } from "./settings";
import * as agent from "./agent";

/* ---------------- Authenticatie ---------------- */

function same(token: string | null | undefined, expected: string | undefined): boolean {
  if (!expected || expected.length < 24 || !token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** De MCP-token van Marc (Claude, cron, Mac): alles mag direct. */
export function tokenOk(token: string | null | undefined): boolean {
  return same(token, process.env.MCP_TOKEN);
}

/**
 * Wie belt er aan? owner = MCP_TOKEN (Claude en de vaste taken; alles direct),
 * agent = HERMES_MCP_TOKEN (Hermes; lezen direct, schrijven als voorstel in de akkoordwachtrij).
 */
export type McpRole = "owner" | "agent";
export function tokenRole(token: string | null | undefined): McpRole | null {
  if (same(token, process.env.MCP_TOKEN)) return "owner";
  if (same(token, process.env.HERMES_MCP_TOKEN)) return "agent";
  return null;
}

/* ---------------- Hulpfuncties ---------------- */

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Datum als YYYY-MM-DD");
const area = z.enum(["zakelijk", "prive"]);
const uuidRe = /^[0-9a-f-]{36}$/i;
const optText = z.string().nullable().optional();
const clientStatus = z.enum(["lead", "active", "on_hold", "past"]);

/** Klant mag als id of als (deel van de) naam worden opgegeven. */
async function resolveClient(ref: string | null | undefined): Promise<string | null | undefined> {
  if (ref === undefined) return undefined;
  if (ref === null || ref === "") return null;
  if (uuidRe.test(ref)) return ref;
  const c = await data.findClientByName(ref);
  if (!c) throw new Error(`Klant "${ref}" niet gevonden. Gebruik list_clients.`);
  return c.id;
}

/** Leeronderwerp mag als id of (deel van de) titel. */
async function resolveLearning(ref: string | null | undefined): Promise<string | null | undefined> {
  if (ref === undefined) return undefined;
  if (ref === null || ref === "") return null;
  const l = await data.findLearning(ref);
  if (!l) throw new Error(`Leeronderwerp "${ref}" niet gevonden. Gebruik list_learning.`);
  return l.id;
}

/** Bijlage zonder inhoud: Hermes en Claude zien naam, type en grootte; openen kan Marc in de app. */
function slimAttachment(a: data.AttachmentMeta) {
  return { id: a.id, name: a.filename, type: a.mime, size: data.formatBytes(a.size), added: a.createdAt.toISOString().slice(0, 10) };
}

function slimTask(t: data.TaskWithRefs) {
  return {
    id: t.id,
    title: t.title,
    area: t.area,
    status: t.status,
    client: t.clientName,
    clientId: t.clientId,
    project: t.projectName,
    projectId: t.projectId,
    planDate: t.planDate,
    dueDate: t.dueDate,
    priority: t.priority,
    estimateMin: t.estimateMin,
    planBlockId: t.planBlockId,
    planTime: t.planTime,
    recurrence: t.recurrence,
    notes: t.notes,
    learningId: t.learningId ?? undefined,
    goalId: t.goalId ?? undefined,
    parentId: t.parentId ?? undefined,
    waitingFor: t.waitingFor ?? undefined,
    waitingSince: t.waitingSince ?? undefined,
    parent: t.parentTitle ?? undefined,
    subtasks: t.subtasks?.length
      ? {
          done: t.subtasks.filter((x) => x.status === "done").length,
          total: t.subtasks.length,
          items: t.subtasks.map((x) => ({ id: x.id, title: x.title, done: x.status === "done" })),
        }
      : undefined,
    completedAt: t.completedAt,
  };
}

const streakText = (n: number, unit: string) => `${n} ${n === 1 ? (unit === "weken" ? "week" : "dag") : unit} op rij`;

function slimHabit(h: data.HabitStats) {
  return {
    id: h.id,
    title: h.title,
    area: h.area,
    frequency: h.frequencyLabel,
    when: h.whenLabel,
    time: h.time ?? undefined,
    moment: h.momentKey ?? undefined,
    remind: h.remind || undefined,
    block: h.blockTitle,
    dueToday: h.dueToday,
    doneToday: h.doneToday,
    streak: streakText(h.streak, h.streakUnit),
    week: h.week,
    month: h.month,
    archived: !!h.archivedAt,
    autoFromHealth: h.healthRule ?? undefined,
  };
}

function slimDay(d: data.DayPlan) {
  return {
    date: d.date,
    rhythm: d.rhythm?.name ?? null,
    rhythmIsOverride: d.override,
    workday: d.work,
    workMinutesFree: d.workMin,
    plannedMinutes: d.plannedMin,
    events: d.events.map((e) => ({ title: e.title, calendar: e.calendar, allDay: e.allDay, time: e.time, endTime: e.endTime, location: e.location })),
    blocks: d.blocksPlanned.map((b) => ({
      id: b.id,
      title: b.title,
      kind: b.kind,
      start: b.startTime,
      end: b.endTime,
      minutes: b.minutes,
      plannedMinutes: b.plannedMin,
      remind: b.remind,
      current: b.current,
      past: b.past,
      tasks: b.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, estimateMin: t.estimateMin, planTime: t.planTime, client: t.clientName })),
    })),
    withoutBlock: d.loose.map(slimTask),
    completed: d.done,
  };
}

const taskFields = {
  area: area.optional().describe("zakelijk of prive"),
  client: z.string().nullable().optional().describe("Klant-id of klantnaam; null om te ontkoppelen"),
  projectId: z.string().uuid().nullable().optional(),
  status: z.enum(["todo", "doing", "waiting", "done"]).optional(),
  planDate: isoDate.nullable().optional().describe("Wanneer je het wilt doen"),
  dueDate: isoDate.nullable().optional().describe("Harde deadline"),
  priority: z.number().int().min(1).max(3).optional().describe("1 hoog, 2 normaal, 3 laag"),
  estimateMin: z.number().int().positive().nullable().optional(),
  recurrence: z.enum(["none", "daily", "weekdays", "weekly", "monthly", "quarterly", "yearly"]).optional(),
  notes: z.string().nullable().optional(),
  learning: z.string().nullable().optional().describe("Leeronderwerp (id of titel): de taak is een stap in dat leerplan; null om te ontkoppelen"),
  parentId: z.string().uuid().nullable().optional().describe("Hoofdtaak: maakt er een subtaak van (één niveau diep); null om los te maken"),
  goal: z.string().nullable().optional().describe("Doel (id of titel) waar deze taak direct aan bijdraagt; null om te ontkoppelen"),
  waitingFor: z.string().nullable().optional().describe("Wacht op wie of wat (zet de status op waiting; null = niet meer wachten)"),
};

function slimEntry(e: data.TimeEntryRow) {
  return {
    id: e.id,
    date: e.entryDate,
    description: e.description,
    area: e.area,
    client: e.clientName,
    clientId: e.clientId,
    project: e.projectName,
    projectId: e.projectId,
    task: e.taskTitle,
    taskId: e.taskId,
    agreement: e.agreementLabel,
    agreementId: e.agreementId,
    category: e.category,
    minutes: e.minutes,
    duration: formatDuration(e.minutes),
    running: e.running,
    startedAt: e.startedAt,
    endedAt: e.endedAt,
    billable: e.billable,
    invoiced: e.invoiced,
    rateCents: e.rateCents,
  };
}

/** Duur als tekst ("1:30", "1,5", "90m", "2u") of als minuten. */
function minutesFrom(duration?: string | null, durationMin?: number | null): number | undefined {
  if (durationMin) return durationMin;
  if (!duration) return undefined;
  const m = parseDuration(duration);
  if (m == null) throw new Error(`Duur "${duration}" niet begrepen. Gebruik bijv. 1:30, 1,5, 90m of 2u.`);
  return m;
}

/* ---------------- Server ---------------- */

/** Welke MCP-tools bij welke module horen. Tools van een uitgeschakelde module worden niet aangeboden. */
const TOOL_MODULE: Record<string, ModuleKey> = {
  add_document: "dossier",
  delete_document: "dossier",
  list_websites: "websites",
  add_website: "websites",
  update_website: "websites",
  delete_website: "websites",
  list_agreements: "afspraken",
  create_agreement: "afspraken",
  update_agreement: "afspraken",
  deliver_agreement: "afspraken",
  delete_agreement: "afspraken",
  list_installments: "afspraken",
  add_installment: "afspraken",
  update_installment: "afspraken",
  delete_installment: "afspraken",
  get_revenue: "afspraken",
  get_timer: "uren",
  start_timer: "uren",
  stop_timer: "uren",
  log_time: "uren",
  list_time_entries: "uren",
  update_time_entry: "uren",
  delete_time_entry: "uren",
  get_hours: "uren",
  invoice_hours: "uren",
  get_pipeline: "pipeline",
  list_leads: "pipeline",
  get_lead: "pipeline",
  create_lead: "pipeline",
  update_lead: "pipeline",
  delete_lead: "pipeline",
  list_quotes: "pipeline",
  get_quote: "pipeline",
  create_quote: "pipeline",
  update_quote: "pipeline",
  add_quote_line: "pipeline",
  update_quote_line: "pipeline",
  delete_quote_line: "pipeline",
  set_quote_status: "pipeline",
  accept_quote: "pipeline",
  list_filings: "aangiftes",
  get_filing: "aangiftes",
  update_filing: "aangiftes",
  create_filing: "aangiftes",
  draft_docs_reminder: "aangiftes",
  list_filing_schedules: "aangiftes",
  set_filing_schedule: "aangiftes",
  delete_filing_schedule: "aangiftes",
};

/** Uitleg per onderdeel; regels van uitgeschakelde modules vallen weg. */
const INSTRUCTION_LINES: { text: string; module?: ModuleKey }[] = [
  { text: "- Taken hebben een gebied (zakelijk/prive), optioneel een klant en project. Zakelijk zonder klant = algemeen bedrijfswerk. Wacht Marc op iemand, zet dan waitingFor (\"wacht op Jan\"); list_tasks view waiting toont die, en na een week is het tijd om na te vragen. Terugkerend werk met vaste stappen: list_task_templates en use_task_template." },
  { text: "- planDate = wanneer Marc het wil doen; dueDate = deadline." },
  { text: "- Projecten: voortgang = afgeronde taken van alle taken (progressPct). Een project heeft een status (idea, planned, active, waiting, done, archived; in de app als bord met kolommen), optioneel mijlpalen (add_project_milestone, update_project_milestone) en een doel waar het aan bijdraagt (goal). Ook een taak kan direct aan een doel hangen. get_goal toont bij contributions wat aan een doel bijdraagt; noem in de weekreview per lopend doel kort de voortgang van die projecten." },
  { text: "- Subtaken: een taak kan subtaken hebben (één niveau diep), te zien als subtasks (done/total) bij de taak. Subtaken zonder eigen datum staan alleen onder hun hoofdtaak. Een hoofdtaak afronden rondt de open subtaken mee af. Een grote taak opknippen doe je met add_subtasks; stel dat voor, maak ze alleen na akkoord van Marc." },
  { text: "- Dagritme en planning: elke dag heeft een dagritme (werkdag, vrijdag, weekend ...) met vaste blokken (dagstart, diep werk, administratie, sport, pauze, dagafsluiting). Taken plan je met plan_task op een dag en in een blok (timeblocking), eventueel op een tijd. get_day_plan geeft per blok de taken, de beschikbare werktijd en wat ingeschat is; get_week_plan de hele week plus taken zonder plek. Een voorstel voor de dagindeling (ochtendbriefing) zet zware taken in diep werk, klein werk in klantwerk of administratie, en past binnen de tijd van het blok (estimateMin). Verplaats taken alleen als Marc daarom vraagt of het voorstel goedkeurt. Voor Hermes: een dagindeling zijn losse plan_task-voorstellen (met reden); Marc ziet ze samen op Dagplan (telefoon) en keurt ze in één keer goed. Tijdens een focusblok houdt Marc OS pushmeldingen vast tot het einde." },
  { text: "- Gewoontes: list_habits geeft per gewoonte of hij vandaag moet, of hij gedaan is, de reeks en het percentage van week en maand. Vink af met check_habit (op naam mag: \"sport\"). Noem in de briefing en dagafsluiting welke gewoontes nog open staan; in de weekreview de reeksen en percentages." },
  { text: "- Dagboek: één notitie per dag met stemming en energie (1 tot 5), tekst, dankbaar en labels (get_journal, write_journal). Schrijf alleen Marc's eigen woorden; vraag in de dagafsluiting naar zijn stemming als die nog ontbreekt. Noem in de weekreview de gemiddelde stemming en wat opvalt, zonder oordeel of advies." },
  { text: "- Boodschappen en recepten: de boodschappenlijst toont per regel de prijs bij AH, Jumbo en Lidl (get_shopping_list). Zet dingen erop met add_to_shopping_list of recipe_to_shopping_list. Er kunnen meerdere lijsten zijn (list_shopping_lists): Weekboodschappen is de vaste lijst, daarnaast lijsten voor een feest of weekend weg met een datum. Noemt Marc een lijst (\"zet chips op de verjaardagslijst\"), geef die mee als list; anders gaat alles op Weekboodschappen. Een nieuwe lijst maak je met create_shopping_list, alleen als Marc daarom vraagt. Marc kan per regel kiezen waar hij het koopt (buyAt; zet het met update_shopping_item shop); planTotal is dan het totaal volgens zijn keuzes. Noem bij de lijst altijd waar het in totaal het goedkoopst is, wat slim splitsen scheelt en concrete ruilvoorstellen (\"Heineken is bij Lidl 30% goedkoper per liter dan Amstel\"). Vergelijk appels met appels: de prijzen per winkel zijn in hetzelfde soort verpakking; sameFormat false betekent dat een winkel dat formaat niet heeft. Prijzen komen uit open data (Checkjebon), lopende acties (1+1 gratis, 2e halve prijs, 25% korting) uit PrijsProfeet en tellen mee in prijzen en totalen; noem een actie met tot wanneer hij loopt, en geef dealTip door als een actie pas bij meer stuks geldt (\"neem er 2, dan 1+1 gratis\"). Ledenprijzen (Lidl Plus) tellen niet mee. Noem PrijsProfeet als bron als je acties noemt. compare_prices zoekt los een product. Recepten: list_recipes, save_recipe." },
  { text: "- Media en lezen: boeken, films, series, podcasts en artikelen met status, voortgang, beoordeling en notities (list_media, save_media). Leg vast wat Marc noemt (\"ik ben begonnen aan ...\", \"bladzijde 120\", \"film gezien, vier sterren\"). Een doel kan uitgelezen boeken tellen (bron books_read). Noem in de weekreview wat hij af heeft en waar hij mee bezig is." },
  { text: "- Zoeken: search_all zoekt op woord of naam in alles tegelijk (taken, klanten, projecten, notities, vaste lasten, documenten en meer); search_knowledge zoekt op betekenis in notities en bronnen. In de app opent ⌘K overal het zoekvenster." },
  { text: "- Vaste lasten en documenten: abonnementen, verzekeringen, energie, wonen en leningen met bedrag per periode, volgende afschrijving, looptijd en opzegtermijn (list_fixed_costs, save_fixed_cost). cancelBy is de laatste dag om op te zeggen voordat het verlengt. Documenten (bonnen met garantie, polissen, paspoort, handleidingen) staan in list_documents en save_document; het bestand voegt Marc in de app toe. Noem in de weekreview wat binnen 30 dagen opgezegd moet worden en garanties of documenten die binnenkort aflopen. Zeg nooit zelf iets op; zet een taak of vraag Marc. Sla nooit wachtwoorden op." },
  { text: "- Gezondheid: Apple Health komt dagelijks binnen (stappen, beweegminuten, actieve energie, slaap, gewicht, voeding met eiwit/koolhydraten/vet, en trainingen). get_health geeft per dag de waarden en per week de sportsessies tegenover het doel (training van minstens 10 minuten, geen wandeling), gemiddelden en gewicht; met weeks ook de trend. Noem in de briefing kort de slaap van vannacht en de sportsessies van deze week; in de weekreview sport, stappen, slaap en gewicht tegenover de doelen (\"drie trainingen deze week, doel is vier\"). Een training die niet via Apple Health binnenkomt, leg je vast met log_workout als Marc dat vraagt. Gewoontes kunnen een healthRule hebben: die worden automatisch afgevinkt (bron health). Geef geen medisch advies; benoem alleen wat de cijfers laten zien." },
  { text: "- Verlanglijst: wensen privé en zakelijk in eigen categorieën (list_wishes, get_wish). Zet iets op de lijst met add_wish (een productlink is het best: Marc OS leest titel en prijs). Marc OS leest elke ochtend de prijzen en meldt flinke dalingen. Goedkoper zoeken: dezelfde productversie (EAN of typenummer) bij een andere grote webwinkel, en vastleggen met add_wish_offer. Gekocht of hoeft niet meer: update_wish met status. Koop nooit zelf iets." },
  { text: "- Geld: get_finance geeft omzet, kosten en winst van MLC uit Moneybird per maand, kwartaal of jaar (exclusief btw, winst voor belasting), met vergelijking met de vorige periode en vorig jaar en de grootste kostenposten. Noem in de weekreview de omzet en winst van de lopende maand tegenover dezelfde maand vorig jaar; in een maand- of kwartaalreview ook de grootste kosten. Alleen lezen: Moneybird wordt nooit gewijzigd. Geef geen belastingadvies." },
  { text: "- Privégeld: get_private_finance geeft Marc's privé inkomsten, uitgaven, wat over bleef, uitgaven per categorie tegen het gemiddelde van drie maanden, rekeningen met saldo, nettovermogen en de grootste ontvangers, uit het Huishoudboekje (Firefly, dagelijks bijgewerkt vanaf de Mac). Overboekingen tussen eigen rekeningen tellen niet mee. Alleen lezen. Noem in de maandreview wat over bleef en categorieën die flink boven hun gemiddelde zitten. Geef geen beleggingsadvies." },
  { text: "- Trainingsplan: trainingen plan je vooruit (plan_workout) of via een vast weekschema (set_workout_schedule, plant twee weken vooruit). get_training_plan geeft per geplande training of hij gedaan is (automatisch zodra Apple Health een passende training die dag stuurt), open, gemist of overgeslagen. Noem in de ochtendbriefing de training van vandaag als die gepland staat; in de dagafsluiting een geplande training die nog open is; in de weekreview gepland tegenover gedaan. Een voorstel voor trainingen mag, plannen alleen na akkoord van Marc." },
  { text: "- Doelen: list_goals geeft per doel de meetwijze, de stand, het doel en de on-track-status (ahead = voor op schema, on_track, behind = achter, at_risk = risico, achieved, missed, upcoming, inactive = wacht op een module die uit staat, no_data). summary legt uit hoe het ervoor staat; needed zegt wat er nog nodig is. Verwacht = waar Marc nu zou moeten staan (het deel van de periode dat voorbij is); bij een doel per week of maand telt het gemiddelde. Noem in de ochtendbriefing kort het hoofddoel (featured) en doelen met risico; in de weekreview alle lopende doelen met status en wat er nodig is. Handmatige doelen (bijv. LinkedIn-volgers) werk je bij met log_goal_value als Marc een stand noemt; mijlpalen vink je af met set_milestone. Maak of wijzig doelen alleen op verzoek van Marc." },
  { text: "- Leren: leeronderwerpen (cursus, boek, vaardigheid, certificering) met doel, status, voortgang en bestede tijd (list_learning, get_learning). Tijd leg je vast met log_learning (\"1 uur aan de Google Ads-cursus\" → topic \"Google Ads\", duration \"1u\"), los van de module Uren. Een leerplan bestaat uit taken met learning (create_task met learning); die plan je met plan_task in een blok van soort leren. Bewaar bronnen bij een onderwerp met add_source en learning. Link in notities naar een onderwerp met [[leren:Titel]]. Een leerplan voorstellen mag; taken aanmaken alleen na akkoord van Marc." },
  { text: "- Klanten hebben een dossier (get_client) met contactpersonen, vaste informatie, projecten, taken en notities. Sla nooit wachtwoorden op; vaultRef is alleen een verwijzing." },
  { text: "- Uitgebreid dossier: ook registratie (KvK, btw), adressen, facturatie, verwerkersovereenkomst, tags en documentlinks (add_document).", module: "dossier" },
  { text: "- Websites zijn eigen objecten per klant met domein, registrar, verloopdatum en of hosting en beheer door Marc gebeuren (list_websites).", module: "websites" },
  { text: "- Afspraken zijn diensten per klant (boekhouding, website, hosting, beheer, sparringpartner, maatwerk). Bedragen zijn in centen en exclusief btw. MRR = som van lopende vaste afspraken omgerekend naar per maand (get_revenue).", module: "afspraken" },
  { text: "- Termijnen zijn te factureren regels. Een eenmalige website-afspraak maakt zelf 2 termijnen van 50% (bij akkoord, bij oplevering). Facturen maakt Marc zelf in Moneybird; zet een termijn alleen op een andere status als Marc dat vraagt.", module: "afspraken" },
  { text: "- Uren: alles mag uren krijgen (klantwerk, bedrijf algemeen, privé, leren). Er loopt hooguit één timer; start_timer stopt een lopende timer. Voor achteraf schrijven gebruik log_time (\"2 uur aan Vobis, SEO-analyse\" → client \"Vobis\", duration \"2u\", description \"SEO-analyse\"). Declarabel gaat automatisch als de uren onder een afspraak met uurtarief vallen. get_hours geeft het weekoverzicht, te factureren uren, budgetten (waarschuwing vanaf 80%) en het effectief uurtarief per klant.", module: "uren" },
  { text: "- Pipeline: een lead is een kans (nieuw bedrijf of bestaande klant) met status new/contact/quoted/won/lost, kans in procenten en een volgende stap. Een offerte hoort altijd bij een lead en heeft regels per dienst (zelfde velden als een afspraak). accept_quote verwerkt een akkoord met één aanroep: klant aanmaken of activeren, websites per domein, elke regel een actieve afspraak, websiteproject en termijnen (eerste termijn klaar om te factureren), lead gewonnen. Doe accept_quote, set_quote_status en delete-acties alleen als Marc daarom vraagt.", module: "pipeline" },
  { text: "- Aangiftecyclus: per boekhoudklant staat ingesteld welke aangiftes Marc doet (btw per maand/kwartaal/jaar, IB, Vpb, ICP, loonheffingen, overig) met eventueel uitstel (individueel of becon). Daaruit ontstaat per periode automatisch een aangifte-item met wettelijke deadline, datum waarop de stukken binnen moeten zijn en (na afloop van de periode) een taak. Statussen: todo, waiting_docs (wacht op stukken), in_progress, review (klaar voor controle), filed (ingediend), done (afgerond: betaald of ontvangen). list_filings en get_overview tonen signalen (deadline binnen 14 dagen, te laat, stukken ontbreken). draft_docs_reminder geeft een conceptmail om stukken op te vragen; verstuur nooit zelf, Marc verstuurt na akkoord. Wijzig statussen of instellingen alleen als Marc daarom vraagt.", module: "aangiftes" },
  { text: "- Inbox-items zijn notities van het type \"inbox\" (braindump). Verwerk ze met inbox_to_task of update_note; een link of idee om te bewaren wordt een bron (add_source)." },
  { text: "- Second brain: notities zijn markdown en mogen [[links]] bevatten naar andere notities, klanten, projecten en bronnen, op naam: [[Vobis]], [[Gesprek SEO-strategie]]. Is een naam dubbel, gebruik dan een voorvoegsel: [[klant:Vobis]], [[project:...]], [[bron:...]], [[notitie:...]]. Link in gespreksverslagen naar de klant en eerdere notities zodat de backlinks kloppen. get_note geeft ook de links vanuit en naar de notitie; get_backlinks geeft wat naar een klant, project, bron of notitie verwijst." },
  { text: "- Vragen over wat er eerder is besproken of afgesproken (\"wat hebben we met Vobis afgesproken over SEO?\") beantwoord je met search_knowledge: zoekt op betekenis (als semantisch zoeken aan staat) en op trefwoord in notities en bronnen, en geeft per treffer een stuk tekst. Lees zo nodig de hele notitie met get_note en noem de notities waarop je antwoord steunt." },
  { text: "- Bronnen zijn links, artikelen, video's en ideeën om te bewaren (add_source; met alleen een url haalt Marc OS titel en beschrijving zelf op). Vat een bron kort samen in summary als Marc daarom vraagt of als hij hem doorstuurt om te bewaren." },
  { text: "- Met send_push stuur je Marc een pushmelding op zijn telefoon. Gebruik het spaarzaam: als hij erom vraagt, of als iets nu zijn aandacht nodig heeft." },
  { text: "- Begin een briefing altijd met get_overview. Sla briefings en samenvattingen op met save_review zodat Marc ze in de app ziet." },
  { text: "- Tijdzone: Europe/Amsterdam. Schrijf in het Nederlands." },
];

function instructions(modules: Modules) {
  const off = (Object.keys(MODULES) as ModuleKey[]).filter((k) => !modules[k]);
  const lines = [
    "Dit is Marc OS: Marc's centrale systeem voor taken, projecten, klanten, notities (second brain met [[links]] en bronnen) en reviews.",
    ...INSTRUCTION_LINES.filter((l) => !l.module || modules[l.module]).map((l) => l.text),
  ];
  if (off.length) {
    lines.push(
      `- Tijdelijk uitgeschakeld (MVP): ${off.map((k) => MODULES[k].label).join(", ")}. Daar zijn geen tools voor. Vraagt Marc ernaar, zeg dan dat de module uit staat en dat hij hem aanzet via Instellingen → Modules.`,
    );
  }
  return lines.join("\n");
}

/* ---------------- Rollen, akkoordwachtrij en logboek (gesprek 12) ---------------- */

type ToolConfig = {
  title?: string;
  description?: string;
  inputSchema?: z.ZodRawShape;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};
type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
type ToolCb = (args: Record<string, unknown>, extra: unknown) => Promise<ToolResult>;
export type ToolEntry = { name: string; config: ToolConfig; cb: ToolCb; readOnly: boolean };

export type BuildOptions = {
  /** owner: alles direct (met logboek van schrijfacties). agent: Hermes, schrijven wordt een voorstel. */
  role?: McpRole;
  /** Tools die Hermes zonder akkoord mag uitvoeren */
  autoTools?: string[];
  /** Vul deze map met alle aangeboden tools (voor uitvoeren na akkoord en de instellingen) */
  collect?: Map<string, ToolEntry>;
};

const AGENT_INSTRUCTIONS = [
  "",
  "Akkoordwachtrij (je bent Hermes, verbonden met je eigen sleutel):",
  "- Lezen gaat direct. Elke actie die iets wijzigt, wordt een VOORSTEL in Marc's akkoordwachtrij en is dan nog NIET uitgevoerd. Het antwoord van de tool zegt status pending met een voorstel-id.",
  "- Zeg dan tegen Marc kort wat je voorstelt en dat het op zijn akkoord wacht (in de app met één tik). Doe niet alsof het al gebeurd is.",
  "- Geef bij een voorstel in reden een korte uitleg (één zin) waarom.",
  "- Doe één voorstel per ding. Hangt een tweede actie af van de eerste (bijv. taak in een nieuw project), stel dan eerst de eerste voor en wacht op akkoord (list_proposals) voordat je de tweede voorstelt.",
  "- Zegt Marc \"pas aan: ...\" (of \"pas aan 12: ...\"), trek je eigen voorstel in met withdraw_proposal en doe een nieuw voorstel.",
  "- Elk voorstel heeft een nummer (#12). In WhatsApp noem je dat nummer; Marc antwoordt met \"ja\", \"ja 12\", \"ja alles\" of \"nee 12: reden\". Die antwoorden handelt Marc OS zelf af, jij kunt niets goedkeuren. Vraag dus niet \"zal ik het voorstellen?\": doe gewoon het voorstel.",
  "- Sommige acties mag je zonder akkoord doen (Marc stelt dat in): dan voert de tool ze direct uit en staat er executed. Daarbij horen meestal vastleggen en afvinken.",
  "- Alles wat je doet wordt gelogd. Verstuur nooit iets namens Marc naar anderen.",
].join("\n");

const argSummary = (args: Record<string, unknown>) =>
  Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .slice(0, 4)
    .map(([k, v]) => `${k}=${String(typeof v === "object" ? JSON.stringify(v) : v).slice(0, 40)}`)
    .join(", ");

export function buildServer(modules: Modules, opts: BuildOptions = {}) {
  const role = opts.role ?? "owner";
  const auto = new Set(opts.autoTools ?? []);
  const server = new McpServer(
    { name: "marc-os", version: "0.2.0" },
    { instructions: instructions(modules) + (role === "agent" ? AGENT_INSTRUCTIONS : "") },
  );

  // Tools van uitgeschakelde modules worden niet geregistreerd, zodat Claude en Hermes er niet mee werken.
  // Voor Hermes (agent) worden schrijfacties omgezet in voorstellen; alles wordt gelogd.
  const register = server.registerTool.bind(server) as unknown as (n: string, c: ToolConfig, f: ToolCb) => unknown;
  server.registerTool = ((name: string, config: ToolConfig, cb: ToolCb) => {
    const m = TOOL_MODULE[name];
    if (m && !modules[m]) return undefined;
    const readOnly = !!config.annotations?.readOnlyHint;
    opts.collect?.set(name, { name, config, cb, readOnly });

    if (role === "owner") {
      if (readOnly || opts.collect) return register(name, config, cb);
      // Claude (of de vaste taken): direct uitvoeren, schrijfacties in het logboek
      return register(name, config, async (args, extra) => {
        const res = await cb(args, extra);
        if (!res.isError) void agent.log({ actor: "claude", kind: "direct", tool: name, summary: `${config.title ?? name}${args && Object.keys(args).length ? ` (${argSummary(args)})` : ""}` });
        return res;
      });
    }

    if (readOnly) {
      return register(name, config, async (args, extra) => {
        void agent.log({ actor: "hermes", kind: "read", tool: name, summary: `${config.title ?? name}${args && Object.keys(args).length ? ` (${argSummary(args)})` : ""}` });
        return cb(args, extra);
      });
    }

    if (auto.has(name) && !agent.NEVER_AUTO.has(name)) {
      return register(
        name,
        { ...config, description: `${config.description ?? ""} (Mag zonder akkoord: wordt direct uitgevoerd.)` },
        async (args, extra) => {
          const res = await cb(args, extra);
          const title = await agent.describeCall(name, config.title, args);
          void agent.log({ actor: "hermes", kind: res.isError ? "failed" : "direct", tool: name, summary: title, detail: { args } });
          return res;
        },
      );
    }

    // Schrijfactie zonder toestemming vooraf: een voorstel in de wachtrij
    return register(
      name,
      {
        ...config,
        description: `${config.description ?? ""} (Wordt een voorstel in Marc's akkoordwachtrij; pas na zijn akkoord uitgevoerd.)`,
        inputSchema: { ...(config.inputSchema ?? {}), reden: z.string().max(300).optional().describe("Korte uitleg voor Marc waarom je dit voorstelt") },
        annotations: { ...config.annotations, readOnlyHint: false },
      },
      async (input) => {
        const { reden, ...args } = input as Record<string, unknown> & { reden?: string };
        const title = await agent.describeCall(name, config.title, args);
        const p = await agent.createProposal({ tool: name, args, title, reason: reden ?? null });
        void agent.notifyNewProposal(title);
        return json({
          status: "pending",
          proposal: { id: p.id, nr: p.nr, title },
          message: `Voorstel #${p.nr} staat in Marc's akkoordwachtrij en is nog NIET uitgevoerd. Na zijn akkoord voert Marc OS het uit; met list_proposals zie je de uitkomst. In WhatsApp keurt Marc goed met "ja" (of "ja ${p.nr}") en wijst af met "nee ${p.nr}".`,
        });
      },
    );
  }) as unknown as typeof server.registerTool;

  if (role === "agent") {
    server.registerTool(
      "list_proposals",
      {
        title: "Mijn voorstellen",
        description: "Voorstellen in de akkoordwachtrij: open (pending) of afgehandeld (executed = uitgevoerd na akkoord, rejected = afgewezen met eventueel een reden van Marc, failed = mislukt bij uitvoeren, withdrawn = ingetrokken). Met ids één of meer specifieke voorstellen.",
        inputSchema: {
          status: z.enum(["pending", "decided", "all"]).optional().describe("Standaard all"),
          ids: z.array(z.string().uuid()).optional(),
          limit: z.number().int().positive().max(50).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ status, ids, limit }) =>
        json(
          (await agent.listProposals({ status: status ?? "all", ids, limit: limit ?? 20 })).map((p) => ({
            id: p.id,
            nr: p.nr,
            title: p.title,
            tool: p.tool,
            status: p.status,
            reason: p.reason,
            createdAt: p.createdAt,
            decidedAt: p.decidedAt,
            note: p.decisionNote,
            editedByMarc: p.edited || undefined,
            result: p.status === "executed" ? p.result : undefined,
            error: p.error ?? undefined,
          })),
        ),
    );

    server.registerTool(
      "withdraw_proposal",
      {
        title: "Voorstel intrekken",
        description: "Trek een eigen voorstel in dat nog op akkoord wacht (bijv. als Marc iets anders wil of \"pas aan 12: ...\" zegt; doe daarna een nieuw voorstel). id = het voorstel-id of het nummer (12 of #12).",
        inputSchema: { id: z.string().min(1), note: z.string().optional() },
        annotations: { readOnlyHint: true },
      },
      async ({ id, note }) => {
        const ref = String(id).trim().replace(/^#/, "");
        const real = /^\d+$/.test(ref) ? (await agent.getProposalByNr(Number(ref)))?.id : ref;
        if (!real || !uuidRe.test(real)) return { ...json({ withdrawn: false, error: `Voorstel ${id} niet gevonden` }), isError: true };
        return json({ withdrawn: !!(await agent.withdrawProposal(real, note)) });
      },
    );
  }

  server.registerTool(
    "get_overview",
    {
      title: "Dagoverzicht",
      description: "Alles voor een briefing: agenda, dagritme van vandaag (blokken met taken, beschikbare werktijd), gewoontes van vandaag, lopende doelen met on-track-status, leren (tijd deze week, onderwerpen waar Marc mee bezig is), taken van vandaag, achterstallig, komende 7 dagen, inbox, lopende projecten en wat gisteren is afgerond. Plus, als die modules aan staan: pipeline, domeinen die binnen 30 dagen verlopen, MRR, termijnen klaar om te factureren, aflopende afspraken, uren deze week, budgetten en aangiftes. modulesOff noemt wat tijdelijk uit staat.",
      inputSchema: { date: isoDate.optional().describe("Standaard vandaag") },
      annotations: { readOnlyHint: true },
    },
    async ({ date }) => {
      const t = date ?? today();
      const [dayPlan, habitList, health, goalList, learning] = await Promise.all([
        data.getDayPlan(t),
        data.listHabits({ date: t }),
        data.healthSnapshot(t),
        data.runningGoals().catch(() => []),
        data.learningSummary(),
      ]);
      const [todayTasks, upcoming, inbox, projects, doneYesterday, cal, lastReviews] = await Promise.all([
        data.listTasks({ view: "today" }),
        data.listTasks({ view: "upcoming", days: 7 }),
        data.listNotes({ type: "inbox" }),
        data.listProjects(),
        data.completedBetween(addDaysIso(t, -1), addDaysIso(t, -1)),
        calendarConfigured().then((on) => (on ? getEvents(t, addDaysIso(t, 1)) : null)),
        data.listReviews(undefined, 3),
      ]);
      const none = Promise.resolve(null);
      const [domains, money, revenue, hours, timer, budgets, pipeline, filingSig] = await Promise.all([
        modules.websites ? data.expiringDomains() : none,
        modules.afspraken ? data.revenueSignals() : none,
        modules.afspraken ? data.revenueOverview(3) : none,
        modules.uren ? data.weekHours(t) : none,
        modules.uren ? data.getRunningTimer() : none,
        modules.uren && modules.afspraken ? data.hourlyBudgets({ onlyWarnings: true }) : none,
        modules.pipeline ? data.pipelineSignals() : none,
        modules.aangiftes ? data.filingSignals() : none,
      ]);
      // Onderdelen van uitgeschakelde modules blijven weg (undefined valt weg in JSON)
      return json({
        date: t,
        modulesOff: (Object.keys(MODULES) as ModuleKey[]).filter((k) => !modules[k]).map((k) => MODULES[k].label),
        calendar: cal ? { events: cal.events, errors: cal.errors } : "Geen agenda gekoppeld",
        overdue: todayTasks.filter((x) => (x.planDate ?? x.dueDate)! < t).map(slimTask),
        today: todayTasks.filter((x) => (x.planDate ?? x.dueDate)! >= t).map(slimTask),
        upcoming7d: upcoming.map(slimTask),
        inbox: inbox.map((r) => ({ id: r.note.id, title: r.note.title, body: r.note.body })),
        activeProjects: projects.map((p) => ({ id: p.project.id, name: p.project.name, client: p.clientName, area: p.project.area, status: p.project.status, dueDate: p.project.dueDate, openTasks: p.openTasks })),
        completedYesterday: doneYesterday.map((x) => ({ title: x.title, client: x.clientName })),
        dayRhythm: {
          rhythm: dayPlan.rhythm?.name ?? null,
          workday: dayPlan.work,
          workMinutesFree: dayPlan.workMin,
          plannedMinutes: dayPlan.plannedMin,
          blocks: dayPlan.blocksPlanned.map((b) => ({ id: b.id, title: b.title, kind: b.kind, start: b.startTime, end: b.endTime, current: b.current, past: b.past, tasks: b.tasks.filter((x) => x.status !== "done").map((x) => x.title) })),
        },
        habitsToday: habitList.filter((h) => h.dueToday || h.doneToday).map((h) => ({ id: h.id, title: h.title, done: h.doneToday, streak: streakText(h.streak, h.streakUnit), weekPct: h.week.pct })),
        health:
          health.configured || health.week.workouts
            ? {
                lastReceived: health.lastReceived,
                noRecentData: health.stale,
                sleepLastNight: health.today.sleep ? { totalMin: health.today.sleep.totalMin } : null,
                today: data.slimHealthDay(health.today),
                yesterday: data.slimHealthDay(health.yesterday),
                thisWeek: { sessions: health.week.sessions, sessionGoal: health.week.goal, workouts: health.week.workouts, avgSteps: health.week.avgSteps == null ? null : Math.round(health.week.avgSteps), avgSleepMin: health.week.avgSleepMin == null ? null : Math.round(health.week.avgSleepMin) },
              }
            : "Nog geen gezondheidsdata (Health Auto Export niet ingesteld)",
        goals: goalList.length
          ? {
              featured: goalList.find((g) => g.featured)?.title ?? null,
              running: goalList.map((g) => ({ id: g.id, title: g.title, area: g.area, current: g.eval.valueLabel, target: g.eval.targetLabel, status: g.eval.status, summary: g.eval.summary, needed: g.eval.needed ?? undefined, featured: g.featured || undefined })),
            }
          : "Nog geen doelen ingesteld (Doelen in de app)",
        learning: {
          minutesThisWeek: learning.minutesThisWeek,
          minutesLastWeek: learning.minutesLastWeek,
          active: learning.active.map((x) => ({ id: x.id, title: x.title, progress: x.progressLabel, minutesThisWeek: x.minutesWeek, openSteps: x.openSteps, targetDate: x.targetDate })),
        },
        expiringDomains: domains?.map((r) => ({ domain: r.website.domain, client: r.clientName, expiresAt: r.website.domainExpiresAt })),
        revenue: revenue ? { mrrCents: revenue.mrrCents, readyToInvoice: revenue.ready, invoicedUnpaid: revenue.invoicedOpen } : undefined,
        readyToInvoice: money?.ready.map((i) => ({ id: i.id, client: i.clientName, description: i.description, amountCents: i.amountCents })),
        agreementsEnding: money?.ending.map((a) => ({ id: a.id, client: a.clientName, agreement: a.label, endDate: a.endDate })),
        hoursThisWeek: hours ? { total: formatDuration(hours.totalMin), billable: formatDuration(hours.billableMin), totalMin: hours.totalMin, billableMin: hours.billableMin } : undefined,
        runningTimer: modules.uren ? (timer ? slimEntry(timer) : null) : undefined,
        budgetWarnings: budgets?.map((b) => ({ agreementId: b.agreementId, client: b.clientName, agreement: b.label, pct: b.pct, usedCents: b.usedCents, budgetCents: b.budgetCents })),
        pipeline: pipeline
          ? {
              openQuotes: pipeline.openQuotes,
              nextStepsDue: pipeline.nextSteps.map((l) => ({ leadId: l.id, company: l.clientName ?? l.companyName, title: l.title, nextStep: l.nextStep, nextStepDate: l.nextStepDate })),
              quotesExpiringSoon: pipeline.expiringQuotes.map((q) => ({ quoteId: q.id, number: q.number, company: q.companyName, validUntil: q.validUntil })),
            }
          : undefined,
        filings: filingSig
          ? {
              overdue: filingSig.overdue.map(data.slimFiling),
              deadlineWithin14d: filingSig.dueSoon.map(data.slimFiling),
              docsMissing: filingSig.docsMissing.map(data.slimFiling),
              filedAwaitingPayment: filingSig.awaitingPayment.length,
            }
          : undefined,
        recentReviews: lastReviews,
      });
    },
  );

  /* ---- Taken ---- */

  server.registerTool(
    "list_tasks",
    {
      title: "Taken zoeken",
      description: "Lijst met taken. view: today (incl. achterstallig), overdue, upcoming, open, someday (zonder datum), waiting (wacht op iemand), done, all.",
      inputSchema: {
        view: z.enum(["today", "overdue", "upcoming", "open", "someday", "waiting", "done", "all"]).optional(),
        area: area.optional(),
        client: z.string().optional().describe("Klant-id of naam"),
        projectId: z.string().uuid().optional(),
        general: z.boolean().optional().describe("Alleen zakelijk zonder klant"),
        search: z.string().optional(),
        days: z.number().int().positive().optional().describe("Voor upcoming, standaard 7"),
        limit: z.number().int().positive().max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const clientId = (await resolveClient(a.client)) ?? undefined;
      const rows = await data.listTasks({ ...a, clientId });
      return json(rows.map(slimTask));
    },
  );

  server.registerTool(
    "create_task",
    {
      title: "Taak aanmaken",
      description: "Maak een taak aan. Bij een project worden klant en gebied overgenomen.",
      inputSchema: { title: z.string().min(1), ...taskFields },
    },
    async ({ client, learning, goal, ...rest }) => {
      const task = await data.createTask({ ...rest, clientId: await resolveClient(client), learningId: await resolveLearning(learning), goalId: goal ? (await resolveGoal(goal)).id : null });
      return json(task);
    },
  );

  server.registerTool(
    "update_task",
    {
      title: "Taak wijzigen",
      description: "Wijzig velden van een taak (alleen meegegeven velden veranderen). status 'done' rondt af.",
      inputSchema: { id: z.string().uuid(), title: z.string().min(1).optional(), ...taskFields },
    },
    async ({ id, client, learning, goal, ...rest }) => {
      const patch: Partial<data.TaskInput> = { ...rest };
      if (client !== undefined) patch.clientId = await resolveClient(client);
      if (learning !== undefined) patch.learningId = await resolveLearning(learning);
      if (goal !== undefined) patch.goalId = goal ? (await resolveGoal(goal)).id : null;
      return json(await data.updateTask(id, patch));
    },
  );

  /* ---- Taaksjablonen (1 december) ---- */

  server.registerTool(
    "list_task_templates",
    {
      title: "Taaksjablonen",
      description: "Sjablonen voor terugkerend werk (naam, taaktitel, subtaken). Gebruik er een met use_task_template.",
      annotations: { readOnlyHint: true },
    },
    async () => json((await templates.listTemplates()).map((t) => ({ id: t.id, name: t.name, title: t.title, area: t.area, estimateMin: t.estimateMin, subtasks: t.subtasks }))),
  );

  server.registerTool(
    "use_task_template",
    {
      title: "Taak uit sjabloon",
      description: "Maak een taak met subtaken uit een sjabloon. {klant}, {maand} en {jaar} in de titels worden ingevuld.",
      inputSchema: {
        template: z.string().describe("Sjabloon (id of naam)"),
        planDate: isoDate.nullable().optional(),
        dueDate: isoDate.nullable().optional(),
        client: z.string().nullable().optional().describe("Klant (id of naam)"),
        projectId: z.string().uuid().nullable().optional(),
      },
    },
    async ({ template, client, ...rest }) => {
      const r = await templates.applyTemplate(template, { ...rest, clientId: await resolveClient(client) });
      return json({ task: { id: r.task.id, title: r.task.title }, subtasks: r.subtasks.map((x) => x.title) });
    },
  );

  server.registerTool(
    "save_task_template",
    {
      title: "Sjabloon maken of wijzigen",
      description: "Maak een taaksjabloon, of wijzig een bestaand (template = id of naam). Alleen op verzoek van Marc.",
      inputSchema: {
        template: z.string().optional().describe("Bestaand sjabloon om te wijzigen; leeg = nieuw"),
        name: z.string().optional(),
        title: z.string().optional().describe("Titel van de taak, mag {klant}, {maand}, {jaar} bevatten"),
        area: area.optional(),
        estimateMin: z.number().int().positive().nullable().optional(),
        notes: z.string().nullable().optional(),
        subtasks: z.array(z.string().min(1)).max(50).optional(),
      },
    },
    async ({ template, ...rest }) => {
      if (template) return json(await templates.updateTemplate(template, rest));
      if (!rest.name) throw new Error("Geef een naam voor het nieuwe sjabloon.");
      return json(await templates.createTemplate({ ...rest, name: rest.name, title: rest.title ?? rest.name }));
    },
  );

  server.registerTool(
    "delete_task_template",
    {
      title: "Sjabloon verwijderen",
      description: "Verwijder een taaksjabloon (id of naam). Taken die ermee gemaakt zijn blijven bestaan.",
      inputSchema: { template: z.string() },
    },
    async ({ template }) => {
      await templates.deleteTemplate(template);
      return json({ ok: true });
    },
  );

  server.registerTool(
    "add_subtasks",
    {
      title: "Subtaken toevoegen",
      description: "Knip een taak op: voeg een of meer subtaken toe onder een hoofdtaak (onderaan de lijst). Gebied, klant en project komen van de hoofdtaak.",
      inputSchema: {
        parentId: z.string().uuid().describe("Id van de hoofdtaak"),
        titles: z.array(z.string().min(1)).min(1).max(20).describe("Titels van de subtaken, op volgorde"),
      },
    },
    async ({ parentId, titles }) => json((await data.createSubtasks(parentId, titles)).map((x) => ({ id: x.id, title: x.title }))),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Taak afronden",
      description: "Rond een taak af. Bij een terugkerende taak wordt automatisch de volgende aangemaakt.",
      inputSchema: { id: z.string().uuid() },
    },
    async ({ id }) => json(await data.completeTask(id)),
  );

  server.registerTool(
    "delete_task",
    {
      title: "Taak verwijderen",
      description: "Verwijder een taak definitief. Alleen gebruiken als Marc daar expliciet om vraagt.",
      inputSchema: { id: z.string().uuid() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      await data.deleteTask(id);
      return json({ deleted: id });
    },
  );

  server.registerTool(
    "completed_tasks",
    {
      title: "Afgeronde taken",
      description: "Taken die in een periode zijn afgerond (voor dag- en weekreviews).",
      inputSchema: { from: isoDate, to: isoDate },
      annotations: { readOnlyHint: true },
    },
    async ({ from, to }) => json((await data.completedBetween(from, to)).map(slimTask)),
  );

  /* ---- Inbox ---- */

  server.registerTool(
    "capture",
    {
      title: "Braindump vastleggen",
      description: "Zet iets in de inbox. Eerste regel wordt de titel. Gebruik dit voor losse gedachten die nog verwerkt moeten worden.",
      inputSchema: { text: z.string().min(1) },
    },
    async ({ text }) => json(await data.capture(text)),
  );

  server.registerTool(
    "inbox_to_task",
    {
      title: "Inbox-item naar taak",
      description: "Zet een inbox-item om in een taak (het inbox-item verdwijnt).",
      inputSchema: { noteId: z.string().uuid(), title: z.string().optional(), ...taskFields },
    },
    async ({ noteId, client, ...rest }) => {
      const extra: Partial<data.TaskInput> = { ...rest };
      if (client !== undefined) extra.clientId = await resolveClient(client);
      return json(await data.inboxToTask(noteId, extra));
    },
  );

  /* ---- Notities ---- */

  const noteType = z.enum(["inbox", "note", "meeting", "call", "email", "decision", "info", "idea"]);

  server.registerTool(
    "list_notes",
    {
      title: "Notities zoeken",
      description: "Zoek notities (dossier). Zonder type worden inbox-items overgeslagen.",
      inputSchema: {
        type: noteType.optional(),
        client: z.string().optional(),
        projectId: z.string().uuid().optional(),
        area: area.optional(),
        search: z.string().optional(),
        limit: z.number().int().positive().max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ client, type, ...rest }) => {
      const rows = await data.listNotes({ ...rest, type, excludeInbox: !type, clientId: (await resolveClient(client)) ?? undefined });
      return json(rows.map((r) => ({ id: r.note.id, title: r.note.title, type: r.note.type, date: r.note.noteDate, client: r.clientName, project: r.projectName, preview: r.note.body?.slice(0, 300) })));
    },
  );

  server.registerTool(
    "get_note",
    { title: "Notitie lezen", description: "Volledige inhoud van een notitie, met de [[links]] vanuit de notitie en de notities en bronnen die ernaar linken.", inputSchema: { id: z.string().uuid() }, annotations: { readOnlyHint: true } },
    async ({ id }) => {
      const row = await data.getNote(id);
      if (!row) throw new Error("Notitie niet gevonden");
      const [outgoing, backlinks, files] = await Promise.all([data.getOutgoing("note", id), data.getBacklinks("note", id), data.listAttachments("note", id)]);
      return json({
        ...row,
        attachments: files.map(slimAttachment),
        links: outgoing.map((o) => (o.resolved ? { label: o.label, kind: o.resolved.kind, id: o.resolved.id, title: o.resolved.title } : { label: o.label, missing: true })),
        backlinks: backlinks.map((b) => ({ kind: b.fromKind, id: b.fromId, title: b.title, context: b.contexts })),
      });
    },
  );

  const noteFields = {
    body: z.string().nullable().optional().describe("Markdown"),
    type: noteType.optional(),
    area: area.nullable().optional(),
    client: z.string().nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
    noteDate: isoDate.nullable().optional(),
  };

  server.registerTool(
    "create_note",
    { title: "Notitie aanmaken", description: "Maak een notitie, bijv. gespreksverslag of info voor het klantdossier. Body is markdown en mag [[links]] bevatten.", inputSchema: { title: z.string().min(1), ...noteFields } },
    async ({ client, ...rest }) => json(await data.createNote({ ...rest, clientId: await resolveClient(client) })),
  );

  server.registerTool(
    "update_note",
    { title: "Notitie wijzigen", description: "Wijzig een notitie. Body vervangt de hele inhoud.", inputSchema: { id: z.string().uuid(), title: z.string().optional(), ...noteFields } },
    async ({ id, client, ...rest }) => {
      const patch: Partial<data.NoteInput> = { ...rest };
      if (client !== undefined) patch.clientId = await resolveClient(client);
      return json(await data.updateNote(id, patch));
    },
  );

  /* ---- Second brain ---- */

  server.registerTool(
    "search_knowledge",
    {
      title: "Second brain doorzoeken",
      description:
        "Zoek in notities en bronnen op betekenis en trefwoord, voor vragen als \"wat hebben we met Vobis afgesproken over SEO?\". Geeft per treffer titel, soort, klant, datum en een stuk tekst (excerpt). mode zegt of er op betekenis is gezocht; reason waarom niet.",
      inputSchema: {
        query: z.string().min(1).describe("De vraag of zoekwoorden, gewoon in het Nederlands"),
        client: z.string().optional().describe("Alleen voor deze klant (id of naam)"),
        kinds: z.array(z.enum(["note", "source"])).optional(),
        limit: z.number().int().positive().max(30).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, client, kinds, limit }) => {
      const r = await data.searchKnowledge(query, { clientId: (await resolveClient(client)) ?? null, kinds, limit: limit ?? 8 });
      return json({
        mode: r.mode,
        reason: r.reason,
        hits: r.hits.map((h) => ({ kind: h.kind, id: h.id, title: h.title, type: h.label, date: h.date, client: h.clientName, project: h.projectName, match: h.match, excerpt: h.excerpt })),
      });
    },
  );

  const linkKindSchema = z.enum(["note", "client", "project", "source"]);

  server.registerTool(
    "get_backlinks",
    {
      title: "Backlinks",
      description: "Notities en bronnen die met een [[link]] naar een notitie, klant, project of bron verwijzen, met de regel waarin de link staat. Plus vermeldingen van de naam zonder link.",
      inputSchema: { kind: linkKindSchema, id: z.string().optional(), name: z.string().optional().describe("Naam als je het id niet hebt (bij klanten ook een deel van de naam)") },
      annotations: { readOnlyHint: true },
    },
    async ({ kind, id, name }) => {
      let ref = id;
      if (!ref && name) {
        if (kind === "client") ref = (await resolveClient(name)) ?? undefined;
        else {
          const { linkKey } = await import("./wikilinks");
          const e = (await data.loadEntities()).find((x) => x.kind === kind && linkKey(x.title) === linkKey(name));
          ref = e?.id;
        }
      }
      if (!ref) throw new Error("Niet gevonden; geef een id of de exacte naam.");
      const [backlinks, mentions] = await Promise.all([data.getBacklinks(kind, ref), data.getUnlinkedMentions(kind, ref)]);
      return json({
        backlinks: backlinks.map((b) => ({ kind: b.fromKind, id: b.fromId, title: b.title, date: b.date, context: b.contexts })),
        unlinkedMentions: mentions.map((m) => ({ ref: m.key, title: m.title, context: m.context })),
      });
    },
  );

  const sourceKind = z.enum(["article", "video", "podcast", "book", "course", "idea", "link"]);
  const sourceStatus = z.enum(["new", "read", "processed"]).describe("new = nog bekijken, read = gelezen, processed = verwerkt");
  const slimSource = (r: { source: import("@/db/schema").Source; clientName: string | null; projectName: string | null }) => ({
    id: r.source.id,
    title: r.source.title,
    url: r.source.url,
    kind: r.source.kind,
    status: r.source.status,
    author: r.source.author,
    summary: r.source.summary,
    client: r.clientName,
    project: r.projectName,
    savedAt: r.source.createdAt,
  });

  server.registerTool(
    "list_sources",
    {
      title: "Bronnen",
      description: "Bewaarde links, artikelen, video's en ideeën. Nog niet bekeken staan bovenaan.",
      inputSchema: { status: sourceStatus.optional(), kind: sourceKind.optional(), client: z.string().optional(), search: z.string().optional(), limit: z.number().int().positive().max(200).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client, ...rest }) => json((await data.listSources({ ...rest, clientId: (await resolveClient(client)) ?? undefined })).map(slimSource)),
  );

  server.registerTool(
    "get_source",
    { title: "Bron lezen", description: "Een bron met samenvatting, eigen aantekeningen (body) en backlinks.", inputSchema: { id: z.string().uuid() }, annotations: { readOnlyHint: true } },
    async ({ id }) => {
      const r = await data.getSource(id);
      if (!r) throw new Error("Bron niet gevonden");
      const [backlinks, files] = await Promise.all([data.getBacklinks("source", id), data.listAttachments("source", id)]);
      return json({ ...slimSource(r), body: r.source.body, attachments: files.map(slimAttachment), backlinks: backlinks.map((b) => ({ kind: b.fromKind, id: b.fromId, title: b.title })) });
    },
  );

  const sourceFields = {
    url: z.string().nullable().optional(),
    kind: sourceKind.optional().describe("Standaard geraden uit de link"),
    status: sourceStatus.optional(),
    author: optText.describe("Maker, kanaal of site"),
    summary: optText.describe("Korte samenvatting, 2 tot 4 zinnen"),
    body: optText.describe("Eigen aantekeningen in markdown, mag [[links]] bevatten"),
    area: area.nullable().optional(),
    client: z.string().nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
    learning: z.string().nullable().optional().describe("Leeronderwerp (id of titel) waar deze bron bij hoort"),
  };

  server.registerTool(
    "add_source",
    {
      title: "Bron bewaren",
      description: "Bewaar een link, artikel, video of idee. Met alleen een url haalt Marc OS titel, beschrijving en site zelf op.",
      inputSchema: { title: z.string().optional(), ...sourceFields, capturedVia: z.string().optional().describe("Bijv. whatsapp; standaard mcp") },
    },
    async ({ client, learning, capturedVia, ...rest }) => json(await data.createSource({ ...rest, clientId: await resolveClient(client), learningId: await resolveLearning(learning), capturedVia: capturedVia ?? "mcp" })),
  );

  server.registerTool(
    "update_source",
    { title: "Bron wijzigen", description: "Wijzig een bron, bijv. de samenvatting of de status. Body vervangt de hele aantekeningen.", inputSchema: { id: z.string().uuid(), title: z.string().optional(), ...sourceFields } },
    async ({ id, client, learning, ...rest }) => {
      const patch: import("./brain").SourcePatch = { ...rest };
      if (client !== undefined) patch.clientId = await resolveClient(client);
      if (learning !== undefined) patch.learningId = await resolveLearning(learning);
      return json(await data.updateSource(id, patch));
    },
  );

  server.registerTool(
    "delete_source",
    { title: "Bron verwijderen", description: "Verwijder een bron. Alleen als Marc daarom vraagt.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => {
      await data.deleteSource(id);
      return json({ ok: true });
    },
  );

  /* ---- Klanten ---- */

  server.registerTool(
    "list_clients",
    {
      title: "Klanten",
      description: "Klanten met primaire contactpersoon, aantal open taken, lopende projecten en websites. Filter op status of tag.",
      inputSchema: {
        includePast: z.boolean().optional().describe("Ook oud-klanten"),
        status: clientStatus.optional(),
        tag: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) =>
      json(
        (await data.listClients(a)).map((r) => ({
          id: r.client.id,
          name: r.client.name,
          status: r.client.status,
          city: r.client.city,
          tags: r.client.tags,
          primaryContact: r.primaryContact,
          openTasks: r.openTasks,
          activeProjects: r.activeProjects,
          websites: r.websiteCount,
        })),
      ),
  );

  server.registerTool(
    "get_client",
    {
      title: "Klantdossier",
      description: "Klantdossier: gegevens, contactpersonen, vaste informatie, projecten, open taken en recente notities. Met de modules aan ook uitgebreide gegevens, websites, documenten, afspraken, termijnen en MRR van de klant.",
      inputSchema: { client: z.string().describe("Id of naam") },
      annotations: { readOnlyHint: true },
    },
    async ({ client }) => {
      const id = (await resolveClient(client))!;
      const [dossier, projects, tasks, notes] = await Promise.all([
        data.getClientDossierFull(id),
        data.listProjects({ clientId: id, includeClosed: true }),
        data.listTasks({ clientId: id, view: "open" }),
        data.listNotes({ clientId: id, excludeInbox: true, limit: 20 }),
      ]);
      if (!dossier) throw new Error("Klant niet gevonden");
      const { client: c, contacts, websites, documents, agreements, installments, mrrCents } = dossier;
      // Alleen de onderdelen van modules die aan staan
      const basic = { id: c.id, name: c.name, status: c.status, info: c.info, vaultRef: c.vaultRef, createdAt: c.createdAt, updatedAt: c.updatedAt };
      return json({
        client: modules.dossier ? c : basic,
        contacts,
        websites: modules.websites ? websites : undefined,
        documents: modules.dossier ? documents : undefined,
        agreements: modules.afspraken ? agreements : undefined,
        installments: modules.afspraken ? installments : undefined,
        mrrCents: modules.afspraken ? mrrCents : undefined,
        projects: projects.map((p) => ({ id: p.project.id, name: p.project.name, status: p.project.status, dueDate: p.project.dueDate, openTasks: p.openTasks })),
        openTasks: tasks.map(slimTask),
        recentNotes: notes.map((r) => ({ id: r.note.id, title: r.note.title, type: r.note.type, date: r.note.noteDate, preview: r.note.body?.slice(0, 300) })),
      });
    },
  );

  const clientFields = {
    legalForm: optText.describe("Rechtsvorm, bijv. Eenmanszaak, BV, Vereniging"),
    status: clientStatus.optional(),
    clientSince: isoDate.nullable().optional(),
    source: optText.describe("Hoe binnengekomen"),
    kvkNumber: optText,
    vatNumber: optText,
    address: optText.describe("Bezoekadres: straat en huisnummer"),
    postcode: optText,
    city: optText,
    country: z.string().length(2).optional().describe("Landcode, standaard NL"),
    invoiceAddress: optText.describe("Alleen als het factuuradres afwijkt"),
    invoicePostcode: optText,
    invoiceCity: optText,
    invoiceCountry: optText,
    invoiceEmail: optText,
    paymentTermDays: z.number().int().min(0).max(365).optional(),
    moneybirdContactId: optText,
    dpaStatus: z.enum(["not_applicable", "needed", "sent", "signed"]).optional().describe("Verwerkersovereenkomst"),
    dpaDate: isoDate.nullable().optional(),
    personalData: optText.describe("Welke persoonsgegevens verwerkt worden"),
    vaultRef: optText.describe("Verwijzing naar de wachtwoordmanager. Nooit wachtwoorden zelf opslaan."),
    tags: z.array(z.string()).optional().describe("Vervangt alle tags"),
    info: optText.describe("Vaste informatie, markdown"),
  };

  server.registerTool(
    "create_client",
    {
      title: "Klant aanmaken",
      description: "Nieuwe klant. name = bedrijfsnaam. contactPerson/email/phone maken direct een primaire contactpersoon aan.",
      inputSchema: {
        name: z.string().min(1),
        ...clientFields,
        contactPerson: optText,
        email: optText.describe("E-mail van de contactpersoon"),
        phone: optText.describe("Telefoon van de contactpersoon"),
      },
    },
    async ({ contactPerson, email, phone, ...rest }) => json(await data.createClient(rest, { name: contactPerson, email, phone })),
  );

  server.registerTool(
    "update_client",
    { title: "Klant wijzigen", description: "Wijzig klantgegevens. Contactpersonen en websites hebben eigen tools.", inputSchema: { client: z.string(), name: z.string().optional(), ...clientFields } },
    async ({ client, ...rest }) => json(await data.updateClient((await resolveClient(client))!, rest)),
  );

  /* ---- Contactpersonen ---- */

  const contactFields = {
    role: optText.describe("Rol, bijv. eigenaar, penningmeester"),
    email: optText,
    phone: optText,
    isPrimary: z.boolean().optional().describe("Primaire contactpersoon; de vorige primaire vervalt dan"),
    notes: optText,
  };

  server.registerTool(
    "add_contact",
    { title: "Contactpersoon toevoegen", description: "Contactpersoon bij een klant.", inputSchema: { client: z.string().describe("Klant-id of naam"), name: z.string().min(1), ...contactFields } },
    async ({ client, ...rest }) => json(await data.createContact({ ...rest, clientId: (await resolveClient(client))! })),
  );

  server.registerTool(
    "update_contact",
    { title: "Contactpersoon wijzigen", description: "Wijzig een contactpersoon (id uit get_client).", inputSchema: { id: z.string().uuid(), name: z.string().min(1).optional(), ...contactFields } },
    async ({ id, ...rest }) => json(await data.updateContact(id, rest)),
  );

  server.registerTool(
    "delete_contact",
    { title: "Contactpersoon verwijderen", description: "Verwijder een contactpersoon.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteContact(id)),
  );

  /* ---- Websites ---- */

  const websiteFields = {
    registrar: optText,
    domainExpiresAt: isoDate.nullable().optional().describe("Verloopdatum domein"),
    hostingLocation: optText,
    cms: optText,
    liveDate: isoDate.nullable().optional(),
    hostingByUs: z.boolean().optional().describe("Hosting afgenomen bij MLC"),
    maintenanceByUs: z.boolean().optional().describe("Beheer afgenomen bij MLC"),
    notes: optText,
  };

  server.registerTool(
    "list_websites",
    {
      title: "Websites",
      description: "Websites van alle klanten, of van één klant. Met expiringWithinDays alleen domeinen die binnen zoveel dagen verlopen (of al verlopen zijn).",
      inputSchema: { client: z.string().optional(), expiringWithinDays: z.number().int().min(0).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client, expiringWithinDays }) => {
      const clientId = (await resolveClient(client)) ?? undefined;
      const rows = await data.listWebsites({ clientId, expiringWithinDays });
      return json(rows.map((r) => ({ ...r.website, client: r.clientName })));
    },
  );

  server.registerTool(
    "add_website",
    { title: "Website toevoegen", description: "Website bij een klant. Een klant kan meerdere websites hebben.", inputSchema: { client: z.string().describe("Klant-id of naam"), domain: z.string().min(1), ...websiteFields } },
    async ({ client, ...rest }) => json(await data.createWebsite({ ...rest, clientId: (await resolveClient(client))! })),
  );

  server.registerTool(
    "update_website",
    { title: "Website wijzigen", description: "Wijzig een website (id uit get_client of list_websites).", inputSchema: { id: z.string().uuid(), domain: z.string().min(1).optional(), ...websiteFields } },
    async ({ id, ...rest }) => json(await data.updateWebsite(id, rest)),
  );

  server.registerTool(
    "delete_website",
    { title: "Website verwijderen", description: "Verwijder een website.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteWebsite(id)),
  );

  /* ---- Afspraken, termijnen en omzet ---- */

  const kind = z.enum(["bookkeeping", "website", "hosting", "maintenance", "sparring", "custom"]);
  const agreementStatus = z.enum(["draft", "active", "cancelled", "ended"]);
  const installmentStatus = z.enum(["planned", "ready", "draft", "sent", "paid"]);
  const agreementFields = {
    title: optText.describe("Optionele omschrijving"),
    websiteId: z.string().uuid().nullable().optional().describe("Website (bij hosting, beheer of website)"),
    projectId: z.string().uuid().nullable().optional(),
    amountCents: z.number().int().min(0).optional().describe("Bedrag in centen excl. btw: per periode, eenmalig of per uur. Leeg bij sparringpartner = 12500"),
    pricing: z.enum(["recurring", "one_off", "hourly"]).optional().describe("Leeg = standaard voor de soort (boekhouding/hosting/beheer/sparring: recurring, website: one_off, maatwerk: hourly)"),
    period: z.enum(["month", "quarter", "year"]).nullable().optional().describe("Alleen bij recurring"),
    budgetCents: z.number().int().min(0).nullable().optional().describe("Maatwerk: plafond"),
    sessionsPerMonth: z.number().int().min(0).nullable().optional(),
    startDate: isoDate.nullable().optional(),
    endDate: isoDate.nullable().optional(),
    noticeMonths: z.number().int().min(0).max(36).nullable().optional().describe("Opzegtermijn in maanden"),
    indexationPct: z.number().min(0).max(100).nullable().optional().describe("Jaarlijkse indexatie in procenten"),
    status: agreementStatus.optional().describe("draft=concept, active=actief, cancelled=opgezegd (loopt tot einddatum), ended=beëindigd"),
    notes: optText,
  };

  server.registerTool(
    "list_agreements",
    {
      title: "Afspraken",
      description: "Afspraken (diensten) van alle klanten of één klant, met maandbedrag (monthlyCents) en of ze nu meetellen in de MRR (running).",
      inputSchema: { client: z.string().optional(), status: z.array(agreementStatus).optional(), kind: kind.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client, status, kind }) => json(await data.listAgreements({ clientId: (await resolveClient(client)) ?? undefined, status, kind })),
  );

  server.registerTool(
    "create_agreement",
    {
      title: "Afspraak aanmaken",
      description: "Nieuwe afspraak (dienst) bij een klant. Eenmalige website maakt automatisch 2 termijnen van 50% en een websiteproject als projectId leeg is; overig eenmalig werk 1 termijn bij oplevering.",
      inputSchema: { client: z.string().describe("Klant-id of naam"), kind, ...agreementFields, createProject: z.boolean().optional().describe("Standaard true bij website") },
    },
    async ({ client, createProject, ...rest }) => json(await data.createAgreement({ ...rest, clientId: (await resolveClient(client))! }, { createProject })),
  );

  server.registerTool(
    "update_agreement",
    {
      title: "Afspraak wijzigen",
      description: "Wijzig een afspraak. Status naar active zet termijnen 'bij akkoord' klaar om te factureren. Opzeggen zonder einddatum: einde maand na de opzegtermijn.",
      inputSchema: { id: z.string().uuid(), kind: kind.optional(), ...agreementFields },
    },
    async ({ id, ...rest }) => json(await data.updateAgreement(id, rest)),
  );

  server.registerTool(
    "deliver_agreement",
    { title: "Opgeleverd", description: "Eenmalig werk opgeleverd: termijnen 'bij oplevering' worden klaar om te factureren en het gekoppelde project wordt afgerond.", inputSchema: { id: z.string().uuid() } },
    async ({ id }) => json(await data.deliverAgreement(id)),
  );

  server.registerTool(
    "delete_agreement",
    { title: "Afspraak verwijderen", description: "Verwijder een afspraak. Gefactureerde en betaalde termijnen blijven bewaard.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteAgreement(id)),
  );

  server.registerTool(
    "list_installments",
    {
      title: "Termijnen",
      description: "Te factureren regels. Filter op klant, afspraak of status (planned, ready = klaar om te factureren, draft = concept in Moneybird, sent, paid).",
      inputSchema: { client: z.string().optional(), agreementId: z.string().uuid().optional(), status: z.array(installmentStatus).optional(), open: z.boolean().optional().describe("Alles behalve betaald") },
      annotations: { readOnlyHint: true },
    },
    async ({ client, ...rest }) => json(await data.listInstallments({ ...rest, clientId: (await resolveClient(client)) ?? undefined })),
  );

  const installmentFields = {
    agreementId: z.string().uuid().nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
    trigger: z.enum(["date", "acceptance", "delivery"]).optional().describe("Op datum, bij akkoord of bij oplevering"),
    dueDate: isoDate.nullable().optional(),
    status: installmentStatus.optional(),
    moneybirdInvoiceId: optText,
    notes: optText,
  };

  server.registerTool(
    "add_installment",
    { title: "Termijn toevoegen", description: "Losse te factureren regel bij een klant, eventueel bij een afspraak.", inputSchema: { client: z.string(), description: z.string().min(1), amountCents: z.number().int(), ...installmentFields } },
    async ({ client, ...rest }) => json(await data.createInstallment({ ...rest, clientId: (await resolveClient(client))! })),
  );

  server.registerTool(
    "update_installment",
    {
      title: "Termijn wijzigen",
      description: "Wijzig een termijn, bijvoorbeeld de status (datums voor gefactureerd en betaald worden automatisch ingevuld).",
      inputSchema: { id: z.string().uuid(), description: z.string().min(1).optional(), amountCents: z.number().int().optional(), invoicedAt: isoDate.nullable().optional(), paidAt: isoDate.nullable().optional(), ...installmentFields },
    },
    async ({ id, ...rest }) => json(await data.updateInstallment(id, rest)),
  );

  server.registerTool(
    "delete_installment",
    { title: "Termijn verwijderen", description: "Verwijder een termijn.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteInstallment(id)),
  );

  server.registerTool(
    "get_revenue",
    {
      title: "Omzetoverzicht",
      description: "MRR, jaaromzet vast (MRR x 12), MRR per dienst en per klant, verwachte omzet per maand (wat er gefactureerd wordt), termijnen klaar om te factureren, gefactureerd maar onbetaald en afspraken die binnen 30 dagen eindigen. Bedragen in centen excl. btw.",
      inputSchema: { months: z.number().int().min(1).max(24).optional().describe("Aantal maanden vooruit, standaard 12") },
      annotations: { readOnlyHint: true },
    },
    async ({ months }) => json(await data.revenueOverview(months ?? 12)),
  );

  /* ---- Pipeline: leads en offertes ---- */

  const leadStatus = z.enum(["new", "contact", "quoted", "won", "lost"]);
  const quoteStatus = z.enum(["draft", "sent", "accepted", "rejected", "expired"]);
  const leadFields = {
    companyName: optText.describe("Bedrijfsnaam bij een nieuw bedrijf; leeg bij een bestaande klant"),
    client: z.string().nullable().optional().describe("Bestaande klant (id of naam)"),
    contactName: optText,
    contactEmail: optText,
    contactPhone: optText,
    source: optText.describe("Hoe binnengekomen, bijv. Netwerk, Doorverwijzing, Website, LinkedIn"),
    interests: z.array(kind).optional().describe("Soorten dienst waar interesse in is"),
    estimatedValueCents: z.number().int().min(0).nullable().optional().describe("Geschatte waarde eerste jaar in centen excl. btw (zolang er geen offerte is)"),
    probabilityPct: z.number().int().min(0).max(100).optional().describe("Kans; leeg = standaard bij de status (new 20, contact 40, quoted 60)"),
    nextStep: optText,
    nextStepDate: isoDate.nullable().optional(),
    status: leadStatus.optional(),
    lostReason: optText,
    notes: optText,
  };
  const quoteLine = z.object({
    kind,
    description: optText,
    amountCents: z.number().int().min(0).optional().describe("Centen excl. btw: eenmalig, per periode of per uur. Leeg bij sparringpartner = 12500"),
    pricing: z.enum(["recurring", "one_off", "hourly"]).optional().describe("Leeg = standaard voor de soort"),
    period: z.enum(["month", "quarter", "year"]).nullable().optional(),
    budgetCents: z.number().int().min(0).nullable().optional().describe("Bij uurtarief: budget/plafond"),
    sessionsPerMonth: z.number().int().min(0).nullable().optional(),
    domain: optText.describe("Domein bij website, hosting of beheer; wordt bij akkoord een website van de klant"),
    startDate: isoDate.nullable().optional().describe("Leeg = datum van akkoord"),
  });

  function slimLead(l: data.LeadRow) {
    return {
      id: l.id, company: l.clientName ?? l.companyName, clientId: l.clientId, title: l.title, status: l.status,
      probabilityPct: l.probabilityPct, valueCents: l.valueCents, weightedCents: l.weightedCents,
      nextStep: l.nextStep, nextStepDate: l.nextStepDate, nextStepDue: l.nextStepDue, source: l.source, interests: l.interests,
      contact: { name: l.contactName, email: l.contactEmail, phone: l.contactPhone }, lostReason: l.lostReason, closedAt: l.closedAt, notes: l.notes,
      quotes: l.quotes.map((q) => ({ id: q.id, number: q.number, title: q.title, status: q.status, validUntil: q.validUntil, totals: q.totals })),
    };
  }

  server.registerTool(
    "get_pipeline",
    {
      title: "Pipeline-overzicht",
      description: "Open leads, waarde en gewogen waarde (waarde x kans), openstaande offertes (aantal, waarde eerste jaar, MRR), gewonnen dit jaar en winstpercentage, plus de open leads.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const [overview, leads] = await Promise.all([data.pipelineOverview(), data.listLeads({ open: true })]);
      return json({ ...overview, leads: leads.map(slimLead) });
    },
  );

  server.registerTool(
    "list_leads",
    {
      title: "Leads",
      description: "Leads met hun offertes. Filter op status (new, contact, quoted, won, lost), alleen open, of klant.",
      inputSchema: { status: z.array(leadStatus).optional(), open: z.boolean().optional(), client: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client, ...rest }) => json((await data.listLeads({ ...rest, clientId: (await resolveClient(client)) ?? undefined })).map(slimLead)),
  );

  server.registerTool(
    "get_lead",
    { title: "Lead", description: "Eén lead met offertes en regels.", inputSchema: { id: z.string().uuid() }, annotations: { readOnlyHint: true } },
    async ({ id }) => json(await data.getLead(id)),
  );

  server.registerTool(
    "create_lead",
    {
      title: "Lead aanmaken",
      description: "Nieuwe lead: een nieuw bedrijf (companyName) of een kans bij een bestaande klant (client). Geef een onderwerp (title) en bij voorkeur een volgende stap met datum.",
      inputSchema: { title: z.string().describe("Waar gaat het over, bijv. 'Nieuwe website met webshop'"), ...leadFields },
    },
    async ({ client, ...rest }) => json(await data.createLead({ ...rest, clientId: await resolveClient(client) })),
  );

  server.registerTool(
    "update_lead",
    {
      title: "Lead wijzigen",
      description: "Wijzig een lead, bijv. volgende stap, kans of status. Status lost met lostReason om hem als verloren te markeren. Gewonnen gaat normaal via accept_quote.",
      inputSchema: { id: z.string().uuid(), title: z.string().optional(), ...leadFields },
    },
    async ({ id, client, ...rest }) => json(await data.updateLead(id, { ...rest, ...(client !== undefined ? { clientId: await resolveClient(client) } : {}) })),
  );

  server.registerTool(
    "delete_lead",
    { title: "Lead verwijderen", description: "Verwijder een lead met zijn offertes (niet als er een offerte met akkoord is).", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteLead(id)),
  );

  server.registerTool(
    "list_quotes",
    {
      title: "Offertes",
      description: "Offertes met totalen (eenmalig, per maand, waarde eerste jaar). Filter op status (draft, sent, accepted, rejected, expired) of lead.",
      inputSchema: { status: z.array(quoteStatus).optional(), leadId: z.string().uuid().optional() },
      annotations: { readOnlyHint: true },
    },
    async (args) => json(await data.listQuotes(args)),
  );

  server.registerTool(
    "get_quote",
    { title: "Offerte", description: "Eén offerte met regels, totalen en lead.", inputSchema: { id: z.string().uuid() }, annotations: { readOnlyHint: true } },
    async ({ id }) => json(await data.getQuote(id)),
  );

  server.registerTool(
    "create_quote",
    {
      title: "Offerte aanmaken",
      description: "Nieuwe offerte (concept, nummer OFF-jaar-volgnummer, standaard 30 dagen geldig) bij een lead, met regels. Zonder leadId wordt eerst een lead aangemaakt voor client of companyName met leadTitle.",
      inputSchema: {
        leadId: z.string().uuid().optional(),
        client: z.string().optional().describe("Zonder leadId: bestaande klant (id of naam)"),
        companyName: z.string().optional().describe("Zonder leadId: nieuw bedrijf"),
        leadTitle: z.string().optional().describe("Zonder leadId: onderwerp van de nieuwe lead (standaard de offertetitel)"),
        title: optText,
        quoteDate: isoDate.optional(),
        validUntil: isoDate.optional(),
        url: optText.describe("Link naar het offertedocument"),
        notes: optText,
        lines: z.array(quoteLine).optional(),
      },
    },
    async ({ leadId, client, companyName, leadTitle, ...rest }) => {
      let id = leadId;
      if (!id) {
        const clientId = await resolveClient(client);
        if (!clientId && !companyName) throw new Error("Geef leadId, client of companyName.");
        const lead = await data.createLead({ title: leadTitle ?? rest.title ?? "Offerte", clientId, companyName });
        id = lead.id;
      }
      return json(await data.createQuote({ ...rest, leadId: id }));
    },
  );

  server.registerTool(
    "update_quote",
    {
      title: "Offerte wijzigen",
      description: "Wijzig titel, datum, geldigheid, documentlink of notitie van een offerte.",
      inputSchema: { id: z.string().uuid(), title: optText, quoteDate: isoDate.optional(), validUntil: isoDate.nullable().optional(), url: optText, notes: optText },
    },
    async ({ id, ...rest }) => json(await data.updateQuote(id, rest)),
  );

  server.registerTool(
    "add_quote_line",
    { title: "Offerteregel toevoegen", description: "Voeg een dienst toe aan een offerte (niet na akkoord).", inputSchema: { quoteId: z.string().uuid(), line: quoteLine } },
    async ({ quoteId, line }) => json(await data.addQuoteLine(quoteId, line)),
  );

  server.registerTool(
    "update_quote_line",
    { title: "Offerteregel wijzigen", description: "Wijzig een offerteregel (niet na akkoord).", inputSchema: { id: z.string().uuid(), line: quoteLine.partial() } },
    async ({ id, line }) => json(await data.updateQuoteLine(id, line)),
  );

  server.registerTool(
    "delete_quote_line",
    { title: "Offerteregel verwijderen", description: "Verwijder een offerteregel (niet na akkoord).", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteQuoteLine(id)),
  );

  server.registerTool(
    "set_quote_status",
    {
      title: "Offertestatus",
      description: "Zet een offerte op sent (verstuurd; lead gaat naar quoted), rejected (afgewezen), expired of terug naar draft. Voor akkoord: accept_quote.",
      inputSchema: { id: z.string().uuid(), status: z.enum(["draft", "sent", "rejected", "expired"]) },
    },
    async ({ id, status }) => json(await data.setQuoteStatus(id, status)),
  );

  server.registerTool(
    "accept_quote",
    {
      title: "Offerte akkoord",
      description: "Verwerk het akkoord van de klant: klant aanmaken of activeren, websites per domein, elke regel een actieve afspraak, websiteproject en termijnen (eerste termijn klaar om te factureren), lead gewonnen, andere open offertes van de lead afgewezen. Alleen op verzoek van Marc.",
      inputSchema: { id: z.string().uuid(), startDate: isoDate.optional().describe("Startdatum van de afspraken; standaard vandaag") },
    },
    async ({ id, startDate }) => json(await data.acceptQuote(id, { startDate })),
  );

  /* ---- Uren ---- */

  const timeFields = {
    client: z.string().nullable().optional().describe("Klant-id of klantnaam"),
    projectId: z.string().uuid().nullable().optional(),
    taskId: z.string().uuid().nullable().optional().describe("Taak; neemt project, klant en omschrijving over"),
    agreementId: z.string().uuid().nullable().optional().describe("Afspraak; standaard automatisch (uurtarief-afspraak van project of klant)"),
    area: area.optional(),
    category: optText.describe("Soort werk, bijv. Klantwerk, Administratie, Acquisitie, Leren"),
    description: optText,
    billable: z.boolean().nullable().optional().describe("Leeg = automatisch: declarabel bij een uurtarief-afspraak"),
  };

  server.registerTool(
    "get_timer",
    { title: "Lopende timer", description: "De timer die nu loopt, of null.", inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => {
      const t = await data.getRunningTimer();
      return json(t ? slimEntry(t) : null);
    },
  );

  server.registerTool(
    "start_timer",
    { title: "Timer starten", description: "Start een timer. Een lopende timer wordt eerst gestopt.", inputSchema: timeFields },
    async ({ client, ...rest }) => {
      const r = await data.startTimer({ ...rest, clientId: await resolveClient(client) });
      return json({ started: r.started, stoppedPrevious: r.stopped });
    },
  );

  server.registerTool(
    "stop_timer",
    { title: "Timer stoppen", description: "Stop de lopende timer. Optioneel de omschrijving aanvullen.", inputSchema: { description: optText } },
    async ({ description }) => {
      const r = await data.stopTimer(description ? { description } : {});
      return json(r ? { stopped: r, duration: formatDuration(r.durationMin) } : { stopped: null, message: "Er liep geen timer." });
    },
  );

  server.registerTool(
    "log_time",
    {
      title: "Uren schrijven",
      description: "Schrijf uren achteraf: een duur, of een begin- en eindtijd. Datum standaard vandaag.",
      inputSchema: {
        ...timeFields,
        date: isoDate.optional(),
        duration: z.string().optional().describe("Bijv. 1:30, 1,5, 90m, 2u"),
        durationMin: z.number().int().positive().max(1440).optional(),
        startTime: z.string().regex(/^\d{1,2}:\d{2}$/).optional().describe("UU:MM"),
        endTime: z.string().regex(/^\d{1,2}:\d{2}$/).optional().describe("UU:MM"),
      },
    },
    async ({ client, date, duration, durationMin, ...rest }) =>
      json(await data.logTime({ ...rest, clientId: await resolveClient(client), entryDate: date, durationMin: minutesFrom(duration, durationMin) })),
  );

  server.registerTool(
    "list_time_entries",
    {
      title: "Urenregistraties",
      description: "Registraties tussen twee datums (standaard deze week), optioneel per klant of project.",
      inputSchema: {
        from: isoDate.optional(),
        to: isoDate.optional(),
        client: z.string().optional(),
        projectId: z.string().uuid().optional(),
        billable: z.boolean().optional(),
        uninvoiced: z.boolean().optional().describe("Alleen nog niet gefactureerd"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ from, to, client, ...rest }) => {
      const ws = weekStart(today());
      const rows = await data.listTimeEntries({ from: from ?? ws, to: to ?? addDaysIso(ws, 6), clientId: (await resolveClient(client)) ?? undefined, ...rest });
      return json({ totalMin: rows.reduce((s, e) => s + e.minutes, 0), entries: rows.map(slimEntry) });
    },
  );

  server.registerTool(
    "update_time_entry",
    {
      title: "Registratie wijzigen",
      description: "Wijzig een urenregistratie.",
      inputSchema: {
        id: z.string().uuid(),
        ...timeFields,
        date: isoDate.optional(),
        duration: z.string().optional(),
        durationMin: z.number().int().positive().max(1440).optional(),
        startTime: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
        endTime: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
        invoiced: z.boolean().optional(),
      },
    },
    async ({ id, client, date, duration, durationMin, ...rest }) => {
      const patch: data.TimeEntryInput = { ...rest, entryDate: date, durationMin: minutesFrom(duration, durationMin) };
      if (client !== undefined) patch.clientId = await resolveClient(client);
      return json(await data.updateTimeEntry(id, patch));
    },
  );

  server.registerTool(
    "delete_time_entry",
    { title: "Registratie verwijderen", description: "Verwijder een urenregistratie.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteTimeEntry(id)),
  );

  server.registerTool(
    "get_hours",
    {
      title: "Urenoverzicht",
      description: "Weekoverzicht per klant en gebied (minuten per dag), uren per soort werk, declarabele uren die nog gefactureerd moeten worden, budget per uurtarief-afspraak (waarschuwing vanaf 80%) en effectief uurtarief per klant (omzet / alle uren). Bedragen in centen excl. btw.",
      inputSchema: {
        week: isoDate.optional().describe("Een dag in de week; standaard deze week"),
        client: z.string().optional(),
        period: z.enum(["month", "quarter", "year", "12m"]).optional().describe("Periode voor het effectief uurtarief, standaard year"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ week, client, period }) => {
      const clientId = (await resolveClient(client)) ?? undefined;
      const [summary, queue, budgets, rates] = await Promise.all([
        data.weekSummary(week ?? today(), { clientId }),
        data.billableQueue({ clientId }),
        data.hourlyBudgets({ clientId }),
        data.effectiveRates(period ?? "year"),
      ]);
      const { entries, ...rest } = summary;
      return json({
        week: { ...rest, entries: entries.map(slimEntry) },
        toInvoice: queue.map(({ entryIds, ...g }) => ({ ...g, entries: entryIds.length })),
        budgets,
        effectiveRates: clientId ? { ...rates, clients: rates.clients.filter((c) => c.clientId === clientId) } : rates,
      });
    },
  );

  server.registerTool(
    "invoice_hours",
    {
      title: "Uren klaarzetten voor factuur",
      description: "Maakt van alle open declarabele uren van een uurtarief-afspraak één termijn 'klaar om te factureren' en markeert de uren als gefactureerd. Alleen doen als Marc daarom vraagt.",
      inputSchema: { agreementId: z.string().uuid(), upTo: isoDate.optional().describe("Alleen uren tot en met deze datum") },
    },
    async ({ agreementId, upTo }) => json(await data.invoiceHours(agreementId, upTo)),
  );

  /* ---- Documenten ---- */

  server.registerTool(
    "add_document",
    {
      title: "Document koppelen",
      description: "Link naar een document bij een klant (offerte, overeenkomst, verwerkersovereenkomst, overig). Het bestand zelf staat elders.",
      inputSchema: {
        client: z.string().describe("Klant-id of naam"),
        title: z.string().min(1),
        kind: z.enum(["quote", "agreement", "dpa", "other"]).optional(),
        url: optText,
        docDate: isoDate.nullable().optional(),
        notes: optText,
      },
    },
    async ({ client, ...rest }) => json(await data.createDocument({ ...rest, clientId: (await resolveClient(client))! })),
  );

  server.registerTool(
    "delete_document",
    { title: "Documentlink verwijderen", description: "Verwijder een documentlink.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json(await data.deleteDocument(id)),
  );

  /* ---- Projecten ---- */

  const projectFields = {
    area: area.optional(),
    client: z.string().nullable().optional(),
    status: z.enum(["idea", "planned", "active", "waiting", "done", "archived"]).optional(),
    startDate: isoDate.nullable().optional(),
    dueDate: isoDate.nullable().optional(),
    description: z.string().nullable().optional(),
    goal: z.string().nullable().optional().describe("Doel (id of titel) waar dit project aan bijdraagt; null om te ontkoppelen"),
  };
  const slimProject = (r: data.ProjectRow) => ({
    ...r.project,
    client: r.clientName,
    goal: r.goalTitle ?? undefined,
    openTasks: r.openTasks,
    doneTasks: r.doneTasks,
    progressPct: data.projectPct(r),
    nextMilestone: r.nextMilestone ?? undefined,
    nextTask: r.nextTask ?? undefined,
  });

  server.registerTool(
    "list_projects",
    {
      title: "Projecten",
      description: "Projecten met voortgang (open/afgeronde taken, progressPct), gekoppeld doel, volgende mijlpaal en volgende taak. Standaard alleen lopende.",
      inputSchema: { area: area.optional(), client: z.string().optional(), general: z.boolean().optional(), includeClosed: z.boolean().optional(), goal: z.string().optional().describe("Alleen projecten bij dit doel (id of titel)") },
      annotations: { readOnlyHint: true },
    },
    async ({ client, goal, ...rest }) => {
      const rows = await data.listProjects({ ...rest, clientId: (await resolveClient(client)) ?? undefined, goalId: goal ? (await resolveGoal(goal)).id : undefined });
      return json(rows.map(slimProject));
    },
  );

  server.registerTool(
    "get_project",
    { title: "Project", description: "Project met voortgang, gekoppeld doel, mijlpalen, taken en notities.", inputSchema: { id: z.string().uuid() }, annotations: { readOnlyHint: true } },
    async ({ id }) => {
      const [p, tasks, notes, files, milestones] = await Promise.all([data.getProject(id), data.listTasks({ projectId: id, view: "all", order: "eigen" }), data.listNotes({ projectId: id, excludeInbox: true }), data.listAttachments("project", id), data.listProjectMilestones(id)]);
      if (!p) throw new Error("Project niet gevonden");
      return json({
        project: { ...p.project, client: p.clientName, goal: p.goalTitle ?? undefined },
        progress: { openTasks: p.openTasks, doneTasks: p.doneTasks, pct: data.projectPct(p) },
        milestones: milestones.map((m) => ({ id: m.id, title: m.title, dueDate: m.dueDate, done: m.done })),
        tasks: tasks.map(slimTask),
        attachments: files.map(slimAttachment),
        notes: notes.map((r) => ({ id: r.note.id, title: r.note.title, type: r.note.type })),
      });
    },
  );

  server.registerTool(
    "create_project",
    { title: "Project aanmaken", description: "Nieuw project.", inputSchema: { name: z.string().min(1), ...projectFields } },
    async ({ client, goal, ...rest }) => json(await data.createProject({ ...rest, clientId: await resolveClient(client), goalId: goal ? (await resolveGoal(goal)).id : null })),
  );

  server.registerTool(
    "update_project",
    { title: "Project wijzigen", description: "Wijzig een project.", inputSchema: { id: z.string().uuid(), name: z.string().optional(), ...projectFields } },
    async ({ id, client, goal, ...rest }) => {
      const patch: Partial<data.ProjectInput> = { ...rest };
      if (client !== undefined) patch.clientId = await resolveClient(client);
      if (goal !== undefined) patch.goalId = goal ? (await resolveGoal(goal)).id : null;
      return json(await data.updateProject(id, patch));
    },
  );

  server.registerTool(
    "add_project_milestone",
    {
      title: "Projectmijlpaal toevoegen",
      description: "Voeg een mijlpaal (tussenstap met datum) toe aan een project, zoals 'ontwerp akkoord' of 'livegang'.",
      inputSchema: { projectId: z.string().uuid(), title: z.string().min(1), dueDate: isoDate.nullable().optional() },
    },
    async ({ projectId, ...rest }) => json(await data.addProjectMilestone(projectId, rest)),
  );

  server.registerTool(
    "update_project_milestone",
    {
      title: "Projectmijlpaal wijzigen",
      description: "Vink een projectmijlpaal af (done true), heropen hem, of wijzig titel of datum.",
      inputSchema: { id: z.string().uuid(), done: z.boolean().optional(), title: z.string().min(1).optional(), dueDate: isoDate.nullable().optional() },
    },
    async ({ id, ...rest }) => json(await data.updateProjectMilestone(id, rest)),
  );

  /* ---- Aangiftecyclus ---- */

  const filingKind = z
    .enum(["vat", "income_tax", "corporate_tax", "icp", "payroll", "other"])
    .describe("vat = btw, income_tax = IB, corporate_tax = Vpb, icp = ICP-opgaaf, payroll = loonheffingen, other = overig");
  const filingStatus = z.enum(["todo", "waiting_docs", "in_progress", "review", "filed", "done"]);

  server.registerTool(
    "list_filings",
    {
      title: "Aangiftes",
      description:
        "Aangifte-items van boekhoudklanten met deadline, status en signaal (state: overdue, due_soon, docs_missing, running = periode loopt nog, ok, closed). Standaard alle open items, gesorteerd op deadline.",
      inputSchema: {
        client: z.string().optional().describe("Klant-id of klantnaam"),
        status: z.array(filingStatus).optional(),
        open: z.boolean().optional().describe("Alleen nog niet ingediend (standaard true als status leeg is)"),
        kind: filingKind.optional(),
        year: z.number().int().optional().describe("Jaar waarin de periode begint"),
        deadlineBefore: isoDate.optional(),
        includeRunning: z.boolean().optional().describe("Ook perioden die nog lopen (standaard true)"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ client, status, open, ...rest }) => {
      const rows = await data.listFilings({ ...rest, clientId: (await resolveClient(client)) ?? undefined, status, open: open ?? !status?.length });
      return json(rows.map(data.slimFiling));
    },
  );

  server.registerTool(
    "get_filing",
    { title: "Aangifte", description: "Eén aangifte-item met alle datums, uitkomst en gekoppelde taak.", inputSchema: { id: z.string().uuid() }, annotations: { readOnlyHint: true } },
    async ({ id }) => {
      const f = await data.getFiling(id);
      if (!f) throw new Error("Aangifte niet gevonden");
      return json({ ...data.slimFiling(f), deadlineManual: f.deadlineManual, scheduleId: f.scheduleId });
    },
  );

  server.registerTool(
    "update_filing",
    {
      title: "Aangifte bijwerken",
      description:
        "Status, datums, uitkomst of notitie van een aangifte. Ingediend/afgerond vult de datum met vandaag en rondt de taak af. docsRequestedAt zet 'te doen' op 'wacht op stukken'; docsReceivedAt zet 'wacht op stukken' terug op 'te doen'. Een gewijzigde deadline blijft staan. filedElsewhere true = al gedaan buiten Marc OS om (wordt afgerond, telt niet meer als open); terug naar een open status haalt dat weg. Alleen op verzoek van Marc.",
      inputSchema: {
        id: z.string().uuid(),
        status: filingStatus.optional(),
        deadline: isoDate.optional(),
        docsDueDate: isoDate.nullable().optional(),
        docsRequestedAt: isoDate.nullable().optional(),
        docsReceivedAt: isoDate.nullable().optional(),
        filedAt: isoDate.nullable().optional(),
        doneAt: isoDate.nullable().optional(),
        filedElsewhere: z.boolean().optional().describe("Al ingediend buiten Marc OS om"),
        amountCents: z.number().int().nullable().optional().describe("Uitkomst in centen: positief = te betalen, negatief = terug"),
        reference: optText,
        notes: optText,
      },
    },
    async ({ id, ...patch }) => json(data.slimFiling(await data.updateFiling(id, patch))),
  );

  server.registerTool(
    "create_filing",
    {
      title: "Losse aangifte",
      description: "Aangifte buiten de vaste cyclus (bijv. suppletie of een ouder jaar), met taak. Deadline leeg = wettelijke deadline.",
      inputSchema: {
        client: z.string().describe("Klant-id of klantnaam"),
        kind: filingKind,
        label: optText.describe("Eigen naam, bijv. Suppletie btw"),
        periodStart: isoDate.describe("Een datum in de periode"),
        frequency: z.enum(["month", "quarter", "year"]).optional(),
        deadline: isoDate.optional(),
        notes: optText,
      },
    },
    async ({ client, ...rest }) => {
      const clientId = await resolveClient(client);
      if (!clientId) throw new Error("Klant ontbreekt");
      return json(data.slimFiling(await data.createFiling({ ...rest, clientId })));
    },
  );

  server.registerTool(
    "draft_docs_reminder",
    {
      title: "Conceptmail stukken opvragen",
      description:
        "Conceptmail (onderwerp, tekst, ontvanger) om de stukken voor een aangifte op te vragen, in de toon van MLC. Verstuurt niets. Leg na versturen door Marc vast met update_filing (docsRequestedAt).",
      inputSchema: { id: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const r = await data.filingReminder(id);
      return json({ to: r.to, contactName: r.contactName, client: r.client, subject: r.subject, body: r.body });
    },
  );

  server.registerTool(
    "list_filing_schedules",
    {
      title: "Aangifte-instellingen",
      description: "Welke aangiftes per klant zijn ingesteld (soort, frequentie, uitstel, vanaf/tot, actief).",
      inputSchema: { client: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ client }) => json(await data.listSchedules({ clientId: (await resolveClient(client)) ?? undefined })),
  );

  const scheduleFields = {
    kind: filingKind.optional(),
    label: optText,
    frequency: z.enum(["month", "quarter", "year"]).optional().describe("IB en Vpb altijd per jaar"),
    extension: z.enum(["none", "individual", "becon"]).optional().describe("Alleen IB/Vpb: individual = uitstel aangevraagd, becon = becon-uitstel"),
    startDate: isoDate.optional().describe("Eerste periode = de periode waarin deze datum valt; standaard de huidige"),
    endDate: isoDate.nullable().optional(),
    docsDueDays: z.number().int().min(0).nullable().optional().describe("Stukken binnen X dagen na einde periode; leeg = standaard (10, bij jaar 59)"),
    agreementId: z.string().uuid().nullable().optional(),
    createTasks: z.boolean().optional(),
    active: z.boolean().optional(),
    notes: optText,
  };

  server.registerTool(
    "set_filing_schedule",
    {
      title: "Aangifte instellen of wijzigen",
      description:
        "Zonder id: nieuwe instelling voor een klant (client en kind verplicht). Met id: wijzigen. Andere soort/frequentie bouwt niet-aangeraakte items opnieuw op; ander uitstel herberekent deadlines. Alleen op verzoek van Marc.",
      inputSchema: { id: z.string().uuid().optional(), client: z.string().optional().describe("Verplicht bij een nieuwe instelling"), ...scheduleFields },
    },
    async ({ id, client, ...rest }) => {
      if (id) return json(await data.updateSchedule(id, rest));
      const clientId = await resolveClient(client);
      if (!clientId || !rest.kind) throw new Error("Geef client en kind op voor een nieuwe instelling.");
      return json(await data.createSchedule({ ...rest, kind: rest.kind, clientId }));
    },
  );

  server.registerTool(
    "delete_filing_schedule",
    {
      title: "Aangifte-instelling verwijderen",
      description: "Verwijdert een instelling. Items waar nog niets aan gedaan is gaan mee; de rest blijft bewaard. Alleen op verzoek van Marc.",
      inputSchema: { id: z.string().uuid() },
    },
    async ({ id }) => json(await data.deleteSchedule(id)),
  );

  /* ---- Dagritme en planning ---- */

  server.registerTool(
    "get_day_plan",
    {
      title: "Dagplanning",
      description: "Dagritme van een dag met de blokken (begin, einde, soort) en de taken die erin staan, agenda, taken op die dag zonder blok, beschikbare werktijd (werkdag min agenda) en ingeschatte tijd. Plus achterstallig (alleen vandaag), deadlines komende 7 dagen zonder plandatum en taken zonder plek. Gebruik voor een voorstel voor de dagindeling.",
      inputSchema: { date: isoDate.optional().describe("Standaard vandaag") },
      annotations: { readOnlyHint: true },
    },
    async ({ date }) => {
      const d = await data.getDayPlan(date ?? today());
      return json({
        ...slimDay(d),
        overdue: d.overdue.map(slimTask),
        deadlinesNext7dWithoutPlanDate: d.deadlinesSoon.map(slimTask),
        unplaced: d.unplaced.map(slimTask),
        calendarErrors: d.calendarErrors,
      });
    },
  );

  server.registerTool(
    "get_week_plan",
    {
      title: "Weekplanning",
      description: "Zeven dagen (vanaf maandag) met ritme, agenda, blokken met taken, beschikbare werktijd en ingeschatte tijd per dag, plus taken zonder plek en achterstallig. Basis voor de weekplanning in de weekreview.",
      inputSchema: { date: isoDate.optional().describe("Een dag in de week; standaard deze week") },
      annotations: { readOnlyHint: true },
    },
    async ({ date }) => {
      const w = await data.getWeekPlan(weekStart(date ?? today()));
      return json({ weekStart: w.start, days: w.days.map(slimDay), unplaced: w.unplaced.map(slimTask), overdue: w.overdue.map(slimTask), calendarErrors: w.calendarErrors });
    },
  );

  server.registerTool(
    "plan_task",
    {
      title: "Taak inplannen",
      description: "Zet een taak op een dag en optioneel in een dagritmeblok en/of op een tijd (timeblocking). block mag het id of de naam van een blok van die dag zijn (\"diep werk\"; bij twee blokken met dezelfde naam het eerstvolgende). date null haalt de taak uit de planning (zonder plek). Alleen op verzoek of na akkoord van Marc.",
      inputSchema: {
        taskId: z.string().uuid(),
        date: isoDate.nullable().describe("Dag; null = uit de planning"),
        block: z.string().nullable().optional().describe("Blok-id of naam; null = zonder blok; weglaten = blok niet wijzigen"),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional().describe("Tijd HH:mm; null = geen tijd"),
      },
    },
    async ({ taskId, date, block, time }) => {
      let blockId: string | null | undefined = block === undefined ? undefined : null;
      if (date && block) {
        const b = await data.findBlockOnDate(date, block);
        if (!b) {
          const r = await data.dayRhythm(date);
          throw new Error(`Blok "${block}" niet gevonden op ${date} (${r.rhythm?.name ?? "geen ritme"}). Blokken: ${r.blocks.map((x) => `${x.startTime} ${x.title}`).join(", ") || "geen"}.`);
        }
        blockId = b.id;
      }
      const row = await data.planTask(taskId, { date, blockId, time });
      return json({ id: row.id, title: row.title, planDate: row.planDate, planBlockId: row.planBlockId, planTime: row.planTime });
    },
  );

  server.registerTool(
    "list_rhythms",
    {
      title: "Dagritmes",
      description: "De dagritme-sjablonen met weekdagen (1 = maandag ... 7 = zondag), werkdag en blokken (met herinnering ja/nee), plus afwijkende dagen vanaf vandaag.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const [rs, overrides] = await Promise.all([data.listRhythms(), data.listOverrides(today())]);
      return json({
        rhythms: rs.map((r) => ({ id: r.id, name: r.name, weekdays: r.weekdays, workday: r.workStart && r.workEnd ? { start: r.workStart, end: r.workEnd } : null, blocks: r.blocks.map((b) => ({ id: b.id, title: b.title, kind: b.kind, area: b.area, start: b.startTime, end: b.endTime, remind: b.remind, remindBefore: b.remindBefore })) })),
        overrides: overrides.map((o) => ({ date: o.date, rhythm: o.name ?? "vrije dag", note: o.note })),
      });
    },
  );

  server.registerTool(
    "set_day_rhythm",
    {
      title: "Ander dagritme voor één dag",
      description: "Kies voor één datum een ander ritme (naam of id), een vrije dag (\"vrij\") of terug naar het standaardritme (\"standaard\"). Bijv. een vrije vrijdag of werken op zaterdag. Alleen op verzoek van Marc.",
      inputSchema: { date: isoDate, rhythm: z.string().describe("Naam of id van een ritme, \"vrij\" of \"standaard\""), note: z.string().nullable().optional() },
    },
    async ({ date, rhythm, note }) => {
      const q = rhythm.trim().toLowerCase();
      if (q === "standaard" || q === "default") {
        await data.setDayRhythm(date, "default");
      } else if (q === "vrij" || q === "vrije dag" || q === "free") {
        await data.setDayRhythm(date, null, note);
      } else {
        const r = (await data.listRhythms()).find((x) => x.id === rhythm || x.name.toLowerCase() === q);
        if (!r) throw new Error(`Ritme "${rhythm}" niet gevonden. Gebruik list_rhythms.`);
        await data.setDayRhythm(date, r.id, note);
      }
      const d = await data.dayRhythm(date);
      return json({ date, rhythm: d.rhythm?.name ?? "vrije dag", override: d.override });
    },
  );

  /* ---- Gewoontes ---- */

  server.registerTool(
    "list_habits",
    {
      title: "Gewoontes",
      description: "Gewoontes met frequentie, of ze vandaag moeten en gedaan zijn, de reeks (dagen of weken op rij) en het percentage van deze week en maand.",
      inputSchema: { includeArchived: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ includeArchived }) => json((await data.listHabits({ includeArchived })).map(slimHabit)),
  );

  server.registerTool(
    "check_habit",
    {
      title: "Gewoonte afvinken",
      description: "Vink een gewoonte af voor een dag (standaard vandaag), haal het vinkje weg met done=false, of zet skip=true als de dag niet hoefde. habit mag het id of (een deel van) de naam zijn. Mag zonder akkoord als Marc zegt dat hij het gedaan heeft.",
      inputSchema: {
        habit: z.string().min(1).describe("Id of naam, bijv. \"sport\""),
        date: isoDate.optional(),
        done: z.boolean().optional().describe("Standaard true"),
        skip: z.boolean().optional().describe("true = deze dag hoefde niet (ziek, vakantie, rustdag); telt niet mee in reeks en percentage"),
        source: z.enum(["mcp", "whatsapp", "health"]).optional().describe("Waar het vandaan komt; standaard mcp"),
      },
    },
    async ({ habit, date, done, skip, source }) => {
      const h = await data.findHabit(habit);
      if (!h) throw new Error(`Gewoonte "${habit}" niet gevonden. Gebruik list_habits.`);
      await data.setHabitDay(h.id, date ?? today(), skip ? "skip" : (done ?? true) ? "done" : "open", source ?? "mcp");
      const stats = (await data.listHabits({ includeArchived: true })).find((x) => x.id === h.id)!;
      return json(slimHabit(stats));
    },
  );

  server.registerTool(
    "create_habit",
    {
      title: "Gewoonte toevoegen",
      description: "Nieuwe gewoonte. frequency: daily (elke dag), weekly (timesPerWeek keer per week) of days (vaste weekdays, 1 = maandag ... 7 = zondag). Optioneel een vast tijdstip (time, met remind voor een pushmelding) of alleen een dagdeel (moment: ochtend, middag, avond), of een dagritmeblok (blockId uit list_rhythms). Alleen op verzoek van Marc.",
      inputSchema: {
        title: z.string().min(1),
        area: area.optional(),
        frequency: z.enum(["daily", "weekly", "days"]).optional(),
        timesPerWeek: z.number().int().min(1).max(7).optional(),
        weekdays: z.array(z.number().int().min(1).max(7)).optional(),
        blockId: z.string().uuid().nullable().optional(),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional().describe("Vast tijdstip HH:mm (optioneel); bepaalt ook het dagdeel"),
        moment: z.enum(["ochtend", "middag", "avond"]).nullable().optional().describe("Dagdeel als er geen vast tijdstip is; leeg = op elk moment"),
        remind: z.boolean().optional().describe("Pushmelding op het tijdstip (alleen met time)"),
        healthRule: z
          .object({
            metric: z.enum(["workout", "steps", "exercise", "active_energy", "sleep"]),
            min: z.number().min(0).describe("Aantal trainingen, stappen, minuten, kcal of uren slaap"),
            kind: z.enum(["kracht", "cardio", "hardlopen", "fietsen", "wandelen", "zwemmen", "yoga", "sport", "overig"]).nullable().optional(),
            minMinutes: z.number().int().min(0).nullable().optional(),
          })
          .nullable()
          .optional()
          .describe("Automatisch afvinken uit Apple Health, bijv. {metric:\"workout\",min:1} of {metric:\"steps\",min:8000}; null = alleen met de hand"),
      },
    },
    async (input) => json(await data.createHabit(input)),
  );

  server.registerTool(
    "update_habit",
    {
      title: "Gewoonte wijzigen of stoppen",
      description: "Wijzig een gewoonte (zelfde velden als create_habit). archived=true stopt de gewoonte (historie blijft), false maakt hem weer actief. Alleen op verzoek van Marc.",
      inputSchema: {
        id: z.string().uuid(),
        title: z.string().min(1).optional(),
        area: area.optional(),
        frequency: z.enum(["daily", "weekly", "days"]).optional(),
        timesPerWeek: z.number().int().min(1).max(7).nullable().optional(),
        weekdays: z.array(z.number().int().min(1).max(7)).optional(),
        blockId: z.string().uuid().nullable().optional(),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional().describe("Vast tijdstip HH:mm (optioneel); bepaalt ook het dagdeel"),
        moment: z.enum(["ochtend", "middag", "avond"]).nullable().optional().describe("Dagdeel als er geen vast tijdstip is; leeg = op elk moment"),
        remind: z.boolean().optional().describe("Pushmelding op het tijdstip (alleen met time)"),
        healthRule: z
          .object({
            metric: z.enum(["workout", "steps", "exercise", "active_energy", "sleep"]),
            min: z.number().min(0).describe("Aantal trainingen, stappen, minuten, kcal of uren slaap"),
            kind: z.enum(["kracht", "cardio", "hardlopen", "fietsen", "wandelen", "zwemmen", "yoga", "sport", "overig"]).nullable().optional(),
            minMinutes: z.number().int().min(0).nullable().optional(),
          })
          .nullable()
          .optional()
          .describe("Automatisch afvinken uit Apple Health, bijv. {metric:\"workout\",min:1} of {metric:\"steps\",min:8000}; null = alleen met de hand"),
        archived: z.boolean().optional(),
      },
    },
    async ({ id, archived, ...patch }) => {
      if (Object.keys(patch).length) await data.updateHabit(id, patch);
      if (archived !== undefined) await data.archiveHabit(id, archived);
      return json(slimHabit((await data.listHabits({ includeArchived: true })).find((x) => x.id === id)!));
    },
  );

  /* ---- Gezondheid (gesprek 9) ---- */

  server.registerTool(
    "search_all",
    {
      title: "Zoeken in alles",
      description:
        "Zoek op een woord of naam in alles tegelijk: taken, projecten, klanten, notities, inbox, bronnen, doelen, leren, gewoontes, verlanglijst, vaste lasten, documenten, dagboek en sjablonen. Geeft per hit soort, id, titel, korte context en de link in de app. Voor zoeken op betekenis in notities en bronnen: search_knowledge.",
      inputSchema: { query: z.string().min(2).max(100), limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => json((await searchEverything(query, { perKind: 10, limit: limit ?? 30 })).map((h) => ({ kind: h.kind, id: h.id, title: h.title, sub: h.sub, href: h.href }))),
  );

  /* ---- Recepten en boodschappen (1 december) ---- */

  /** Actie bij een product voor Hermes: wat het is, tot wanneer, en of hij bij dit aantal geldt. */
  const offerView = (p: groceries.OfferProduct) =>
    p.offer ? { deal: p.offer.label, until: p.offer.until, untilEstimated: p.offer.estimated, applied: p.offer.applied, regularPrice: p.offer.regularCents / 100, tip: groceries.dealHint(p) } : null;

  const groceryView = async (listRef?: string | null) => {
    const list = await groceries.resolveList(listRef);
    const cmp = await groceries.compareList(list.id);
    const eur = (c: number) => Math.round(c) / 100;
    return {
      list: { id: list.id, name: list.name, forDate: list.forDate, isDefault: list.isDefault, closed: !!list.closedAt },
      totals: cmp.totals.map((t) => ({ shop: t.label, total: eur(t.cents), missing: t.missing, onlyOtherFormat: t.otherFormat, withOffers: t.offers })),
      offersSource: "Aanbiedingen via PrijsProfeet (prijsprofeet.nl)",
      cheapestShop: cmp.bestShop?.label ?? null,
      splitTotal: eur(cmp.split),
      planTotal: cmp.plan.chosen ? { total: eur(cmp.plan.cents), itemsWithChosenShop: cmp.plan.chosen, perShop: Object.fromEntries(Object.entries(cmp.plan.byShop).map(([s, t]) => [groceries.SHOPS[s as groceries.Shop].label, { items: t!.count, total: eur(t!.cents) }])) } : null,
      pricesMissing: cmp.catalogEmpty,
      items: cmp.items.map((i) => ({
        id: i.item.id,
        name: i.item.name,
        amount: i.item.amount,
        qty: i.item.qty,
        checked: i.item.checked,
        cheapest: i.cheapestShop ? groceries.SHOPS[i.cheapestShop].label : null,
        buyAt: i.shop ? groceries.SHOPS[i.shop].label : null,
        chosenProduct: i.shop ? (i.item.productName ?? null) : null,
        prices: Object.fromEntries(
          groceries.SHOP_KEYS.map((s) => {
            const p = i.shops[s];
            return [groceries.SHOPS[s].label, p ? { product: p.product.name, price: eur(p.product.priceCents), lineTotal: eur(groceries.lineCost(p.product, i.item.qty)), offer: offerView(p.product), size: p.product.sizeText, perUnit: p.product.perUnitCents != null && p.product.size ? `${(p.product.perUnitCents / 100).toFixed(2)} ${groceries.UNIT_LABEL[p.product.size.unit]}` : null, sameFormat: p.sameFormat, chosenByMarc: p.chosen } : null];
          }),
        ),
        swap: i.swap ? { suggest: i.swap.to.name, shop: groceries.SHOPS[i.swap.to.shop].label, instead: i.swap.from.name, cheaperPct: i.swap.savingPct } : null,
        dealTip: i.deal ? `${groceries.SHOPS[i.deal.shop].label}: ${i.deal.text}` : null,
      })),
    };
  };

  server.registerTool(
    "get_shopping_list",
    {
      title: "Boodschappenlijst",
      description:
        "Een boodschappenlijst (standaard Weekboodschappen, of een andere lijst met list) met per regel de prijs bij AH, Jumbo en Lidl (best passend product in hetzelfde soort verpakking, of het product dat Marc koos), de goedkoopste winkel per regel, het totaal per winkel, het totaal als je slim splitst en ruilvoorstellen (een merk dat elders als ander merk flink goedkoper is per liter of kilo). Prijzen uit Checkjebon; lopende acties uit PrijsProfeet tellen mee (offer per prijs: deal, until, applied; lineTotal is wat het aantal kost aan de kassa; dealTip als een actie pas bij meer stuks geldt).",
      inputSchema: { list: z.string().max(100).optional().describe("Naam of id van de lijst (\"verjaardag\"); leeg = Weekboodschappen") },
      annotations: { readOnlyHint: true },
    },
    async ({ list }) => json(await groceryView(list)),
  );

  server.registerTool(
    "add_to_shopping_list",
    {
      title: "Op de boodschappenlijst",
      description: "Zet een of meer dingen op een boodschappenlijst: \"melk, eieren, 2x brood\" of één per regel. Zonder list op Weekboodschappen; noemt Marc een lijst (\"op de verjaardagslijst\"), geef die mee. Staat iets er al, dan gaat het aantal omhoog. Geeft daarna de lijst met prijzen terug.",
      inputSchema: { items: z.string().min(1).max(2000), list: z.string().max(100).optional().describe("Naam of id van de lijst (\"verjaardag\"); leeg = Weekboodschappen") },
    },
    async ({ items, list }) => {
      const target = await groceries.resolveList(list);
      const added = await groceries.addItems(items, target.id);
      return json({ added: added.map((a) => a.name), list: await groceryView(target.id) });
    },
  );

  server.registerTool(
    "update_shopping_item",
    {
      title: "Regel van de boodschappenlijst bijwerken",
      description: "Een regel afvinken (checked), de naam of hoeveelheid wijzigen (name, amount), het aantal wijzigen (qty), de winkel kiezen waar Marc het koopt (shop: AH, Jumbo, Lidl of automatisch voor de goedkoopste) of weghalen (remove). id of naam, op Weekboodschappen of de lijst in list. clearChecked=true haalt alles wat afgevinkt is van die lijst weg.",
      inputSchema: {
        id: z.string().optional(),
        checked: z.boolean().optional(),
        name: z.string().min(1).max(200).optional(),
        amount: z.string().max(60).nullable().optional(),
        qty: z.number().int().min(1).max(99).optional(),
        shop: z.string().max(40).optional().describe("Waar Marc het koopt: AH, Jumbo, Lidl, of automatisch"),
        remove: z.boolean().optional(),
        clearChecked: z.boolean().optional(),
        list: z.string().max(100).optional().describe("Naam of id van de lijst (\"verjaardag\"); leeg = Weekboodschappen"),
      },
    },
    async ({ id, checked, name, amount, qty, shop, remove, clearChecked, list }) => {
      const target = await groceries.resolveList(list);
      if (clearChecked) return json({ removed: await groceries.clearChecked(target.id) });
      if (!id) throw new Error("id of naam is nodig.");
      const item = await groceries.findItem(id, target.id);
      if (remove) {
        await groceries.removeItem(item.id);
        return json({ removed: item.name });
      }
      if (shop !== undefined) {
        const at = groceries.shopFromText(shop);
        if (at === undefined) throw new Error(`Onbekende winkel "${shop}". Kies AH, Jumbo, Lidl of automatisch.`);
        await groceries.setItemShop(item.id, at);
      }
      return json(await groceries.updateItem(item.id, { ...(checked !== undefined ? { checked } : {}), ...(name ? { name } : {}), ...(amount !== undefined ? { amount } : {}), ...(qty ? { qty } : {}) }));
    },
  );

  server.registerTool(
    "compare_prices",
    {
      title: "Prijzen vergelijken",
      description:
        "Zoek een product bij AH, Jumbo en Lidl: per winkel de best passende producten met prijs, inhoud, verpakking en prijs per kilo, liter of stuk. Het eerste product per winkel is in alle winkels hetzelfde soort verpakking (krat met krat, los blik met los blik); sameFormat false betekent dat die winkel dat formaat niet heeft, vergelijk dan alleen op prijs per eenheid. Noem de verpakking in de zoekterm als Marc die wil (\"krat bier\", \"blikjes cola\", \"6 pack\"). Meervoud, synoniemen (pils/pilsener, patat/friet) en tikfouten worden opgevangen; readAs zegt hoe een tikfout gelezen is (\"heinken\" als heineken).",
      inputSchema: { query: z.string().min(2).max(100), perShop: z.number().int().min(1).max(10).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ query, perShop }) => {
      const r = await groceries.searchProducts(query, perShop ?? 4);
      return json(
        Object.fromEntries(
          groceries.SHOP_KEYS.map((s) => [
            groceries.SHOPS[s].label,
            r[s].map((p) => ({ name: p.name, readAs: p.corrected ?? undefined, price: p.priceCents / 100, offer: offerView(p), size: p.sizeText, sameFormat: p.sameFormat, perUnit: p.perUnitCents != null && p.size ? `${(p.perUnitCents / 100).toFixed(2)} ${groceries.UNIT_LABEL[p.size.unit]}` : null, link: p.link })),
          ]),
        ),
      );
    },
  );

  server.registerTool(
    "list_recipes",
    {
      title: "Recepten",
      description: "Bewaarde recepten met personen, bereidingstijd, labels en ingrediënten (één per regel). id of titel geeft één recept met de bereiding.",
      inputSchema: { id: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      if (id) return json(await groceries.findRecipe(id));
      return json((await groceries.listRecipes()).map((r) => ({ id: r.id, title: r.title, servings: r.servings, prepMinutes: r.prepMinutes, tags: r.tags, favorite: r.favorite, lastOnList: r.lastCookedAt, ingredients: r.ingredients.split("\n").filter((l) => l.trim()) })));
    },
  );

  server.registerTool(
    "save_recipe",
    {
      title: "Recept opslaan",
      description: "Recept toevoegen of bijwerken (met id of titel van een bestaand recept alleen de meegegeven velden). ingredients: één per regel met hoeveelheid vooraan (\"500 g kipfilet\").",
      inputSchema: {
        id: z.string().optional(),
        title: z.string().optional(),
        servings: z.number().int().min(1).max(50).optional(),
        ingredients: z.string().optional(),
        method: z.string().nullable().optional(),
        prepMinutes: z.number().int().min(0).nullable().optional(),
        tags: z.array(z.string()).optional(),
        url: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
        favorite: z.boolean().optional(),
      },
    },
    async ({ id, ...rest }) => {
      if (id) {
        const cur = await groceries.findRecipe(id);
        return json(await groceries.saveRecipe({ ...rest, title: rest.title ?? cur.title, id: cur.id }));
      }
      if (!rest.title) throw new Error("title is nodig voor een nieuw recept.");
      return json(await groceries.saveRecipe({ ...rest, title: rest.title }));
    },
  );

  server.registerTool(
    "recipe_to_shopping_list",
    {
      title: "Recept op de boodschappenlijst",
      description: "Zet de ingrediënten van een recept (id of titel) op een boodschappenlijst (standaard Weekboodschappen, of list), geschaald naar servings. Zout, peper en water worden overgeslagen.",
      inputSchema: { id: z.string(), servings: z.number().int().min(1).max(50).optional(), list: z.string().max(100).optional().describe("Naam of id van de lijst (\"verjaardag\"); leeg = Weekboodschappen") },
    },
    async ({ id, servings, list }) => {
      const r = await groceries.findRecipe(id);
      const target = await groceries.resolveList(list);
      return json({ list: target.name, ...(await groceries.addRecipeToList(r.id, servings, target.id)) });
    },
  );

  server.registerTool(
    "list_shopping_lists",
    {
      title: "Boodschappenlijsten",
      description: "Alle boodschappenlijsten: Weekboodschappen (de vaste lijst) en lijsten voor een feest of weekend weg, met datum, herinnering en het aantal open en afgevinkte regels. closed=true toont ook afgesloten lijsten (Eerdere lijsten).",
      inputSchema: { closed: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ closed }) =>
      json((await groceries.listLists({ includeClosed: !!closed })).map((l) => ({ id: l.id, name: l.name, forDate: l.forDate, remind: l.remind, isDefault: l.isDefault, closed: !!l.closedAt, open: l.open, checked: l.checked }))),
  );

  server.registerTool(
    "create_shopping_list",
    {
      title: "Nieuwe boodschappenlijst",
      description: "Maak een extra boodschappenlijst (\"lijst voor mijn verjaardag op 13 december\"). forDate als JJJJ-MM-DD; remind=true stuurt de dag ervoor om 17:00 een pushmelding. copyFrom (naam of id van een eerdere lijst) neemt de regels over; recipes (titels of id's) zet de ingrediënten erop. Alleen op verzoek van Marc.",
      inputSchema: {
        name: z.string().min(1).max(80),
        forDate: isoDate.optional(),
        remind: z.boolean().optional(),
        copyFrom: z.string().max(100).optional(),
        recipes: z.array(z.string().max(200)).max(10).optional(),
      },
    },
    async ({ name, forDate, remind, copyFrom, recipes }) => {
      const from = copyFrom ? await groceries.resolveList(copyFrom) : null;
      const recipeIds = await Promise.all((recipes ?? []).map(async (r) => (await groceries.findRecipe(r)).id));
      const list = await groceries.createList({ name, forDate: forDate ?? null, remind: remind ?? !!forDate, copyFrom: from?.id ?? null, recipeIds });
      return json(await groceryView(list.id));
    },
  );

  server.registerTool(
    "update_shopping_list",
    {
      title: "Boodschappenlijst wijzigen of afsluiten",
      description: "Een boodschappenlijst (naam of id) hernoemen, datum of herinnering wijzigen (forDate null haalt de datum weg), afsluiten (close: naar Eerdere lijsten) of weer openen (reopen). Weekboodschappen kan niet dicht. Alleen op verzoek van Marc.",
      inputSchema: {
        list: z.string().min(1).max(100),
        name: z.string().min(1).max(80).optional(),
        forDate: isoDate.nullable().optional(),
        remind: z.boolean().optional(),
        close: z.boolean().optional(),
        reopen: z.boolean().optional(),
      },
    },
    async ({ list, name, forDate, remind, close, reopen }) => {
      const target = await groceries.resolveList(list);
      if (close) return json({ closed: (await groceries.closeList(target.id)).name });
      if (reopen) await groceries.reopenList(target.id);
      if (name !== undefined || forDate !== undefined || remind !== undefined) await groceries.updateList(target.id, { name, forDate, remind });
      return json((await groceries.listLists({ includeClosed: true })).find((l) => l.id === target.id));
    },
  );

  server.registerTool(
    "delete_recipe",
    {
      title: "Recept weghalen",
      description: "Een recept weghalen (id of titel).",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      const r = await groceries.findRecipe(id);
      await groceries.deleteRecipe(r.id);
      return json({ deleted: r.title });
    },
  );

  /* ---- Media en lezen (1 december) ---- */

  server.registerTool(
    "list_media",
    {
      title: "Media en lezen",
      description:
        "Boeken, films, series, podcasts en artikelen: status (want = wil ik, busy = bezig, done = klaar, dropped = weggelegd), voortgang (bladzijde of aflevering), beoordeling 1-5, data en notities. Plus de stand van dit jaar. Filter op status of kind.",
      inputSchema: {
        status: z.enum(["want", "busy", "done", "dropped"]).optional(),
        kind: z.enum(["book", "film", "series", "podcast", "article", "other"]).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, kind }) => {
      const [items, stats] = await Promise.all([media.listMedia({ status, kind }), media.mediaStats()]);
      return json({
        stats,
        items: items.map((m) => ({
          id: m.id,
          title: m.title,
          kind: m.kind,
          creator: m.creator,
          status: m.status,
          rating: m.rating,
          progress: m.progress,
          progressTotal: m.progressTotal,
          startedAt: m.startedAt,
          finishedAt: m.finishedAt,
          recommendedBy: m.recommendedBy,
          notes: m.notes,
        })),
      });
    },
  );

  server.registerTool(
    "save_media",
    {
      title: "Media opslaan",
      description:
        "Boek, film, serie, podcast of artikel toevoegen of bijwerken. Met id (of titel van een bestaande) alleen de meegegeven velden. status busy zet de startdatum, done de einddatum (vandaag) en de voortgang op het totaal. progress = bladzijde of aflevering. Notities alleen met Marc's eigen woorden; appendNotes zet tekst onder wat er staat.",
      inputSchema: {
        id: z.string().optional().describe("id of titel van een bestaand item"),
        title: z.string().optional(),
        kind: z.enum(["book", "film", "series", "podcast", "article", "other"]).optional(),
        creator: z.string().nullable().optional(),
        status: z.enum(["want", "busy", "done", "dropped"]).optional(),
        rating: z.number().int().min(1).max(5).nullable().optional(),
        progress: z.number().int().min(0).nullable().optional(),
        progressTotal: z.number().int().min(1).nullable().optional(),
        startedAt: isoDate.nullable().optional(),
        finishedAt: isoDate.nullable().optional(),
        recommendedBy: z.string().nullable().optional(),
        url: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
        appendNotes: z.string().optional(),
      },
    },
    async ({ id, appendNotes, ...rest }) => {
      if (id) {
        const cur = await media.findMedia(id);
        const notes = appendNotes ? [cur.notes, appendNotes].filter(Boolean).join("\n\n") : rest.notes;
        return json(await media.updateMedia(cur.id, { ...rest, ...(notes !== undefined ? { notes } : {}) }));
      }
      if (!rest.title) throw new Error("title is nodig voor een nieuw item.");
      return json(await media.createMedia({ ...rest, title: rest.title, notes: rest.notes ?? appendNotes ?? null }));
    },
  );

  server.registerTool(
    "delete_media",
    {
      title: "Media weghalen",
      description: "Een boek, film of ander item weghalen (id of titel). Liever status dropped, dan blijft het bewaard.",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      const cur = await media.findMedia(id);
      await media.deleteMedia(cur.id);
      return json({ deleted: cur.title });
    },
  );

  /* ---- Privégeld uit het Huishoudboekje (1 december) ---- */

  server.registerTool(
    "get_private_finance",
    {
      title: "Privégeld",
      description:
        "Privé inkomsten, uitgaven en wat over bleef in een maand (month YYYY-MM, standaard deze maand): per categorie, budgetten, rekeningen met saldo, vermogen, meldingen, het aantal boekingen om te beoordelen en optioneel de boekingen (transactions=true). Bron: Geld privé in Marc OS (Firefly III); zonder Firefly op de VPS de dagelijkse kopie van de Mac.",
      inputSchema: { month: z.string().regex(/^\d{4}-\d{2}$/).optional(), transactions: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ month, transactions }) => {
      // Geld privé draait in Marc OS (2 december): dan rechtstreeks uit de geldmodule
      if (process.env.FIREFLY_TOKEN) {
        const { hb } = await import("@/lib/hb/server");
        const { app } = await hb();
        const m = month ?? today().slice(0, 7);
        const lastDay = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
        const get = async (url: string) => {
          const r = await app.inject({ method: "GET", url });
          return r.statusCode === 200 ? r.json() : { error: r.json()?.error ?? `fout ${r.statusCode}` };
        };
        const [overview, review, tx] = await Promise.all([
          get(`/api/reports/overview?month=${m}`),
          get("/api/review/count"),
          transactions ? get(`/api/transactions?start=${m}-01&end=${m}-${lastDay}&view=all`) : Promise.resolve(undefined),
        ]);
        return json({ source: "Geld privé (Marc OS)", month: m, overview, toReview: review, ...(tx ? { transactions: tx } : {}) });
      }
      const o = await privfin.privateOverview(month ?? today().slice(0, 7));
      if (!o.hasData) return json({ connected: false, message: "Het Huishoudboekje is nog niet gekoppeld: FIREFLY_TOKEN in de .env van de map marc-os op de Mac zetten (of scripts/mac-install.sh draaien) en scripts/firefly-mac.sh laten draaien." });
      const e = (c: number) => c / 100;
      return json({
        month: o.month,
        lastSync: o.sync?.at ?? null,
        income: e(o.income),
        expenses: e(o.expenses),
        saved: e(o.saved),
        netWorth: e(o.netWorth),
        assets: e(o.assetCents),
        debts: e(o.debtCents),
        uncategorizedLast60Days: o.uncategorized,
        categories: o.categories.map((c) => ({ name: c.name, amount: e(c.cents), avgPrev3Months: e(c.avgPrev) })),
        last6Months: o.series.map((m) => ({ month: m.month, income: e(m.income), expenses: e(m.expenses), saved: e(m.income - m.expenses) })),
        accounts: o.accounts.map((a) => ({ name: a.name, type: a.type === "liabilities" ? "schuld" : "rekening", balance: e(a.balanceCents), balanceDate: a.balanceDate })),
        topPayees: o.topCounterparties.map((c) => ({ name: c.name, amount: e(c.cents) })),
        ...(transactions
          ? { transactions: o.transactions.map((t) => ({ date: t.date, type: t.type, description: t.description, counterparty: t.counterparty, amount: e(t.cents), category: t.category, account: t.account, toAccount: t.toAccount })) }
          : {}),
      });
    },
  );

  /* ---- Vaste lasten en documenten (1 december) ---- */

  server.registerTool(
    "list_fixed_costs",
    {
      title: "Vaste lasten",
      description:
        "Vaste lasten (abonnementen, verzekeringen, energie, wonen, leningen) met totaal per maand en jaar, per soort, afschrijvingen komende maand, wat binnenkort opgezegd moet worden (cancelBy, cancelInDays) en garanties/documenten die aflopen. all=true geeft ook opgezegde en gestopte.",
      inputSchema: { all: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ all }) => {
      const [o, list] = await Promise.all([fixed.fixedCostsOverview(), fixed.listContracts({ status: all ? "all" : "active" })]);
      const slim = (c: fixed.ContractView) => ({
        id: c.id,
        name: c.name,
        provider: c.provider,
        kind: c.kind,
        area: c.area,
        amount: c.amountCents / 100,
        period: c.period,
        perMonth: c.monthlyCents / 100,
        nextPayment: c.nextPay,
        status: c.status,
        termEnd: c.termEnd,
        cancelBy: c.cancelBy,
        cancelInDays: c.cancelInDays,
        cancelAnytime: c.flexible,
        endsItself: c.endsItself,
        noticeDays: c.noticeDays,
        notes: c.notes,
      });
      return json({
        perMonth: o.monthlyCents / 100,
        perYear: o.yearlyCents / 100,
        prive: o.prive / 100,
        zakelijk: o.zakelijk / 100,
        byKind: o.byKind.map((k) => ({ kind: k.kind, label: k.label, perMonth: k.monthlyCents / 100, count: k.count })),
        paymentsNextMonth: o.payments.map((p) => ({ name: p.name, date: p.date, amount: p.amountCents / 100 })),
        cancelSoon: o.cancelSoon.map((c) => ({ name: c.name, cancelBy: c.cancelBy, days: c.cancelInDays })),
        warrantySoon: o.warrantySoon.map((d) => ({ title: d.title, until: d.warrantyUntil, days: d.warrantyInDays })),
        expiringSoon: o.expiringSoon.map((d) => ({ title: d.title, expiresAt: d.expiresAt, days: d.expiresInDays })),
        items: list.map(slim),
      });
    },
  );

  server.registerTool(
    "save_fixed_cost",
    {
      title: "Vaste last opslaan",
      description:
        "Vaste last toevoegen of bijwerken. Met id (of name van een bestaande) wordt hij bijgewerkt, alleen de meegegeven velden. amount in euro's inclusief btw per period. endDate = einde looptijd; renewMonths 1 = daarna maandelijks opzegbaar, 12 = verlengt per jaar; autoRenew=false = stopt vanzelf. status cancelled zet hem op opgezegd (Marc heeft zelf opgezegd).",
      inputSchema: {
        id: z.string().optional().describe("id of naam van een bestaande vaste last"),
        name: z.string().optional(),
        provider: z.string().nullable().optional(),
        kind: z.enum(["subscription", "insurance", "utility", "housing", "loan", "other"]).optional(),
        area: z.enum(["prive", "zakelijk"]).optional(),
        amount: z.number().min(0).optional(),
        period: z.enum(["week", "month", "quarter", "year"]).optional(),
        nextDate: isoDate.nullable().optional(),
        startDate: isoDate.nullable().optional(),
        endDate: isoDate.nullable().optional(),
        noticeDays: z.number().int().min(0).max(730).optional(),
        autoRenew: z.boolean().optional(),
        renewMonths: z.number().int().min(1).max(60).optional(),
        status: z.enum(["active", "cancelled", "ended"]).optional(),
        url: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
      },
    },
    async ({ id, amount, ...rest }) => {
      const patch = { ...rest, ...(amount != null ? { amountCents: Math.round(amount * 100) } : {}) };
      if (id) {
        const cur = await fixed.findContract(id);
        return json(await fixed.patchContract(cur.id, patch));
      }
      if (!rest.name) throw new Error("name is nodig voor een nieuwe vaste last.");
      if (amount == null) throw new Error("amount is nodig voor een nieuwe vaste last.");
      return json(await fixed.saveContract({ ...patch, name: rest.name, amountCents: Math.round(amount * 100) }));
    },
  );

  server.registerTool(
    "delete_fixed_cost",
    {
      title: "Vaste last weghalen",
      description: "Vaste last met bestanden weghalen (id of naam). Liever status cancelled of ended via save_fixed_cost, dan blijft de geschiedenis.",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      const cur = await fixed.findContract(id);
      await fixed.deleteContract(cur.id);
      return json({ deleted: cur.name });
    },
  );

  server.registerTool(
    "list_documents",
    {
      title: "Documenten en garanties",
      description: "Documenten: aankopen met garantie, bonnen, polissen, handleidingen, paspoort/ID/rijbewijs en contracten, met garantie- en verloopdatum en het aantal bestanden. kind filtert op soort.",
      inputSchema: { kind: z.enum(["warranty", "receipt", "policy", "manual", "identity", "contract", "other"]).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ kind }) => {
      const docs = (await fixed.listDocuments()).filter((d) => !kind || d.kind === kind);
      return json(
        docs.map((d) => ({
          id: d.id,
          title: d.title,
          kind: d.kind,
          area: d.area,
          shop: d.shop,
          purchaseDate: d.purchaseDate,
          price: d.priceCents == null ? null : d.priceCents / 100,
          warrantyUntil: d.warrantyUntil,
          warrantyInDays: d.warrantyInDays,
          expiresAt: d.expiresAt,
          expiresInDays: d.expiresInDays,
          files: d.files,
          notes: d.notes,
          url: `/vaste-lasten/documenten/${d.id}`,
        })),
      );
    },
  );

  server.registerTool(
    "save_document",
    {
      title: "Document opslaan",
      description:
        "Document toevoegen of bijwerken (met id alleen de meegegeven velden). Bij een aankoop met garantie zonder warrantyUntil: warrantyYears (standaard 2 bij kind warranty) vanaf purchaseDate. Het bestand zelf voegt Marc in de app toe.",
      inputSchema: {
        id: z.string().uuid().optional(),
        title: z.string().optional(),
        kind: z.enum(["warranty", "receipt", "policy", "manual", "identity", "contract", "other"]).optional(),
        area: z.enum(["prive", "zakelijk"]).optional(),
        shop: z.string().nullable().optional(),
        purchaseDate: isoDate.nullable().optional(),
        price: z.number().min(0).nullable().optional(),
        warrantyUntil: isoDate.nullable().optional(),
        warrantyYears: z.number().min(0).max(30).optional(),
        expiresAt: isoDate.nullable().optional(),
        notes: z.string().nullable().optional(),
      },
    },
    async ({ id, price, ...rest }) => {
      const patch = { ...rest, ...(price !== undefined ? { priceCents: price == null ? null : Math.round(price * 100) } : {}) };
      if (id) return json(await fixed.patchDocument(id, patch));
      if (!rest.title) throw new Error("title is nodig voor een nieuw document.");
      const kind = rest.kind ?? "warranty";
      return json(await fixed.saveDocument({ ...patch, title: rest.title, kind, warrantyYears: rest.warrantyYears ?? (kind === "warranty" ? 2 : undefined) }));
    },
  );

  server.registerTool(
    "delete_household_document",
    {
      title: "Document weghalen",
      description: "Document met bestanden weghalen.",
      inputSchema: { id: z.string().uuid() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      await fixed.deleteDocument(id);
      return json({ deleted: id });
    },
  );

  /* ---- Dagboek en stemming (1 december) ---- */

  server.registerTool(
    "get_journal",
    {
      title: "Dagboek lezen",
      description: "Dagboek van de laatste dagen (stemming en energie 1 tot 5, tekst, dankbaar, labels) en cijfers: reeks, gemiddelden, verbanden met sport, slaap en stappen.",
      inputSchema: { days: z.number().int().min(1).max(365).optional().describe("Standaard 14"), date: isoDate.optional().describe("Eén dag") },
      annotations: { readOnlyHint: true },
    },
    async ({ days, date }) => {
      if (date) return json(await journal.getEntry(date));
      const n = days ?? 14;
      const [entries, stats] = await Promise.all([journal.listEntries(addDaysIso(today(), -(n - 1))), journal.journalStats(Math.max(30, n))]);
      return json({ entries: entries.map((e) => ({ date: e.date, mood: e.mood, energy: e.energy, body: e.body, gratitude: e.gratitude, tags: e.tags })), stats });
    },
  );

  server.registerTool(
    "write_journal",
    {
      title: "Dagboek schrijven",
      description: "Schrijf of vul het dagboek van een dag aan (standaard vandaag). append=true zet tekst onder wat er al staat. Alleen met Marc's eigen woorden, nooit zelf verzinnen.",
      inputSchema: {
        date: isoDate.optional(),
        mood: z.number().int().min(1).max(5).nullable().optional().describe("1 zwaar, 2 matig, 3 oké, 4 goed, 5 top"),
        energy: z.number().int().min(1).max(5).nullable().optional(),
        body: z.string().nullable().optional(),
        gratitude: z.string().nullable().optional(),
        tags: z.array(z.string()).max(12).optional(),
        append: z.boolean().optional(),
      },
    },
    async (a) => json(await journal.saveEntry(a)),
  );

  server.registerTool(
    "get_health",
    {
      title: "Gezondheid",
      description:
        "Gezondheidsdata uit Apple Health (en met de hand vastgelegde trainingen). Standaard deze week: per dag stappen, beweegminuten, actieve kcal, afstand, rusthartslag, gewicht, voeding (kcal, eiwit, koolhydraten, vet, vezels, water), slaap en trainingen; plus de weektotalen tegenover de doelen. date = een dag in de gewenste week. weeks (2-26) voegt de trend van de laatste weken toe (sportsessies, gem. stappen, gem. slaap, gewicht, gem. kcal).",
      inputSchema: { date: isoDate.optional(), weeks: z.number().int().min(2).max(26).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ date, weeks }) => {
      const t = date ?? today();
      const [week, last, trend] = await Promise.all([data.healthWeek(t), data.lastHealthImport(), weeks ? data.healthTrend(weeks, t) : Promise.resolve(null)]);
      const r = (x: number | null, d = 0) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
      return json({
        lastReceived: last?.receivedAt ?? null,
        week: { start: week.start, end: week.end },
        goals: week.goals,
        totals: {
          sessions: week.sessions,
          sessionGoal: week.goals.sessionsPerWeek,
          workouts: week.workouts,
          workoutMinutes: week.workoutMin,
          avgSteps: r(week.avgSteps),
          daysStepGoalMet: week.daysStepGoal,
          avgExerciseMin: r(week.avgExercise),
          avgSleepMin: r(week.avgSleepMin),
          nightsSleepGoalMet: week.daysSleepGoal,
          avgIntakeKcal: r(week.avgIntake),
          avgProteinG: r(week.avgProtein),
          activeKcal: r(week.activeKcal),
          distanceKm: r(week.distanceKm, 1),
          weightKg: r(week.weight, 1),
          weightChangeKg: r(week.weightChange, 1),
          note: "Gemiddelden van stappen, beweging en voeding tellen alleen afgelopen dagen (vandaag nog niet).",
        },
        days: week.days.filter((d) => d.date <= today()).map(data.slimHealthDay),
        trend: trend?.map((w) => ({ weekStart: w.start, sessions: w.sessions, avgSteps: r(w.avgSteps), avgSleepMin: r(w.avgSleepMin), avgIntakeKcal: r(w.avgIntake), weightKg: r(w.weight, 1) })),
      });
    },
  );

  server.registerTool(
    "log_workout",
    {
      title: "Training vastleggen",
      description: "Training vastleggen die niet via Apple Health binnenkomt (bijv. \"45 minuten kracht gedaan\"). kind wordt anders uit de naam geraden. Werkt gewoontes met een gezondheidsregel direct bij. Alleen als Marc zegt dat hij getraind heeft; controleer eerst met get_health of de training er al staat.",
      inputSchema: {
        name: z.string().min(1).describe("Bijv. Krachttraining, Hardlopen"),
        kind: z.enum(["kracht", "cardio", "hardlopen", "fietsen", "wandelen", "zwemmen", "yoga", "sport", "overig"]).optional(),
        date: isoDate.optional().describe("Standaard vandaag"),
        time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("Begintijd HH:mm"),
        durationMin: z.number().int().min(1).max(1440),
        activeKcal: z.number().int().min(0).optional(),
        distanceKm: z.number().min(0).optional(),
        notes: z.string().optional(),
        source: z.enum(["mcp", "whatsapp"]).optional(),
      },
    },
    async ({ date, source, ...rest }) => json(await data.addWorkout({ ...rest, date: date ?? today(), source: source ?? "mcp" })),
  );

  server.registerTool(
    "delete_workout",
    {
      title: "Training verwijderen",
      description: "Verwijder een training (id uit get_health). Een training uit Apple Health komt terug bij de volgende zending als hij daar nog staat. Alleen op verzoek van Marc.",
      inputSchema: { id: z.string().uuid() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => json({ deleted: !!(await data.deleteWorkout(id)) }),
  );

  server.registerTool(
    "set_health_goals",
    {
      title: "Gezondheidsdoelen instellen",
      description: "Doelen voor de weekweergave en de cockpit: sportsessies per week, stappen per dag, beweegminuten per dag, uren slaap, en optioneel kcal en eiwit per dag en een streefgewicht (null = geen doel). Alleen op verzoek van Marc.",
      inputSchema: {
        sessionsPerWeek: z.number().int().min(0).max(21).optional(),
        stepsPerDay: z.number().int().min(0).optional(),
        exercisePerDay: z.number().int().min(0).optional(),
        sleepHours: z.number().min(0).max(14).optional(),
        kcalPerDay: z.number().int().min(0).nullable().optional(),
        proteinPerDay: z.number().int().min(0).nullable().optional(),
        weightKg: z.number().min(20).max(400).nullable().optional(),
      },
    },
    async (patch) => json(await data.setHealthGoals(patch)),
  );

  /* ---------- Verlanglijst ---------- */
  const euroToCents = (v: number | null | undefined) => (v == null ? v : Math.round(v * 100));
  const centsToEuro = (v: number | null | undefined) => (v == null ? null : v / 100);
  const slimWish = (w: import("./wishlist").WishView) => ({
    id: w.id,
    title: w.title,
    area: w.area,
    category: w.categoryName,
    status: w.status,
    best: w.best ? { shop: w.best.shop, price: centsToEuro(w.best.priceCents), url: w.best.url, available: w.best.available } : null,
    firstPrice: centsToEuro(w.firstPriceCents),
    targetPrice: centsToEuro(w.targetPriceCents),
    belowTarget: w.belowTarget,
    ean: w.ean,
    shops: w.offers.map((o) => ({ id: o.id, shop: o.shop, price: centsToEuro(o.priceCents), url: o.url, lowest30: centsToEuro(o.lowest30), error: o.lastError })),
    boughtPrice: centsToEuro(w.boughtPriceCents),
    notes: w.notes,
  });

  server.registerTool(
    "list_wishes",
    {
      title: "Verlanglijst",
      description: "Wensen (privé en zakelijk) met categorie, goedkoopste winkel en prijs, eerste prijs (om dalingen te zien), doelprijs en alle gevolgde winkels. Prijzen in euro, zoals in de winkel (incl. btw).",
      inputSchema: {
        status: z.enum(["open", "bought", "dropped", "all"]).optional().describe("Standaard open"),
        area: z.enum(["prive", "zakelijk"]).optional(),
        q: z.string().optional().describe("Zoek in de omschrijving"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, area, q }) => {
      const wl = await import("./wishlist");
      const [list, cats] = await Promise.all([wl.listWishes({ status, area, q }), wl.listWishCategories()]);
      return json({ categories: cats.map((c) => c.name), wishes: list.map(slimWish) });
    },
  );

  server.registerTool(
    "get_wish",
    {
      title: "Wens met prijsverloop",
      description: "Eén wens met alle winkels en de laagste prijs per dag (laatste 90 dagen).",
      inputSchema: { id: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const w = await (await import("./wishlist")).getWish(id);
      if (!w) throw new Error("Wens niet gevonden");
      return json({ ...slimWish(w), history: w.history.slice(-90).map((h) => ({ date: h.date, price: h.priceCents / 100 })) });
    },
  );

  server.registerTool(
    "add_wish",
    {
      title: "Op de verlanglijst zetten",
      description: "Nieuwe wens. Met url leest Marc OS de productpagina (titel, afbeelding, EAN, prijs) en volgt die winkel. category op naam (bestaat hij niet, dan wordt hij gemaakt). Alleen als Marc iets op zijn verlanglijst wil.",
      inputSchema: {
        title: z.string().optional(),
        url: z.string().url().optional(),
        area: z.enum(["prive", "zakelijk"]).optional().describe("Standaard prive"),
        category: z.string().optional(),
        targetPrice: z.number().positive().optional().describe("Doelprijs in euro"),
        notes: z.string().optional(),
        ean: z.string().optional(),
      },
    },
    async ({ category, targetPrice, ...rest }) => {
      const r = await (await import("./wishlist")).addWish({ ...rest, categoryId: category, targetPriceCents: euroToCents(targetPrice) });
      return json({ wish: slimWish(r.wish), warning: r.warning });
    },
  );

  server.registerTool(
    "update_wish",
    {
      title: "Wens wijzigen",
      description: "Wijzig een wens: omschrijving, privé/zakelijk, categorie (naam, null = zonder), doelprijs (euro, null = geen), EAN, notitie, of status bought (met boughtPrice) of dropped (hoeft niet meer), open (terug op de lijst).",
      inputSchema: {
        id: z.string().uuid(),
        title: z.string().optional(),
        area: z.enum(["prive", "zakelijk"]).optional(),
        category: z.string().nullable().optional(),
        targetPrice: z.number().positive().nullable().optional(),
        ean: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
        status: z.enum(["open", "bought", "dropped"]).optional(),
        boughtPrice: z.number().positive().nullable().optional(),
      },
    },
    async ({ id, category, targetPrice, boughtPrice, ...rest }) => {
      const wl = await import("./wishlist");
      await wl.updateWish(id, { ...rest, ...(category !== undefined ? { categoryId: category } : {}), ...(targetPrice !== undefined ? { targetPriceCents: euroToCents(targetPrice) } : {}), ...(boughtPrice !== undefined ? { boughtPriceCents: euroToCents(boughtPrice) } : {}) });
      return json(slimWish((await wl.getWish(id))!));
    },
  );

  server.registerTool(
    "delete_wish",
    {
      title: "Wens verwijderen",
      description: "Verwijder een wens met alle winkels en prijzen. Liever update_wish met status dropped. Alleen op verzoek van Marc.",
      inputSchema: { id: z.string().uuid() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      await (await import("./wishlist")).deleteWish(id);
      return json({ deleted: true });
    },
  );

  server.registerTool(
    "add_wish_offer",
    {
      title: "Winkel toevoegen aan een wens",
      description: "Voeg een winkel toe waar dezelfde wens te koop is (productpagina, zelfde EAN of typenummer). Marc OS leest de prijs en volgt hem dagelijks; geef price (euro) mee als je de prijs al weet of de winkel lezen weigert. Geen tweedehands of marktplaatsadvertenties.",
      inputSchema: { wishId: z.string().uuid(), url: z.string().url(), price: z.number().positive().optional(), shop: z.string().optional() },
    },
    async ({ wishId, url, price, shop }) => {
      const o = await (await import("./wishlist")).addWishOffer(wishId, url, { priceCents: euroToCents(price), shop });
      return json({ id: o.id, shop: o.shop, price: centsToEuro(o.priceCents), error: o.lastError });
    },
  );

  server.registerTool(
    "check_prices",
    {
      title: "Prijzen nu lezen",
      description: "Lees de prijzen van de verlanglijst nu opnieuw (anders elke ochtend vanzelf). Met wishId alleen die wens.",
      inputSchema: { wishId: z.string().uuid().optional() },
    },
    async ({ wishId }) => {
      const r = await (await import("./wishlist")).checkAllOffers({ wishId, pauseMs: wishId ? 0 : 1000 });
      return json({ checked: r.checked, errors: r.errors, changes: r.changes.map((c) => ({ title: c.title, shop: c.shop, old: centsToEuro(c.oldCents), new: c.newCents / 100 })) });
    },
  );

  /* ---------- Geld (Moneybird) ---------- */
  server.registerTool(
    "get_finance",
    {
      title: "Omzet, kosten en winst (Moneybird)",
      description:
        "Omzet, kosten en winst van MLC uit Moneybird (exclusief btw, winst voor belasting) voor een maand, kwartaal of jaar (standaard de lopende), met vergelijking met de vorige periode en dezelfde periode vorig jaar, per maand, en de grootste omzet- en kostenrekeningen. Haalt verouderde maanden eerst op. Bedragen in euro.",
      inputSchema: {
        view: z.enum(["maand", "kwartaal", "jaar"]).optional().describe("Standaard maand"),
        date: isoDate.optional().describe("Een dag in de gewenste periode; standaard vandaag"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ view, date }) => {
      const mb = await import("./moneybird");
      const v = view ?? "maand";
      const d = date ?? today();
      if (!mb.moneybirdConfigured()) return json({ configured: false, message: "Moneybird is nog niet gekoppeld (MONEYBIRD_TOKEN in .env op de server)." });
      const todo = await mb.monthsToSync(v, d);
      const sync = todo.length ? await mb.syncMoneybird(todo) : null;
      const f = await mb.finOverview(v, d);
      const eur = (c: number) => Math.round(c) / 100;
      const tot = (x: typeof f.totals) => ({ revenue: eur(x.revenue), expenses: eur(x.expenses), profit: eur(x.profit), monthsWithData: x.months, monthsMissing: x.missing });
      return json({
        period: mb.periodLabel(f.period),
        totals: tot(f.totals),
        marginPct: f.totals.revenue ? Math.round((f.totals.profit / f.totals.revenue) * 100) : null,
        previous: { period: mb.periodLabel(f.prev), ...tot(f.prevTotals) },
        lastYear: { period: mb.periodLabel(f.lastYear), ...tot(f.lastYearTotals) },
        months: f.months.filter((m) => m.known).map((m) => ({ month: m.month, revenue: eur(m.revenue), expenses: eur(m.expenses), profit: eur(m.profit) })),
        topRevenue: f.revenueLines.slice(0, 8).map((l) => ({ name: l.name, amount: eur(l.cents) })),
        topCosts: f.costLines.slice(0, 10).map((l) => ({ name: l.name, group: l.group, amount: eur(l.cents) })),
        administration: f.state.administration?.name ?? null,
        lastSync: f.state.lastSync,
        error: sync?.error ?? null,
      });
    },
  );

  /* ---------- Trainingsplan ---------- */
  const planKind = z.enum(["kracht", "cardio", "hardlopen", "fietsen", "wandelen", "zwemmen", "yoga", "sport", "overig", "vrij"]);
  const slimPlan = (p: data.PlannedWorkoutView) => ({
    id: p.id,
    date: p.date,
    time: p.time,
    kind: p.kind,
    title: p.title,
    durationMin: p.durationMin,
    state: p.state,
    fromSchedule: !!p.scheduleId,
    match: p.match ? { name: p.match.name, kind: p.match.kind, durationMin: p.match.durationMin, source: p.match.source } : null,
    notes: p.notes,
  });

  server.registerTool(
    "get_training_plan",
    {
      title: "Trainingsplan",
      description:
        "Geplande trainingen van een week (standaard deze week) met per training de stand: done (Apple Health of afgevinkt), open, missed (dag voorbij zonder training) of skipped. match is de training die erbij hoort. Plus planned/done/extra (ongeplande sessies) tegenover het weekdoel, en het vaste weekschema.",
      inputSchema: { date: isoDate.optional().describe("Een dag in de gewenste week; standaard vandaag") },
      annotations: { readOnlyHint: true },
    },
    async ({ date }) => {
      const [w, schedule] = await Promise.all([data.trainingWeek(date ?? today()), data.listWorkoutSchedule()]);
      return json({
        start: w.start,
        end: w.end,
        planned: w.planned,
        done: w.done,
        extra: w.extra,
        goal: w.goal,
        plans: w.plans.map(slimPlan),
        schedule: schedule.filter((x) => x.active).map((x) => ({ id: x.id, weekday: x.weekday, kind: x.kind, title: x.title, durationMin: x.durationMin, time: x.time })),
      });
    },
  );

  server.registerTool(
    "plan_workout",
    {
      title: "Training plannen",
      description:
        "Plan een training vooruit op een dag (\"donderdag kracht om 7:00\"). kind vrij = elke training telt. Hij wordt vanzelf afgevinkt als er die dag een passende training uit Apple Health komt. Alleen op verzoek van Marc, of na akkoord op een voorstel.",
      inputSchema: {
        date: isoDate,
        kind: planKind,
        title: z.string().optional(),
        durationMin: z.number().int().min(5).max(600).optional(),
        time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("HH:mm"),
        notes: z.string().optional(),
      },
    },
    async (input) => json(await data.addWorkoutPlan(input)),
  );

  server.registerTool(
    "update_workout_plan",
    {
      title: "Geplande training wijzigen",
      description:
        "Wijzig een geplande training (id uit get_training_plan): verzetten (date, time), soort of duur, of status done (afvinken zonder Apple Health), skipped (overslaan) of planned (terugzetten).",
      inputSchema: {
        id: z.string().uuid(),
        date: isoDate.optional(),
        kind: planKind.optional(),
        title: z.string().nullable().optional(),
        durationMin: z.number().int().min(5).max(600).optional(),
        time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
        notes: z.string().nullable().optional(),
        status: z.enum(["planned", "done", "skipped"]).optional(),
      },
    },
    async ({ id, ...patch }) => json(await data.updateWorkoutPlan(id, patch)),
  );

  server.registerTool(
    "delete_workout_plan",
    {
      title: "Geplande training weghalen",
      description: "Haal een geplande training weg. Komt hij uit het weekschema, dan wordt hij overgeslagen (anders zet het schema hem terug). Alleen op verzoek van Marc.",
      inputSchema: { id: z.string().uuid() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => {
      await data.deleteWorkoutPlan(id);
      return json({ ok: true });
    },
  );

  server.registerTool(
    "set_workout_schedule",
    {
      title: "Weekschema trainingen",
      description:
        "Vast weekschema: add voegt een training toe op een of meer weekdagen (1 = maandag ... 7 = zondag), remove haalt een schemaregel weg (id uit get_training_plan; open planningen vanaf vandaag gaan mee). Het schema plant steeds twee weken vooruit. Alleen op verzoek van Marc.",
      inputSchema: {
        add: z
          .object({
            weekdays: z.array(z.number().int().min(1).max(7)).min(1),
            kind: planKind,
            title: z.string().optional(),
            durationMin: z.number().int().min(5).max(600).optional(),
            time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
          })
          .optional(),
        remove: z.array(z.string().uuid()).optional(),
      },
    },
    async ({ add, remove }) => {
      for (const id of remove ?? []) await data.deleteScheduleItem(id);
      const added = [];
      if (add) for (const weekday of add.weekdays) added.push(await data.addScheduleItem({ weekday, kind: add.kind, title: add.title, durationMin: add.durationMin, time: add.time }));
      return json({ added: added.map((x) => x.id), removed: remove?.length ?? 0 });
    },
  );

  /* ---- Doelen en leren (gesprek 10) ---- */

  const goalSource = z.enum(["mrr", "revenue", "mb_revenue", "mb_profit", "billable_hours", "effective_rate", "quotes_won", "active_clients", "tasks_done", "learning_hours", "health_sessions", "health_steps", "health_exercise", "health_sleep", "weight"]);
  const resolveGoal = async (ref: string) => {
    const g = await data.findGoal(ref);
    if (!g) throw new Error(`Doel "${ref}" niet gevonden. Gebruik list_goals.`);
    return g;
  };
  const resolveHabit = async (ref: string | null | undefined) => {
    if (ref === undefined) return undefined;
    if (!ref) return null;
    const h = await data.findHabit(ref);
    if (!h) throw new Error(`Gewoonte "${ref}" niet gevonden. Gebruik list_habits.`);
    return h.id;
  };
  const goalFields = {
    area: z.enum(["zakelijk", "prive", "gezondheid", "leren"]).optional(),
    periodKind: z.enum(["year", "quarter", "month", "custom"]).optional().describe("year/quarter/month rond startDate (standaard vandaag), of custom met startDate en endDate"),
    startDate: isoDate.optional(),
    endDate: isoDate.optional().describe("Alleen bij custom"),
    parent: z.string().nullable().optional().describe("Bovenliggend doel (id of titel)"),
    measure: z.enum(["auto", "health", "habit", "manual", "milestones", "subgoals"]).optional().describe("auto = uit de app, health = uit Apple Health, habit = gewoonte (doel in %), manual = handmatig getal, milestones, subgoals"),
    source: goalSource.nullable().optional().describe("Bij auto: mrr, revenue (omzet uit afspraken en uren), mb_revenue (omzet uit Moneybird), mb_profit (winst uit Moneybird), billable_hours, effective_rate (€/u), quotes_won, active_clients, tasks_done, learning_hours. Bij health: health_sessions, health_steps, health_exercise, health_sleep (uren), weight"),
    habit: z.string().nullable().optional().describe("Bij measure habit: gewoonte (id of naam)"),
    learning: z.string().nullable().optional().describe("Bij source learning_hours: één leeronderwerp (id of titel); leeg = alle"),
    targetValue: z.number().nullable().optional().describe("In gewone eenheden: euro's (niet centen), uren, kg, aantal, procent"),
    startValue: z.number().nullable().optional().describe("Bij een stand (MRR, gewicht, handmatig): beginwaarde; leeg = huidige stand bij aanmaken"),
    unit: z.string().nullable().optional().describe("Bij manual: eenheid, bijv. volgers, reviews, eur, kg"),
    targetPer: z.enum(["day", "week", "month"]).nullable().optional().describe("Bij optellende bronnen (omzet, uren, sessies, uren leren): doel per dag/week/maand; null = totaal over de periode"),
    direction: z.enum(["up", "down"]).nullable().optional().describe("down = lager is beter (hooguit)"),
    curve: z.enum(["linear", "late", "early"]).optional().describe("Verwacht verloop: gelijkmatig, rustige start, snelle start"),
    featured: z.boolean().optional().describe("Hoofddoel in de doelbalk van de cockpit (hooguit één)"),
    notes: z.string().nullable().optional(),
  };
  const goalPatch = async (x: { parent?: string | null; habit?: string | null; learning?: string | null } & Record<string, unknown>) => {
    const { parent, habit, learning, ...rest } = x;
    const out: Partial<data.GoalInput> = rest as Partial<data.GoalInput>;
    if (parent !== undefined) out.parentId = parent ? (await resolveGoal(parent)).id : null;
    if (habit !== undefined) out.habitId = await resolveHabit(habit);
    if (learning !== undefined) out.learningId = await resolveLearning(learning);
    return out;
  };

  server.registerTool(
    "list_goals",
    {
      title: "Doelen",
      description: "Doelen met meetwijze, huidige stand, doel en on-track-status (summary en needed in gewone taal). Standaard alleen niet-gearchiveerde; running=true alleen lopende doelen.",
      inputSchema: { running: z.boolean().optional(), includeArchived: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ running, includeArchived }) => {
      const t = today();
      const list = await data.listGoals({ includeArchived });
      return json(list.filter((g) => !running || (g.startDate <= t && g.endDate >= t)).map(data.slimGoal));
    },
  );

  server.registerTool(
    "get_goal",
    {
      title: "Doel bekijken",
      description: "Eén doel met status, metingen (handmatig), mijlpalen en subdoelen.",
      inputSchema: { goal: z.string().describe("Id of (deel van de) titel") },
      annotations: { readOnlyHint: true },
    },
    async ({ goal }) => {
      const g = await data.getGoal((await resolveGoal(goal)).id);
      if (!g) throw new Error("Doel niet gevonden");
      return json({
        ...data.slimGoal(g),
        notes: g.notes,
        entries: g.entries.slice(0, 20).map((e) => ({ id: e.id, date: e.date, value: e.value, note: e.note })),
        milestones: g.milestoneList.map((m) => ({ id: m.id, title: m.title, dueDate: m.dueDate, done: m.isDone, project: m.projectName })),
        contributions: await data.goalContributions(g.id).then((c) => ({
          projects: c.projects.map((r) => ({ id: r.project.id, name: r.project.name, status: r.project.status, progressPct: data.projectPct(r), openTasks: r.openTasks, nextTask: r.nextTask ?? undefined })),
          tasks: c.tasks.map((x) => ({ id: x.id, title: x.title, status: x.status, project: x.projectName ?? undefined, planDate: x.planDate, dueDate: x.dueDate })),
        })),
        subgoals: g.children.map(data.slimGoal),
      });
    },
  );

  server.registerTool(
    "create_goal",
    {
      title: "Doel aanmaken",
      description:
        "Nieuw doel. Voorbeelden: € 5.500 omzet per maand (measure auto, source revenue, targetValue 5500, targetPer month), effectief € 82 per uur (auto, effective_rate, 82), 1.100 declarabele uren per jaar (auto, billable_hours, 1100), 4x per week sporten (health, health_sessions, 4, week), 80 kg (health, weight, 80), dagafsluiting 90% (habit, habit \"dagafsluiting\", 90), 1.000 LinkedIn-volgers (manual, unit volgers, 1000), website live (milestones). Alleen op verzoek van Marc.",
      inputSchema: { title: z.string().min(1), ...goalFields },
    },
    async (input) => {
      const row = await data.createGoal((await goalPatch(input)) as data.GoalInput);
      return json(data.slimGoal((await data.getGoal(row.id))!));
    },
  );

  server.registerTool(
    "update_goal",
    {
      title: "Doel wijzigen",
      description: "Wijzig een doel (alleen meegegeven velden). archived=true archiveert (verdwijnt uit cockpit en lijsten, blijft bewaard). Alleen op verzoek van Marc.",
      inputSchema: { goal: z.string().describe("Id of titel"), title: z.string().min(1).optional(), ...goalFields, archived: z.boolean().optional() },
    },
    async ({ goal, archived, ...rest }) => {
      const g = await resolveGoal(goal);
      const patch = await goalPatch(rest);
      if (Object.keys(patch).length) await data.updateGoal(g.id, patch);
      if (archived !== undefined) await data.archiveGoal(g.id, archived);
      return json(data.slimGoal((await data.getGoal(g.id))!));
    },
  );

  server.registerTool(
    "delete_goal",
    { title: "Doel verwijderen", description: "Verwijder een doel met metingen en mijlpalen (subdoelen blijven). Liever archiveren (update_goal archived). Alleen op verzoek van Marc.", inputSchema: { goal: z.string() }, annotations: { destructiveHint: true } },
    async ({ goal }) => json({ deleted: !!(await data.deleteGoal((await resolveGoal(goal)).id)) }),
  );

  server.registerTool(
    "log_goal_value",
    {
      title: "Stand van een handmatig doel",
      description: "Leg de stand vast van een doel met measure manual (bijv. \"ik heb nu 640 volgers op LinkedIn\"). Eén meting per dag; opnieuw op dezelfde dag overschrijft.",
      inputSchema: { goal: z.string(), value: z.number(), date: isoDate.optional(), note: z.string().optional(), source: z.enum(["mcp", "whatsapp"]).optional() },
    },
    async ({ goal, value, date, note, source }) => {
      const g = await resolveGoal(goal);
      await data.logGoalValue(g.id, value, date ?? today(), note ?? null, source ?? "mcp");
      return json(data.slimGoal((await data.getGoal(g.id))!));
    },
  );

  server.registerTool(
    "set_milestone",
    {
      title: "Mijlpaal toevoegen, afvinken of verwijderen",
      description: "Zonder id: nieuwe mijlpaal bij het doel (title verplicht). Met id: wijzigen (title, dueDate, done) of delete=true. Een mijlpaal met projectId is klaar zodra dat project is afgerond.",
      inputSchema: {
        goal: z.string(),
        id: z.string().uuid().optional(),
        title: z.string().optional(),
        dueDate: isoDate.nullable().optional(),
        done: z.boolean().optional(),
        projectId: z.string().uuid().nullable().optional(),
        delete: z.boolean().optional(),
      },
    },
    async ({ goal, id, delete: del, ...rest }) => {
      const g = await resolveGoal(goal);
      if (id && del) await data.deleteMilestone(id);
      else if (id) await data.updateMilestone(id, rest);
      else {
        if (!rest.title) throw new Error("Geef de mijlpaal een titel.");
        await data.addMilestone(g.id, { ...rest, title: rest.title });
      }
      const d = (await data.getGoal(g.id))!;
      return json({ ...data.slimGoal(d), milestones: d.milestoneList.map((m) => ({ id: m.id, title: m.title, dueDate: m.dueDate, done: m.isDone, project: m.projectName })) });
    },
  );

  const slimLearning = (x: data.LearningRow) => ({
    id: x.id,
    title: x.title,
    kind: x.kind,
    area: x.area,
    status: x.status,
    goal: x.goal,
    progress: x.progressLabel,
    progressPct: x.pct,
    hoursSpent: Math.round((x.minutesTotal / 60) * 10) / 10,
    hoursTarget: x.hoursTarget,
    minutesThisWeek: x.minutesWeek,
    lastSession: x.lastDate,
    openSteps: x.openSteps,
    startDate: x.startDate,
    targetDate: x.targetDate,
    finishedAt: x.finishedAt,
    url: x.url,
  });
  const learningFields = {
    kind: z.enum(["cursus", "boek", "vaardigheid", "certificering", "overig"]).optional(),
    area: area.optional(),
    status: z.enum(["idee", "bezig", "gepauzeerd", "afgerond"]).optional(),
    goal: z.string().nullable().optional().describe("Waarom, wat Marc ermee wil kunnen"),
    url: z.string().nullable().optional(),
    progressDone: z.number().min(0).optional().describe("Aantal klaar (bij progressUnit) of percentage"),
    progressTotal: z.number().min(0).nullable().optional(),
    progressUnit: z.string().nullable().optional().describe("Bijv. hoofdstukken, lessen; leeg = voortgang in procenten"),
    hoursTarget: z.number().min(0).nullable().optional(),
    startDate: isoDate.nullable().optional(),
    targetDate: isoDate.nullable().optional(),
    notes: z.string().nullable().optional().describe("Aantekeningen in markdown, mag [[links]] bevatten; vervangt de hele tekst"),
  };

  server.registerTool(
    "list_learning",
    { title: "Leeronderwerpen", description: "Leeronderwerpen met status, voortgang, bestede tijd (totaal en deze week) en open stappen. Plus minuten leren deze en vorige week.", inputSchema: { status: z.array(z.enum(["idee", "bezig", "gepauzeerd", "afgerond"])).optional() }, annotations: { readOnlyHint: true } },
    async ({ status }) => {
      const sum = await data.learningSummary();
      return json({ minutesThisWeek: sum.minutesThisWeek, minutesLastWeek: sum.minutesLastWeek, topics: (await data.listLearning({ status })).map(slimLearning) });
    },
  );

  server.registerTool(
    "get_learning",
    { title: "Leeronderwerp bekijken", description: "Eén leeronderwerp met aantekeningen, vastgelegde tijd, leerplan (taken), bronnen en notities die ernaar linken.", inputSchema: { topic: z.string().describe("Id of (deel van de) titel") }, annotations: { readOnlyHint: true } },
    async ({ topic }) => {
      const id = (await resolveLearning(topic))!;
      const [x, backlinks] = await Promise.all([data.getLearning(id), data.getBacklinks("learning", id)]);
      if (!x) throw new Error("Leeronderwerp niet gevonden");
      return json({
        ...slimLearning(x),
        notes: x.notes,
        sessions: x.sessions.slice(0, 30).map((s) => ({ id: s.id, date: s.date, minutes: s.minutes, note: s.note })),
        steps: x.steps.map((t) => ({ id: t.id, title: t.title, status: t.status, planDate: t.planDate, estimateMin: t.estimateMin })),
        sources: x.sources.map((s) => ({ id: s.id, title: s.title, url: s.url, status: s.status })),
        linkedFrom: backlinks.map((b) => ({ kind: b.fromKind, id: b.fromId, title: b.title })),
      });
    },
  );

  server.registerTool(
    "create_learning",
    { title: "Leeronderwerp aanmaken", description: "Nieuw leeronderwerp (cursus, boek, vaardigheid, certificering). Alleen op verzoek van Marc.", inputSchema: { title: z.string().min(1), ...learningFields } },
    async (input) => {
      const row = await data.createLearning(input);
      return json(slimLearning((await data.getLearning(row.id))!));
    },
  );

  server.registerTool(
    "update_learning",
    { title: "Leeronderwerp wijzigen", description: "Wijzig een leeronderwerp: status (afgerond vult de einddatum), voortgang (progressDone), doel, aantekeningen. Alleen meegegeven velden veranderen.", inputSchema: { topic: z.string(), title: z.string().min(1).optional(), ...learningFields } },
    async ({ topic, ...patch }) => {
      const id = (await resolveLearning(topic))!;
      await data.updateLearning(id, patch);
      return json(slimLearning((await data.getLearning(id))!));
    },
  );

  server.registerTool(
    "log_learning",
    {
      title: "Tijd leren vastleggen",
      description: "Leg tijd vast bij een leeronderwerp (\"1 uur aan de Google Ads-cursus\"): duration als tekst (\"1u\", \"45m\", \"1:30\") of minutes. Telt mee voor doelen met uren leren.",
      inputSchema: { topic: z.string(), duration: z.string().optional(), minutes: z.number().int().positive().optional(), date: isoDate.optional(), note: z.string().optional(), source: z.enum(["mcp", "whatsapp"]).optional() },
    },
    async ({ topic, duration, minutes, date, note, source }) => {
      const id = (await resolveLearning(topic))!;
      const min = minutes ?? (duration ? (/^\d+$/.test(duration.trim()) ? Number(duration) : parseDuration(duration)) : null);
      if (!min) throw new Error("Geef duration (bijv. \"1u\") of minutes.");
      const row = await data.logLearning({ topicId: id, minutes: min, date, note, source: source ?? "mcp" });
      return json({ logged: { id: row.id, date: row.date, minutes: row.minutes }, topic: slimLearning((await data.getLearning(id))!) });
    },
  );

  server.registerTool(
    "delete_learning_session",
    { title: "Vastgelegde leertijd verwijderen", description: "Verwijder een vastgelegde sessie (id uit get_learning). Alleen op verzoek van Marc.", inputSchema: { id: z.string().uuid() }, annotations: { destructiveHint: true } },
    async ({ id }) => json({ deleted: !!(await data.deleteLearningSession(id)) }),
  );

  server.registerTool(
    "delete_learning",
    { title: "Leeronderwerp verwijderen", description: "Verwijder een leeronderwerp met de vastgelegde tijd (taken en bronnen blijven bestaan, zonder koppeling). Alleen op verzoek van Marc.", inputSchema: { topic: z.string() }, annotations: { destructiveHint: true } },
    async ({ topic }) => {
      const id = (await resolveLearning(topic))!;
      await data.deleteLearning(id);
      return json({ deleted: true });
    },
  );

  /* ---- Agenda en reviews ---- */

  server.registerTool(
    "get_calendar",
    { title: "Agenda", description: "Afspraken tussen twee datums (inclusief).", inputSchema: { from: isoDate, to: isoDate }, annotations: { readOnlyHint: true } },
    async ({ from, to }) => json((await calendarConfigured()) ? await getEvents(from, to) : { events: [], errors: ["Geen agenda gekoppeld"] }),
  );

  server.registerTool(
    "save_review",
    {
      title: "Briefing of review opslaan",
      description: "Sla een ochtendbriefing/dagafsluiting (kind=day), weekreview (week) of maandreview (month) op. Standaard overschrijft dit dezelfde periode; met append=true wordt de tekst eronder toegevoegd (bijv. dagafsluiting onder de ochtendbriefing). De dag-review van vandaag verschijnt bovenaan het Vandaag-scherm.",
      inputSchema: {
        kind: z.enum(["day", "week", "month"]),
        periodDate: isoDate.optional().describe("Dag, maandag van de week, of 1e van de maand. Standaard huidige periode."),
        body: z.string().min(1),
        append: z.boolean().optional().describe("Toevoegen in plaats van overschrijven"),
      },
    },
    async ({ kind, periodDate, body, append }) => {
      const t = today();
      const d = periodDate ?? (kind === "day" ? t : kind === "week" ? weekStart(t) : `${t.slice(0, 7)}-01`);
      return json(await data.saveReview(kind, d, body, append));
    },
  );

  server.registerTool(
    "list_reviews",
    { title: "Reviews", description: "Eerdere briefings en reviews.", inputSchema: { kind: z.enum(["day", "week", "month"]).optional(), limit: z.number().int().positive().max(100).optional() }, annotations: { readOnlyHint: true } },
    async ({ kind, limit }) => json(await data.listReviews(kind, limit)),
  );

  server.registerTool(
    "send_push",
    {
      title: "Pushmelding sturen",
      description:
        "Stuur Marc een pushmelding op zijn telefoon (en andere aangemelde apparaten). Alleen voor iets wat nu zijn aandacht nodig heeft of waar hij om vroeg, bijv. een herinnering of 'briefing staat klaar'. Kort houden: titel max. 60 tekens, tekst 1 of 2 zinnen. url opent een pagina in Marc OS bij aantikken (bijv. /reviews of /taken/<id>).",
      inputSchema: {
        title: z.string().min(1).max(120),
        body: z.string().max(400),
        url: z.string().regex(/^\//).optional().describe("Pad in Marc OS, bijv. /reviews"),
      },
    },
    async ({ title, body, url }) => json(await sendPush({ title, body, url, tag: `assistant-${Date.now()}` }, "assistant")),
  );

  return server;
}

/** Alle tools die nu aangeboden worden (met de modules van dit moment). */
export async function toolRegistry(): Promise<Map<string, ToolEntry>> {
  const collect = new Map<string, ToolEntry>();
  buildServer(await getModules(), { collect });
  return collect;
}

/** Schrijfacties die Hermes kan voorstellen, voor de instellingen (welke mogen zonder akkoord). */
export async function writeTools() {
  return [...(await toolRegistry()).values()]
    .filter((t) => !t.readOnly)
    .map((t) => ({ name: t.name, title: t.config.title ?? t.name, destructive: !!t.config.annotations?.destructiveHint, neverAuto: agent.NEVER_AUTO.has(t.name) }));
}

/** Voer een tool uit met opgeslagen argumenten (na akkoord). Gooit een fout met een leesbare melding. */
export async function executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const entry = (await toolRegistry()).get(name);
  if (!entry) throw new Error(`De actie ${name} is nu niet beschikbaar (staat de module uit?).`);
  const parsed = z.object(entry.config.inputSchema ?? {}).strict().safeParse(args);
  if (!parsed.success) throw new Error(`Ongeldige gegevens: ${parsed.error.issues.map((i) => `${i.path.join(".") || "invoer"}: ${i.message}`).join("; ")}`);
  const res = await entry.cb(parsed.data, {});
  const text = res.content?.map((c) => c.text).join("\n") ?? "";
  if (res.isError) throw new Error(text || "Mislukt");
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Een voorstel uitvoeren na akkoord van Marc. Kan maar één keer (claimProposal). */
export async function approveProposal(id: string, via: agent.DecidedVia, note?: string | null) {
  const p = await agent.claimProposal(id);
  if (!p) {
    const now = await agent.getProposal(id);
    return { ok: false as const, error: now ? `Dit voorstel is al ${now.status === "running" ? "bezig" : "afgehandeld"}.` : "Voorstel niet gevonden.", proposal: now };
  }
  await agent.log({ actor: "marc", kind: "approved", tool: p.tool, summary: `Akkoord: ${p.title}`, proposalId: id, detail: { via, edited: p.edited } });
  try {
    const result = await executeTool(p.tool, p.args as Record<string, unknown>);
    const done = await agent.finishProposal(id, { ok: true, result }, via, note);
    await agent.log({ actor: "hermes", kind: "executed", tool: p.tool, summary: `Uitgevoerd: ${p.title}`, proposalId: id });
    return { ok: true as const, proposal: done };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const done = await agent.finishProposal(id, { ok: false, error }, via, note);
    await agent.log({ actor: "hermes", kind: "failed", tool: p.tool, summary: `Mislukt: ${p.title}: ${error}`, proposalId: id });
    return { ok: false as const, error, proposal: done };
  }
}

/** Argumenten van een open voorstel aanpassen (Marc, voor akkoord). Wordt eerst gecontroleerd. */
export async function editProposal(id: string, args: Record<string, unknown>) {
  const p = await agent.getProposal(id);
  if (!p || p.status !== "pending") throw new Error("Dit voorstel staat niet meer open.");
  const entry = (await toolRegistry()).get(p.tool);
  if (!entry) throw new Error("Deze actie is nu niet beschikbaar.");
  const parsed = z.object(entry.config.inputSchema ?? {}).strict().safeParse(args);
  if (!parsed.success) throw new Error(`Ongeldige gegevens: ${parsed.error.issues.map((i) => `${i.path.join(".") || "invoer"}: ${i.message}`).join("; ")}`);
  return agent.updateProposalArgs(id, args);
}

/** Stateless: per request een nieuwe server en transport. */
export async function handleMcp(req: Request, role: McpRole = "owner"): Promise<Response> {
  const modules = await getModules();
  const server = buildServer(modules, { role, autoTools: role === "agent" ? await agent.getAutoTools() : undefined });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // Response is al opgebouwd (enableJsonResponse), dus opruimen kan direct
    void transport.close();
    void server.close();
  }
}
