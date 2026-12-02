import { PageHeader } from "@/components/brand";
import { Badge, Bar, Tabs } from "@/components/ui";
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

  // Lijst: per klant, dan eigen bedrijf, dan privé (design 2 december)
  const byClient = new Map<string, typeof rows>();
  for (const r of rows.filter((r) => r.project.area === "zakelijk" && r.project.clientId)) byClient.set(r.clientName ?? "Klant", [...(byClient.get(r.clientName ?? "Klant") ?? []), r]);
  const groups = [
    ...[...byClient.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([title, items]) => ({ title, items })),
    { title: "Eigen bedrijf", items: rows.filter((r) => r.project.area === "zakelijk" && !r.project.clientId) },
    { title: "Privé", items: rows.filter((r) => r.project.area === "prive") },
  ].filter((g) => g.items.length);
  const active = rows.filter((r) => r.project.status === "active").length;
  const hold = rows.filter((r) => r.project.status === "waiting").length;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Zakelijk en privé" title="Projecten" sub={`${active} lopend${hold ? ` · ${hold} wacht` : ""}`}>
        <a href="#nieuw" className="btn-primary">
          Nieuw project
        </a>
      </PageHeader>

      <Tabs
        variant="line"
        className="-mt-2"
        active={board ? "/projecten?weergave=bord" : alles ? "/projecten?alles=1" : "/projecten"}
        items={[
          { href: "/projecten", label: "Lopend" },
          { href: "/projecten?alles=1", label: "Ook afgerond" },
          { href: "/projecten?weergave=bord", label: "Bord" },
        ]}
      />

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

      {!board && groups.length === 0 && <p className="text-sm text-steen">Nog geen projecten.</p>}

      {!board &&
        groups.map((g) => (
          <section key={g.title} className="space-y-3">
            <h2 className="text-xs uppercase tracking-[0.18em] text-steen">{g.title}</h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {g.items.map(({ project, clientName, goalTitle, openTasks, doneTasks, nextMilestone, nextTask }) => {
                const total = openTasks + doneTasks;
                const pct = total ? (doneTasks / total) * 100 : 0;
                const busy = project.status === "active" && openTasks > 0 && doneTasks > 0;
                return (
                  <Link
                    key={project.id}
                    href={`/projecten/${project.id}`}
                    className={`block rounded-md border px-5 py-4 transition-colors hover:border-steen ${busy ? "border-diep/70 bg-parel" : "border-lijn bg-vlak"}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 text-[17px] font-bold leading-snug text-nacht">{project.name}</p>
                      {project.status !== "active" ? <Badge>{PROJECT_STATUS[project.status]}</Badge> : busy ? <Badge tone="diep">Nu bezig</Badge> : null}
                    </div>
                    <p className="mt-1 truncate text-xs text-steen">
                      {[clientName ?? (project.area === "prive" ? "privé" : "eigen bedrijf"), project.dueDate && `deadline ${formatShort(project.dueDate)}`, `${openTasks} open`].filter(Boolean).join(" · ")}
                    </p>
                    <Bar value={pct} max={100} className="mt-3" />
                    <p className="mt-3 truncate text-xs text-grafiet">
                      {nextTask ? `Volgende: ${nextTask}` : goalTitle ? `Draagt bij aan: ${goalTitle}` : "Nog geen taken"}
                      {nextMilestone ? ` · mijlpaal ${nextMilestone.title}${nextMilestone.dueDate ? ` ${formatShort(nextMilestone.dueDate)}` : ""}` : ""}
                    </p>
                  </Link>
                );
              })}
            </div>
          </section>
        ))}

      <section id="nieuw" className="scroll-mt-8 rounded-md border border-lijn bg-vlak p-5">
        <h2 className="mb-3 text-xs uppercase tracking-[0.18em] text-steen">Nieuw project</h2>
        <form action={createProjectAction} className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]">
          <input name="name" required placeholder="Naam van het project..." className="input col-span-2 md:col-span-1" />
          <AreaSelect />
          <ClientSelect clients={options.clients} />
          <button className="btn-primary col-span-2 md:col-span-1">Aanmaken</button>
        </form>
      </section>
    </div>
  );
}
