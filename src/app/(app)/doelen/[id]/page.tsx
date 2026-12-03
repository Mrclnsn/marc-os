import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, SectionTitle } from "@/components/brand";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { deleteGoalEntryAction } from "@/app/goal-actions";
import { GoalAdmin, GoalEntryForm, GoalForm, MilestoneForm, MilestoneRow } from "@/components/goal-parts";
import { GoalProgress, GoalLine, StatusChip } from "@/components/goal-view";
import { getGoal, goalContributions, listGoals, listHabits, listLearning, projectPct } from "@/lib/data";
import { formatDate, formatShort, today } from "@/lib/dates";
import { PROJECT_STATUS } from "@/lib/labels";
import { fmtGoalValue, GOAL_CURVES, GOAL_PER, type GoalPer } from "@/lib/goals-shared";
import { getOptions } from "@/lib/options";
import { getModules } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function GoalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await getGoal(id);
  if (!g) notFound();
  const t = today();
  const [all, habits, learning, modules, options, contrib] = await Promise.all([listGoals(), listHabits({ includeArchived: true }), listLearning(), getModules(), getOptions(), goalContributions(id)]);
  const openTasks = contrib.tasks.filter((x) => x.status !== "done");
  const doneTasks = contrib.tasks.length - openTasks.length;
  // Niet onder zichzelf of een eigen subdoel hangen
  const below = new Set<string>([g.id]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const x of all) {
      if (x.parentId && below.has(x.parentId) && !below.has(x.id)) {
        below.add(x.id);
        changed = true;
      }
    }
  }
  const e = g.eval;

  return (
    <div className="space-y-8">
      <Link href="/doelen" className="inline-block text-sm text-steen hover:text-nacht">← Doelen</Link>
      <PageHeader eyebrow={`${g.areaLabel} · ${g.periodLabel}${g.parentTitle ? ` · onder ${g.parentTitle}` : ""}`} title={g.title}>
        <StatusChip status={e.status} className="text-xs" />
      </PageHeader>

      <section className="space-y-4 rounded-md border border-diep/70 bg-parel p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-steen">Nu</p>
            <p className="mt-2 text-4xl font-bold tabular-nums leading-none text-nacht">{e.valueLabel}</p>
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-[0.18em] text-steen">Doel</p>
            <p className="mt-2 text-xl font-bold tabular-nums text-nacht">{e.targetLabel}</p>
          </div>
        </div>
        <GoalProgress pct={e.pct} expectedPct={e.expectedPct} />
        <p className="text-sm text-grafiet">{e.summary}</p>
        {e.needed && <p className="text-sm text-steen">Nodig: {e.needed}.</p>}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-lijn pt-3 text-sm sm:grid-cols-4">
          <div><dt className="label">Meetwijze</dt><dd>{g.sourceLabel ?? g.measureLabel}{g.habitTitle ? `: ${g.habitTitle}` : ""}{g.learningTitle ? ` (${g.learningTitle})` : ""}</dd></div>
          <div><dt className="label">Periode</dt><dd>{formatDate(g.startDate)} tot {formatDate(g.endDate)}</dd></div>
          <div><dt className="label">Nog</dt><dd>{e.daysLeft} {e.daysLeft === 1 ? "dag" : "dagen"} ({Math.round(e.timeFraction * 100)}% voorbij)</dd></div>
          <div>
            <dt className="label">Verloop</dt>
            <dd>{g.targetPer ? `gemiddelde ${GOAL_PER[g.targetPer as GoalPer]}` : g.measure === "milestones" && g.milestoneList.length && g.milestoneList.every((m) => m.dueDate) ? "volgens de mijlpaaldatums" : GOAL_CURVES[g.curve as keyof typeof GOAL_CURVES]}{g.startValue != null ? ` · start ${fmtGoalValue(g.startValue, g.unitType, g.noun)}` : ""}</dd>
          </div>
        </dl>
        {g.notes && <p className="whitespace-pre-line border-t border-lijn pt-3 text-sm text-grafiet">{g.notes}</p>}
      </section>

      {g.measure === "manual" && (
        <section className="space-y-3">
          <SectionTitle>Metingen</SectionTitle>
          <div className="card p-4"><GoalEntryForm goalId={g.id} today={t} unit={g.unit} /></div>
          {g.entries.length > 0 && (
            <ul className="card divide-y divide-lijn">
              {g.entries.map((x) => (
                <li key={x.id}>
                  <Swipe label={`Meting ${formatDate(x.date)}`} onDelete={deleteGoalEntryAction.bind(null, x.id)}>
                    <div className="group flex items-center gap-3 px-4 py-2">
                      <span className="hud-mono w-28 text-xs text-steen">{formatDate(x.date)}</span>
                      <span className="hud-mono font-bold tabular-nums text-nacht">{fmtGoalValue(x.value, g.unitType, g.noun)}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-steen">{[x.note, x.source !== "app" ? `via ${x.source}` : null].filter(Boolean).join(" · ")}</span>
                      <DeleteButton label={`Meting ${formatDate(x.date)}`} onDelete={deleteGoalEntryAction.bind(null, x.id)} />
                    </div>
                  </Swipe>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {(g.measure === "milestones" || g.milestoneList.length > 0) && (
        <section className="space-y-3">
          <SectionTitle aside={<span className="text-xs text-steen">{g.milestones.done} van {g.milestones.total}</span>}>Mijlpalen</SectionTitle>
          {g.milestoneList.length > 0 && <ul className="card divide-y divide-lijn">{g.milestoneList.map((m) => <MilestoneRow key={m.id} m={m} />)}</ul>}
          <div className="card p-4"><MilestoneForm goalId={g.id} projects={options.projects.map((p) => ({ id: p.id, label: p.name }))} /></div>
        </section>
      )}

      <section className="space-y-3">
        <SectionTitle aside={contrib.projects.length + contrib.tasks.length ? <span className="text-xs text-steen">{contrib.projects.length} projecten · {openTasks.length} open taken</span> : undefined}>Wat je eraan doet</SectionTitle>
        {contrib.projects.length + contrib.tasks.length === 0 ? (
          <p className="text-sm text-steen">Nog niets gekoppeld. Kies dit doel bij een project (Projectgegevens) of bij een taak, dan zie je hier wat eraan bijdraagt.</p>
        ) : (
          <div className="card divide-y divide-lijn">
            {contrib.projects.map((r) => {
              const total = r.openTasks + r.doneTasks;
              return (
                <Link key={r.project.id} href={`/projecten/${r.project.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-parel/70">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-nacht">{r.project.name}</p>
                    <p className="text-xs text-steen">
                      {["Project", PROJECT_STATUS[r.project.status], r.clientName, r.project.dueDate && `deadline ${formatShort(r.project.dueDate)}`].filter(Boolean).join(" · ")}
                    </p>
                    {r.nextTask && r.project.status !== "done" && <p className="mt-0.5 truncate text-xs text-grafiet">→ {r.nextTask}</p>}
                  </div>
                  <div className="w-24 shrink-0 text-right">
                    <div className="h-1 overflow-hidden rounded-full bg-lijn"><div className="h-1 bg-diep" style={{ width: `${projectPct(r)}%` }} /></div>
                    <p className="mt-1 text-xs tabular-nums text-steen">{total ? `${r.doneTasks}/${total} taken` : "geen taken"}</p>
                  </div>
                </Link>
              );
            })}
            {openTasks.map((x) => (
              <Link key={x.id} href={`/taken/${x.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-parel/70">
                <span className="h-[14px] w-[14px] shrink-0 rounded-[3px] border-[1.5px] border-steen" />
                <span className="min-w-0 flex-1 truncate text-sm text-grafiet">{x.title}</span>
                <span className="shrink-0 text-xs text-steen">{[x.projectName, (x.planDate ?? x.dueDate) && formatShort(x.planDate ?? x.dueDate)].filter(Boolean).join(" · ")}</span>
              </Link>
            ))}
            {doneTasks > 0 && <p className="px-4 py-2 text-xs text-steen">{doneTasks} gekoppelde {doneTasks === 1 ? "taak" : "taken"} al af</p>}
          </div>
        )}
      </section>

      {g.children.length > 0 && (
        <section className="space-y-3">
          <SectionTitle>Subdoelen</SectionTitle>
          <ul className="card divide-y divide-lijn">{g.children.map((c) => <GoalLine key={c.id} g={c} />)}</ul>
        </section>
      )}

      <section className="space-y-3">
        <SectionTitle>Bewerken</SectionTitle>
        <div className="card p-4">
          <GoalForm
            id={g.id}
            today={t}
            modules={modules}
            goal={{ ...g }}
            habits={habits.map((h) => ({ id: h.id, label: `${h.title} (${h.frequencyLabel})${h.archivedAt ? " · gestopt" : ""}` }))}
            learning={learning.map((l) => ({ id: l.id, label: l.title }))}
            parents={all.filter((x) => !below.has(x.id)).map((x) => ({ id: x.id, label: `${x.title} · ${x.periodLabel}` }))}
          />
        </div>
        <GoalAdmin id={g.id} featured={g.featured} archived={!!g.archivedAt} title={g.title} />
      </section>
    </div>
  );
}
