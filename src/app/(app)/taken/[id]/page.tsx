import Link from "next/link";
import { formatShort } from "@/lib/dates";
import { notFound } from "next/navigation";
import { AttachmentSection } from "@/components/attachment-parts";
import { SectionTitle } from "@/components/brand";
import { SubtaskChecklist, SubtaskCount } from "@/components/subtask-parts";
import { AreaSelect, ClientSelect, Field, GoalSelect, PrioritySelect, ProjectSelect, RecurrenceSelect, TaskStatusSelect } from "@/components/forms";
import { findLearning, getTask, goalOptions, listAttachments, listRhythms } from "@/lib/data";
import { getOptions } from "@/lib/options";
import { deleteTaskAction, updateTaskAction } from "../../../actions";

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [task, options, rhythms, files, goals] = await Promise.all([getTask(id), getOptions(), listRhythms(), listAttachments("task", id), goalOptions()]);
  if (!task) notFound();
  const learning = task.learningId ? await findLearning(task.learningId) : null;

  return (
    <div className="space-y-5">
      <Link href="/taken" className="mb-6 inline-block text-sm text-steen hover:text-nacht">← Taken</Link>
      {task.parentId && task.parentTitle && (
        <p className="text-sm text-steen">
          Subtaak van <Link href={`/taken/${task.parentId}`} className="font-bold text-nacht underline">{task.parentTitle}</Link>
        </p>
      )}
      {learning && (
        <p className="text-sm text-steen">
          Stap in het leerplan van <Link href={`/leren/${learning.id}`} className="font-bold text-nacht underline">{learning.title}</Link>
        </p>
      )}
      <form action={updateTaskAction.bind(null, id)} className="space-y-4">
        <input name="title" defaultValue={task.title} className="input w-full text-lg font-medium" required />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Status"><TaskStatusSelect value={task.status} /></Field>
          <Field label="Gebied"><AreaSelect value={task.area} /></Field>
          <Field label="Prioriteit"><PrioritySelect value={task.priority} /></Field>
          <Field label={task.waitingSince ? `Wacht op (sinds ${formatShort(task.waitingSince)})` : "Wacht op"}>
            <input name="waitingFor" defaultValue={task.waitingFor ?? ""} placeholder="Wie of wat? Leeg = niet wachten" className="input w-full" autoComplete="off" />
          </Field>
          <Field label="Klant"><ClientSelect clients={options.clients} value={task.clientId} /></Field>
          <Field label="Project"><ProjectSelect projects={options.projects} value={task.projectId} /></Field>
          <Field label="Herhaling"><RecurrenceSelect value={task.recurrence} /></Field>
          <Field label="Plannen op"><input type="date" name="planDate" defaultValue={task.planDate ?? ""} className="input w-full" /></Field>
          <Field label="Deadline"><input type="date" name="dueDate" defaultValue={task.dueDate ?? ""} className="input w-full" /></Field>
          <Field label="Blok (dagritme)">
            <select name="planBlockId" defaultValue={task.planBlockId ?? ""} className="input w-full">
              <option value="">Geen blok</option>
              {rhythms.map((r) => (
                <optgroup key={r.id} label={r.name}>
                  {r.blocks.map((b) => <option key={b.id} value={b.id}>{b.startTime} {b.title}</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field label="Tijd (optioneel)"><input type="time" name="planTime" defaultValue={task.planTime ?? ""} className="input w-full" /></Field>
          <Field label="Draagt bij aan doel"><GoalSelect goals={goals} value={task.goalId} /></Field>
          <Field label="Inschatting (min)"><input type="number" name="estimateMin" min={5} step={5} defaultValue={task.estimateMin ?? ""} className="input w-full" /></Field>
        </div>
        <Field label="Notities">
          <textarea name="notes" defaultValue={task.notes ?? ""} rows={6} className="input w-full" />
        </Field>
        <input type="hidden" name="back" value="/taken" />
        <div className="flex gap-2">
          <button className="btn-primary">Opslaan</button>
          <Link href="/taken" className="btn">Annuleren</Link>
        </div>
      </form>
      {!task.parentId && (
        <section>
          <SectionTitle aside={(task.subtasks?.length ?? 0) > 0 ? <span className="text-xs text-steen"><SubtaskCount items={task.subtasks!} /></span> : undefined}>
            Subtaken
          </SectionTitle>
          <div className="card px-4 py-2">
            <SubtaskChecklist parentId={id} items={task.subtasks ?? []} editable />
          </div>
          {(task.subtasks?.length ?? 0) > 0 && (
            <p className="mt-2 text-xs text-steen">Rond je de taak af, dan gaan de open subtaken mee. Bij een terugkerende taak komen de subtaken de volgende keer weer open terug.</p>
          )}
        </section>
      )}
      <AttachmentSection kind="task" ownerId={id} items={files} />
      <form action={deleteTaskAction.bind(null, id, "/taken")}>
        <button className="btn-ghost text-xs text-nacht">Taak verwijderen</button>
      </form>
    </div>
  );
}
