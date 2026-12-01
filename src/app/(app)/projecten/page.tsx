import { PageHeader, SectionTitle } from "@/components/brand";
import Link from "next/link";
import { AreaSelect, ClientSelect } from "@/components/forms";
import { ProjectBoard, type BoardCard, type BoardStatus } from "@/components/project-board";
import { listProjects, projectPct } from "@/lib/data";
import { formatShort, today } from "@/lib/dates";
import { PROJECT_STATUS } from "@/lib/labels";
import { getOptions } from "@/lib/options";
import { createProjectAction } from "../../actions";

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ alles?: string; weergave?: string }> }) {
  const { alles, weergave } = await searchParams;
  const board = weergave === "bord";
  const [rows, options] = await Promise.all([listProjects(board ? { board: true } : { includeClosed: !!alles }), getOptions()]);

  const groups = [
    { title: "Klanten", items: rows.filter((r) => r.project.area === "zakelijk" && r.project.clientId) },
    { title: "Bedrijf algemeen", items: rows.filter((r) => r.project.area === "zakelijk" && !r.project.clientId) },
    { title: "Privé", items: rows.filter((r) => r.project.area === "prive") },
  ];

  return (
    <div className="space-y-10">
      <PageHeader eyebrow="Overzicht" title="Projecten">
        <div className="flex flex-wrap gap-4">
          <Link href="/projecten" className={!board ? "tab-active" : "tab"}>Lijst</Link>
          <Link href="/projecten?weergave=bord" className={board ? "tab-active" : "tab"}>Bord</Link>
          {!board && (
            <Link href={alles ? "/projecten" : "/projecten?alles=1"} className="tab">
              {alles ? "Alleen lopende" : "Toon ook afgerond"}
            </Link>
          )}
        </div>
      </PageHeader>

      <form action={createProjectAction} className="card grid grid-cols-2 gap-2 p-2 md:grid-cols-4">
        <input name="name" required placeholder="Nieuw project..." className="input col-span-2 md:col-span-1" />
        <AreaSelect />
        <ClientSelect clients={options.clients} />
        <button className="btn-primary">Aanmaken</button>
      </form>

      {board && (
        <ProjectBoard
          today={today()}
          cards={rows.map(
            (r): BoardCard => ({
              id: r.project.id,
              name: r.project.name,
              status: r.project.status as BoardStatus,
              area: r.project.area,
              client: r.clientName,
              goal: r.goalTitle,
              dueDate: r.project.dueDate,
              pct: projectPct(r),
              openTasks: r.openTasks,
              doneTasks: r.doneTasks,
              nextMilestone: r.nextMilestone,
              nextTask: r.nextTask,
            }),
          )}
        />
      )}

      {!board && groups.map((g) => (
        <section key={g.title} className="space-y-2">
          <SectionTitle>{g.title}</SectionTitle>
          {g.items.length === 0 ? (
            <p className="text-sm text-steen">Geen projecten.</p>
          ) : (
            <div className="card divide-y divide-lijn">
              {g.items.map(({ project, clientName, goalTitle, openTasks, doneTasks, nextMilestone }) => {
                const total = openTasks + doneTasks;
                return (
                  <Link key={project.id} href={`/projecten/${project.id}`} className="flex items-center gap-3 px-3 py-2.5 hover:bg-parel">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{project.name}</p>
                      <p className="text-xs text-steen">
                        {[clientName, PROJECT_STATUS[project.status], project.dueDate && `deadline ${formatShort(project.dueDate)}`, goalTitle && `doel: ${goalTitle}`].filter(Boolean).join(" · ")}
                      </p>
                      {nextMilestone && (
                        <p className="mt-0.5 text-xs text-grafiet">◆ {nextMilestone.title}{nextMilestone.dueDate && <span className="text-steen"> · {formatShort(nextMilestone.dueDate)}</span>}</p>
                      )}
                    </div>
                    {total > 0 && (
                      <div className="w-24 text-right">
                        <div className="h-1.5 rounded bg-lijn">
                          <div className="h-1.5 rounded bg-nacht" style={{ width: `${(doneTasks / total) * 100}%` }} />
                        </div>
                        <p className="mt-1 text-xs text-steen">{Math.round((doneTasks / total) * 100)}% · {openTasks} open</p>
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
