"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { deleteTaskAction, planTaskAction, reorderTasksAction, toggleTaskAction } from "@/app/actions";
import { DeleteButton } from "./delete-button";
import { Swipe } from "./swipe";
import type { TaskWithRefs } from "@/lib/data";
import { StartTimerButton } from "./timer";
import { useModules } from "./modules-context";
import { DragHandle, SortableList, type DragHandleProps } from "./sortable";
import { SubtaskChecklist, SubtaskCount } from "./subtask-parts";

const daysSince = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

type Props = {
  task: TaskWithRefs;
  today: string;
  tomorrow: string;
  showClient?: boolean;
  showProject?: boolean;
  /** Greep om te slepen (eigen volgorde); de rij zit dan in een sleeplijst */
  handle?: DragHandleProps;
};

const nlDate = new Intl.DateTimeFormat("nl-NL", {
  day: "numeric",
  month: "short",
});

function label(iso: string, today: string, tomorrow: string) {
  if (iso === today) return "Vandaag";
  if (iso === tomorrow) return "Morgen";
  return nlDate.format(new Date(`${iso}T12:00:00`));
}

export function TaskRow({ task, today, tomorrow, showClient = true, showProject = true, handle }: Props) {
  const [pending, start] = useTransition();
  const [done, setDone] = useOptimistic(task.status === "done");
  const [open, setOpen] = useState(false);
  const modules = useModules();
  const subs = task.subtasks ?? [];
  const Tag = handle ? "div" : "li";

  const when = task.planDate ?? task.dueDate;
  const overdue = !done && when != null && when < today;
  const deadlineSoon = !done && task.dueDate != null && task.dueDate <= tomorrow;
  const high = task.priority === 1 && !done;
  const meta = [showClient && task.clientName, showProject && task.projectName].filter(Boolean) as string[];

  return (
    <Tag className={pending ? "opacity-50" : ""}>
      <Swipe
        label={task.title}
        onToday={handle || done || when === today ? undefined : () => planTaskAction(task.id, today)}
        onLater={handle || done ? undefined : () => planTaskAction(task.id, tomorrow)}
        onDelete={handle ? undefined : () => deleteTaskAction(task.id)}
      >
        <div className="group relative flex items-start gap-4 px-5 py-3.5 transition-colors hover:bg-parel/50">
          {handle && <DragHandle handle={handle} label={`Verslepen: ${task.title}`} />}
          <button
            aria-label={done ? "Heropenen" : "Afronden"}
            onClick={() =>
              start(async () => {
                setDone(!done);
                await toggleTaskAction(task.id, !done);
              })
            }
            className={`mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[3px] text-[11px] font-bold transition-colors ${
              done
                ? "border-[1.5px] border-diep bg-diep text-op-nacht"
                : overdue
                  ? "border-[1.5px] border-rood hover:border-steen"
                  : high
                    ? "border-2 border-diep"
                    : "border-[1.5px] border-steen hover:border-steen"
            }`}
          >
            {done ? "✓" : ""}
          </button>

          <div className="min-w-0 flex-1">
            <Link
              href={`/taken/${task.id}`}
              className={`block text-[15px] leading-snug ${done ? "text-steen line-through" : high ? "font-bold text-nacht" : "text-nacht hover:underline"}`}
            >
              {task.title}
            </Link>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-steen">
              {task.parentTitle && task.parentId && (
                <Link href={`/taken/${task.parentId}`} className="text-grafiet hover:text-nacht" title="Hoofdtaak">
                  ↳ {task.parentTitle}
                </Link>
              )}
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full border border-steen ${task.area === "prive" ? "bg-transparent" : "bg-steen"}`}
                title={task.area === "prive" ? "Privé" : "Zakelijk"}
              />
              {meta.map((m) => (
                <span key={m}>{m}</span>
              ))}
              {when && <span className={overdue ? "text-rood" : ""}>{overdue ? `te laat sinds ${label(when, today, tomorrow)}` : label(when, today, tomorrow)}</span>}
              {task.dueDate && task.planDate && task.dueDate !== task.planDate && (
                <span className={deadlineSoon ? "text-rood" : ""}>deadline {label(task.dueDate, today, tomorrow)}</span>
              )}
              {task.recurrence !== "none" && <span title="Terugkerend">↻</span>}
              {task.status === "waiting" && (
                <span className="chip" title={task.waitingSince ? `Sinds ${task.waitingSince}` : undefined}>
                  wacht op{task.waitingFor ? ` ${task.waitingFor}` : ""}
                  {task.waitingSince && today && daysSince(task.waitingSince, today) >= 7 ? ` · ${daysSince(task.waitingSince, today)} dagen` : ""}
                </span>
              )}
              {task.estimateMin ? <span>{task.estimateMin} min</span> : null}
              {subs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setOpen((o) => !o)}
                  aria-expanded={open}
                  className="inline-flex items-center gap-1 rounded-sm px-1 hover:bg-parel hover:text-nacht"
                  title={open ? "Subtaken verbergen" : "Subtaken tonen"}
                >
                  <SubtaskCount items={subs} />
                  <span aria-hidden="true" className={`transition-transform ${open ? "rotate-90" : ""}`}>
                    ›
                  </span>
                </button>
              )}
            </div>
            {open && subs.length > 0 && (
              <div className="mt-2 border-l-2 border-lijn pl-3">
                <SubtaskChecklist parentId={task.id} items={subs} />
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!done && modules.uren && <StartTimerButton taskId={task.id} />}
            {!done && when !== today && (
              <button className="btn btn-sm border-diep text-diep" onClick={() => start(() => planTaskAction(task.id, today))}>
                Vandaag
              </button>
            )}
            {!done && when !== tomorrow && (
              <button className="btn btn-sm hidden md:inline-flex" onClick={() => start(() => planTaskAction(task.id, tomorrow))}>
                Morgen
              </button>
            )}
            {/* Verwijderen: prullenbakje op de Mac, vegen op de telefoon */}
            <DeleteButton label={task.title} disabled={pending} onDelete={() => start(() => deleteTaskAction(task.id))} />
          </div>
        </div>
      </Swipe>
    </Tag>
  );
}

export function TaskList({
  tasks,
  today,
  tomorrow,
  empty,
  showClient,
  showProject,
  sortable = false,
}: {
  tasks: TaskWithRefs[];
  today: string;
  tomorrow: string;
  empty?: string;
  showClient?: boolean;
  showProject?: boolean;
  /** Eigen volgorde: rijen met een greep om te slepen */
  sortable?: boolean;
}) {
  const [, start] = useTransition();
  if (!tasks.length) return <p className="px-5 py-4 text-sm text-steen">{empty ?? "Niets hier."}</p>;
  if (sortable)
    return (
      <SortableList
        items={tasks}
        className="divide-y divide-lijn"
        onReorder={(ids) => start(() => reorderTasksAction(ids))}
        renderItem={(t, handle) => <TaskRow task={t} today={today} tomorrow={tomorrow} showClient={showClient} showProject={showProject} handle={handle} />}
      />
    );
  return (
    <ul className="divide-y divide-lijn">
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} today={today} tomorrow={tomorrow} showClient={showClient} showProject={showProject} />
      ))}
    </ul>
  );
}
