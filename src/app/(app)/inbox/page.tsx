import { PageHeader } from "@/components/brand";
import { AttachmentList, CaptureForm, InboxEditForm } from "@/components/attachment-parts";
import { Markdown } from "@/components/markdown";
import { AreaSelect, ClientSelect, NoteTypeSelect, ProjectSelect } from "@/components/forms";
import { attachmentsFor, listNotes } from "@/lib/data";
import { getOptions } from "@/lib/options";
import { today } from "@/lib/dates";
import { inboxToNoteAction, inboxToSourceAction, inboxToTaskAction, inboxToTodayAction, removeNoteAction } from "../../actions";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { firstUrl } from "@/lib/data";

export default async function InboxPage() {
  const [items, options] = await Promise.all([listNotes({ type: "inbox" }), getOptions()]);
  const files = await attachmentsFor(
    "note",
    items.map((i) => i.note.id),
  );
  const t = today();

  const ago = (d: Date) => {
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Amsterdam" }).format(d);
    if (day === t) return new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }).format(d);
    return new Intl.DateTimeFormat("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Amsterdam" }).format(d);
  };

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Braindump" title="Inbox" sub="Alles wat je snel vastlegt. Maak er een taak, notitie of bron van, of gooi het weg. Bijlagen gaan mee.">
        <span className="text-xs text-steen">{items.length ? `${items.length} te verwerken` : "leeg"}</span>
      </PageHeader>
      <div className="-mt-2 rounded-md border border-lijn bg-vlak p-5">
        <CaptureForm startOpen />
      </div>

      {items.length === 0 && <p className="text-sm text-steen">Je inbox is leeg. Lekker.</p>}

      <ul className="space-y-4">
        {items.map(({ note }) => (
          <li key={note.id} className="group overflow-hidden rounded-md border border-lijn">
            <Swipe label={note.title} onToday={inboxToTodayAction.bind(null, note.id)} onDelete={removeNoteAction.bind(null, note.id)}>
              <div className="space-y-4 p-5">
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[17px] font-bold text-nacht">{note.title}</p>
                    <span className="flex shrink-0 items-center gap-1 text-xs text-steen">
                      {ago(note.createdAt)}
                      {/* Weggooien: prullenbakje op de Mac, vegen op de telefoon */}
                      <DeleteButton label={note.title} onDelete={removeNoteAction.bind(null, note.id)} />
                    </span>
                  </div>
                  {note.body && <Markdown text={note.body} className="text-sm text-sub" />}
                  <AttachmentList items={files.get(note.id) ?? []} />
                  <details>
                    <summary className="cursor-pointer select-none text-xs text-steen hover:text-nacht">Uitwerken of bijlage toevoegen</summary>
                    <div className="mt-2">
                      <InboxEditForm id={note.id} title={note.title} body={note.body} />
                    </div>
                  </details>
                </div>

                <form action={inboxToTaskAction.bind(null, note.id)} className="grid grid-cols-2 items-center gap-2 md:flex md:flex-wrap">
                  <span className="col-span-2 text-xs uppercase tracking-[0.18em] text-steen md:mr-1">Maak taak</span>
                  <AreaSelect />
                  <ClientSelect clients={options.clients} />
                  <ProjectSelect projects={options.projects} />
                  <input type="date" name="planDate" defaultValue={t} className="input" />
                  <button className="btn-primary col-span-2 md:col-span-1">Maak taak</button>
                </form>

                <div className="flex flex-wrap items-start gap-2">
                  <details className="group">
                    <summary className="btn cursor-pointer list-none">Bewaar als notitie</summary>
                    <form action={inboxToNoteAction.bind(null, note.id)} className="mt-2 grid grid-cols-2 gap-2 md:flex md:flex-wrap">
                      <NoteTypeSelect withoutInbox />
                      <AreaSelect allowEmpty />
                      <ClientSelect clients={options.clients} />
                      <ProjectSelect projects={options.projects} />
                      <button className="btn-primary">Bewaren</button>
                    </form>
                  </details>
                  <form action={inboxToSourceAction.bind(null, note.id)}>
                    <button className="btn">{firstUrl(`${note.title}\n${note.body ?? ""}`) ? "Bewaar als bron" : "Bewaar als idee"}</button>
                  </form>
                </div>
              </div>
            </Swipe>
          </li>
        ))}
      </ul>
    </div>
  );
}
