import { PageHeader } from "@/components/brand";
import { KpiTiles, Panel } from "@/components/cockpit";
import { Badge } from "@/components/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentSection } from "@/components/attachment-parts";
import { AreaSelect, ClientSelect, Field, GoalSelect, ProjectStatusSelect } from "@/components/forms";
import { ProjectMilestones } from "@/components/project-parts";
import { NoteList } from "@/components/note-list";
import { BacklinksPanel } from "@/components/brain-parts";
import { QuickAddTask } from "@/components/quick-add";
import { TaskList } from "@/components/task-row";
import { getBacklinks, getProject, goalOptions, listAttachments, listNotes, listProjectMilestones, listTasks, projectHours, projectPct, recentDescriptions } from "@/lib/data";
import { BudgetLine, ManualTimeForm, RecentEntries } from "@/components/time-parts";
import { StartTimerButton } from "@/components/timer";
import { formatHours } from "@/lib/duration";
import { addDaysIso, formatShort, today } from "@/lib/dates";
import { PROJECT_STATUS } from "@/lib/labels";
import { getOptions } from "@/lib/options";
import { getModules } from "@/lib/settings";
import { createNoteAction, deleteProjectAction, updateProjectAction } from "../../../actions";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = await getProject(id);
  if (!row) notFound();
  const { project, clientName, goalTitle } = row;
  const modules = await getModules();
  const [open, done, notesRows, options, hours, descriptions, backlinks, files, milestones, goals] = await Promise.all([
    listTasks({ projectId: id, view: "open", order: "eigen" }),
    listTasks({ projectId: id, view: "done", limit: 20 }),
    listNotes({ projectId: id, excludeInbox: true }),
    getOptions(),
    projectHours(id),
    recentDescriptions(),
    getBacklinks("project", id),
    listAttachments("project", id),
    listProjectMilestones(id),
    goalOptions(),
  ]);
  const t = today();
  const total = row.openTasks + row.doneTasks;
  const pct = projectPct(row);
  const closed = project.status === "done" || project.status === "archived";
  const daysLeft = project.dueDate ? Math.round((Date.parse(project.dueDate) - Date.parse(t)) / 86_400_000) : null;
  const msDone = milestones.filter((m) => m.done).length;

  const nextMs = milestones.find((m) => !m.done);
  const budget = hours.budgets[0];
  const deadlineSub = project.dueDate
    ? closed
      ? "afgesloten"
      : daysLeft! < 0
        ? `${-daysLeft!} dagen over de deadline`
        : daysLeft === 0
          ? "vandaag"
          : `over ${daysLeft} dagen`
    : "geen deadline";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <>
            <Link href="/projecten" className="hover:text-nacht">
              Projecten
            </Link>
            {" · "}
            {clientName && project.clientId ? (
              <Link href={`/klanten/${project.clientId}`} className="hover:text-nacht">
                {clientName}
              </Link>
            ) : project.area === "prive" ? (
              "Privé"
            ) : (
              "Eigen bedrijf"
            )}
          </>
        }
        title={project.name}
        sub={project.description?.split("\n")[0] || undefined}
      >
        <Badge tone={project.status === "active" ? "ok" : "steen"}>{PROJECT_STATUS[project.status]}</Badge>
        {modules.uren && <StartTimerButton projectId={id} label="▶ Timer" className="btn" />}
        <a href="#gegevens" className="btn">
          Bewerken
        </a>
      </PageHeader>

      <KpiTiles
        kpis={[
          { key: "voortgang", label: "Voortgang", value: total ? `${pct}%` : "–", sub: total ? `${row.doneTasks} van ${total} taken` : "nog geen taken" },
          { key: "mijlpalen", label: "Mijlpalen", value: milestones.length ? `${msDone} van ${milestones.length}` : "–", sub: nextMs ? `volgende ${nextMs.dueDate ? formatShort(nextMs.dueDate) : nextMs.title}` : milestones.length ? "alles gehaald" : "nog geen mijlpalen" },
          ...(modules.uren ? [{ key: "uren", label: "Uren", value: formatHours(hours.minutes), sub: budget && budget.pct != null ? `${budget.pct}% van het budget` : `${formatHours(hours.billableMinutes)} declarabel` }] : []),
          { key: "deadline", label: "Deadline", value: project.dueDate ? formatShort(project.dueDate) : "–", sub: deadlineSub, alert: !closed && daysLeft != null && daysLeft < 0 },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Panel title="Open taken" aside={`${open.length}`}>
            <TaskList tasks={open} today={t} tomorrow={addDaysIso(t, 1)} showProject={false} empty="Geen open taken." sortable />
            <div className="border-t border-lijn p-3">
              <QuickAddTask clients={options.clients} projects={options.projects} defaults={{ projectId: id, clientId: project.clientId, area: project.area }} placeholder="Taak voor dit project..." />
            </div>
          </Panel>

          <Panel title="Notities" aside={`${notesRows.length}`}>
            <NoteList rows={notesRows} showClient={false} />
            <form action={createNoteAction} className="flex gap-2 border-t border-lijn p-3">
              <input type="hidden" name="projectId" value={id} />
              <input type="hidden" name="clientId" value={project.clientId ?? ""} />
              <input type="hidden" name="area" value={project.area} />
              <input type="hidden" name="type" value="note" />
              <input type="hidden" name="open" value="1" />
              <input name="title" required placeholder="Nieuwe notitie..." className="input flex-1" />
              <button className="btn">Toevoegen</button>
            </form>
          </Panel>

          {modules.uren && (
            <Panel title="Uren" aside={`${formatHours(hours.minutes)} totaal · ${formatHours(hours.billableMinutes)} declarabel`}>
              <div className="space-y-3 px-5 py-4">
                {modules.afspraken && hours.budgets.map((b) => <BudgetLine key={b.agreementId} b={b} />)}
                <RecentEntries entries={hours.recent} />
                <ManualTimeForm clients={options.clients} projects={options.projects} descriptions={descriptions} today={t} clientId={project.clientId ?? undefined} projectId={id} />
              </div>
            </Panel>
          )}

          <AttachmentSection kind="project" ownerId={id} items={files} />

          {done.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm text-steen">Afgeronde taken ({done.length})</summary>
              <div className="card mt-2">
                <TaskList tasks={done} today={t} tomorrow={addDaysIso(t, 1)} showProject={false} />
              </div>
            </details>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <Panel title="Mijlpalen" aside={milestones.length ? `${msDone} van ${milestones.length}` : undefined}>
            <div className="px-3 py-2">
              <ProjectMilestones projectId={id} items={milestones} today={t} />
            </div>
          </Panel>

          <Panel title="Gegevens">
            <dl className="px-5 py-1 text-sm">
              {[
                ["Klant", clientName ?? (project.area === "prive" ? "privé" : "eigen bedrijf")],
                ["Doel", project.goalId && goalTitle ? <Link key="d" href={`/doelen/${project.goalId}`} className="hover:underline">{goalTitle}</Link> : "niet gekoppeld"],
                ["Start", project.startDate ? formatShort(project.startDate) : "–"],
                ["Deadline", project.dueDate ? formatShort(project.dueDate) : "–"],
              ].map(([k, v]) => (
                <div key={k as string} className="flex justify-between gap-4 border-b border-lijn py-2.5 last:border-b-0">
                  <dt className="text-steen">{k}</dt>
                  <dd className="text-right text-nacht">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          {backlinks.length > 0 && <BacklinksPanel backlinks={backlinks} title="Genoemd in" />}
        </div>
      </div>

      <details id="gegevens" className="card scroll-mt-8 p-5">
        <summary className="cursor-pointer text-sm font-bold text-nacht">Project bewerken</summary>
        <form action={updateProjectAction.bind(null, id)} className="mt-4 space-y-3">
          <Field label="Naam"><input name="name" defaultValue={project.name} required className="input w-full" /></Field>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Field label="Status"><ProjectStatusSelect value={project.status} /></Field>
            <Field label="Gebied"><AreaSelect value={project.area} /></Field>
            <Field label="Klant"><ClientSelect clients={options.clients} value={project.clientId} /></Field>
            <Field label="Start"><input type="date" name="startDate" defaultValue={project.startDate ?? ""} className="input w-full" /></Field>
            <Field label="Deadline"><input type="date" name="dueDate" defaultValue={project.dueDate ?? ""} className="input w-full" /></Field>
            <Field label="Draagt bij aan doel"><GoalSelect goals={goals} value={project.goalId} current={goalTitle} /></Field>
          </div>
          <Field label="Omschrijving / scope"><textarea name="description" rows={5} defaultValue={project.description ?? ""} className="input w-full" /></Field>
          <button className="btn-primary">Opslaan</button>
        </form>
        <form action={deleteProjectAction.bind(null, id)} className="mt-3">
          <button className="btn-ghost text-xs text-rood">Project verwijderen (taken blijven bestaan)</button>
        </form>
      </details>
    </div>
  );
}
