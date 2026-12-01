import { PageHeader } from "@/components/brand";
import { AttachmentList, CaptureForm, InboxEditForm } from "@/components/attachment-parts";
import { Markdown } from "@/components/markdown";
import { AreaSelect, ClientSelect, NoteTypeSelect, ProjectSelect } from "@/components/forms";
import { attachmentsFor, listNotes } from "@/lib/data";
import { getOptions } from "@/lib/options";
import { today } from "@/lib/dates";
import { deleteNoteAction, inboxToNoteAction, inboxToSourceAction, inboxToTaskAction } from "../../actions";
import { firstUrl } from "@/lib/data";

export default async function InboxPage() {
  const [items, options] = await Promise.all([listNotes({ type: "inbox" }), getOptions()]);
  const files = await attachmentsFor("note", items.map((i) => i.note.id));
  const t = today();

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Braindump" title="Inbox" />
      <p className="-mt-4 text-[15px] text-grafiet">Alles wat je snel hebt vastgelegd. Werk het uit, maak er een taak of notitie van, of gooi het weg. Bijlagen gaan mee.</p>
      <CaptureForm startOpen />

      {items.length === 0 && <p className="text-sm text-steen">Je inbox is leeg.</p>}

      <ul className="space-y-3">
        {items.map(({ note }) => (
          <li key={note.id} className="card p-3 space-y-3">
            <div className="space-y-2">
              <p className="font-medium">{note.title}</p>
              {note.body && <Markdown text={note.body} className="text-sm text-grafiet" />}
              <AttachmentList items={files.get(note.id) ?? []} />
              <details>
                <summary className="cursor-pointer select-none text-xs text-steen hover:text-nacht">Uitwerken of bijlage toevoegen</summary>
                <div className="mt-2">
                  <InboxEditForm id={note.id} title={note.title} body={note.body} />
                </div>
              </details>
            </div>

            <form action={inboxToTaskAction.bind(null, note.id)} className="grid grid-cols-2 gap-2 md:grid-cols-5">
              <AreaSelect />
              <ClientSelect clients={options.clients} />
              <ProjectSelect projects={options.projects} />
              <input type="date" name="planDate" defaultValue={t} className="input" />
              <button className="btn-primary">Maak taak</button>
            </form>

            <form action={inboxToNoteAction.bind(null, note.id)} className="grid grid-cols-2 gap-2 md:grid-cols-5">
              <NoteTypeSelect withoutInbox />
              <AreaSelect allowEmpty />
              <ClientSelect clients={options.clients} />
              <ProjectSelect projects={options.projects} />
              <button className="btn">Bewaar als notitie</button>
            </form>

            <div className="flex flex-wrap gap-2">
              <form action={inboxToSourceAction.bind(null, note.id)}>
                <button className="btn-ghost text-xs text-nacht">{firstUrl(`${note.title}\n${note.body ?? ""}`) ? "Bewaar als bron (link)" : "Bewaar als bron (idee)"}</button>
              </form>
              <form action={deleteNoteAction.bind(null, note.id, "/inbox")}>
                <button className="btn-ghost text-xs text-nacht">Weggooien</button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
