import { PageHeader, SectionTitle } from "@/components/brand";
import { Badge, Bar, Columns, Empty, Kpi, KpiRow, Panel, Tabs } from "@/components/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClientAgreements } from "@/components/agreement-parts";
import { ClientBasicForm, ClientDetails, ClientEditForm, ContactList, DocumentList, WebsiteList } from "@/components/client-parts";
import { getModules } from "@/lib/settings";
import { NoteTypeSelect } from "@/components/forms";
import { NoteList } from "@/components/note-list";
import { BacklinksPanel } from "@/components/brain-parts";
import { QuickAddTask } from "@/components/quick-add";
import { TaskList } from "@/components/task-row";
import { clientFilings, clientHours, getBacklinks, getClientDossierFull, listLeads, listNotes, listProjects, listTasks, recentDescriptions } from "@/lib/data";
import { LeadLine } from "@/components/pipeline-parts";
import { FilingRows, NewFilingForm, ScheduleList } from "@/components/filing-parts";
import { BillingQueue, ManualTimeForm, RecentEntries, StartTimerForm } from "@/components/time-parts";
import { formatDuration, formatHours } from "@/lib/duration";
import { formatEuro, formatEuroRound } from "@/lib/money";
import { addDaysIso, formatShort, today } from "@/lib/dates";
import { CLIENT_STATUS, PROJECT_STATUS, type ClientStatus } from "@/lib/labels";
import { getOptions } from "@/lib/options";
import { createLeadAction, createNoteAction, createProjectAction, deleteClientAction } from "../../../actions";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { tab = "overzicht" } = await searchParams;
  const [dossier, modules] = await Promise.all([getClientDossierFull(id), getModules()]);
  if (!dossier) notFound();
  const { client, contacts, websites, documents, agreements, installments, mrrCents } = dossier;
  const primary = contacts.find((c) => c.isPrimary) ?? contacts[0];

  const [tasks, projectsRows, notesRows, options, hours, descriptions, leadRows, filingData, backlinks] = await Promise.all([
    listTasks({ clientId: id, view: "open" }),
    listProjects({ clientId: id, includeClosed: true }),
    listNotes({ clientId: id, excludeInbox: true }),
    getOptions(),
    clientHours(id),
    recentDescriptions(),
    listLeads({ clientId: id }),
    clientFilings(id),
    getBacklinks("client", id),
  ]);
  const bookkeeping = agreements.filter((a) => a.kind === "bookkeeping");
  const showFilings = bookkeeping.length > 0 || filingData.schedules.length > 0 || filingData.open.length > 0 || filingData.closed.length > 0;
  const filingsBlock = (
    <div className="space-y-3">
      <ScheduleList clientId={id} schedules={filingData.schedules} agreements={bookkeeping.map((a) => ({ id: a.id, name: a.label }))} />
      {(filingData.open.length > 0 || filingData.closed.length > 0) && (
        <div className="card">
          <FilingRows rows={filingData.open} showClient={false} empty="Geen open aangiftes." />
          {filingData.closed.length > 0 && (
            <details className="border-t border-lijn">
              <summary className="cursor-pointer px-3 py-2 text-xs text-steen hover:text-nacht">Laatst ingediend en afgerond ({filingData.closed.length})</summary>
              <FilingRows rows={filingData.closed} showClient={false} />
            </details>
          )}
        </div>
      )}
      <NewFilingForm clients={[]} clientId={id} />
    </div>
  );
  const t = today();
  const tomorrow = addDaysIso(t, 1);
  const clientProjects = options.projects.filter((p) => p.clientId === id);
  const base = `/klanten/${id}`;

  const year = t.slice(0, 4);
  const paidThisYear = installments.filter((i) => i.status === "paid" && i.paidAt?.startsWith(year));
  const revenueYear = paidThisYear.reduce((s, i) => s + i.amountCents, 0);
  const running = agreements.filter((a) => a.running);
  const overdue = tasks.filter((x) => (x.dueDate ?? "9999") < t).length;
  const queueMinutes = hours.queue.reduce((s, g) => s + g.minutes, 0);
  const openProjects = projectsRows.filter(({ project }) => project.status !== "done" && project.status !== "archived");
  const since = client.clientSince ? new Intl.DateTimeFormat("nl-NL", { month: "long", year: "numeric" }).format(new Date(client.clientSince)) : null;
  const tone: Record<ClientStatus, "ok" | "diep" | "steen"> = { lead: "diep", active: "ok", on_hold: "steen", past: "steen" };

  const tabs = [
    { href: base, key: "overzicht", label: "Overzicht" },
    { href: `${base}?tab=taken`, key: "taken", label: "Taken", count: tasks.length },
    { href: `${base}?tab=projecten`, key: "projecten", label: "Projecten", count: openProjects.length },
    modules.afspraken || modules.pipeline ? { href: `${base}?tab=afspraken`, key: "afspraken", label: "Afspraken" } : null,
    modules.uren ? { href: `${base}?tab=uren`, key: "uren", label: "Uren" } : null,
    modules.aangiftes ? { href: `${base}?tab=aangiftes`, key: "aangiftes", label: "Aangiftes" } : null,
    modules.websites ? { href: `${base}?tab=websites`, key: "websites", label: "Websites" } : null,
    { href: `${base}?tab=notities`, key: "notities", label: "Notities" },
    { href: `${base}?tab=gegevens`, key: "gegevens", label: modules.dossier ? "Gegevens en documenten" : "Gegevens" },
  ].filter((x) => x !== null);
  const current = tabs.find((x) => x.key === tab) ?? tabs[0];

  const taskPanel = (limit?: number) => (
    <Panel label="Open taken" aside={limit && tasks.length > limit ? <Link href={`${base}?tab=taken`} className="hover:text-nacht">{tasks.length} · alle taken</Link> : tasks.length} bodyClassName="p-0">
      <TaskList tasks={limit ? tasks.slice(0, limit) : tasks} today={t} tomorrow={tomorrow} showClient={false} empty="Geen open taken." />
      {!limit && (
        <div className="border-t border-lijn px-5 py-3">
          <QuickAddTask clients={options.clients} projects={clientProjects} defaults={{ clientId: id, area: "zakelijk" }} placeholder="Taak voor deze klant..." />
        </div>
      )}
    </Panel>
  );

  const projectPanel = (all: boolean) => (
    <Panel label="Projecten" aside={openProjects.length}>
      <div className="space-y-4">
        {(all ? projectsRows : openProjects).length === 0 && <Empty>Nog geen projecten.</Empty>}
        {(all ? projectsRows : openProjects).map(({ project, openTasks, doneTasks }) => {
          const closed = project.status === "done" || project.status === "archived";
          return (
            <Link key={project.id} href={`/projecten/${project.id}`} className="block space-y-2 hover:[&_p:first-child]:underline">
              <div className="flex items-baseline justify-between gap-3">
                <p className={`text-[15px] font-bold ${closed ? "text-steen line-through" : "text-nacht"}`}>{project.name}</p>
                <span className="shrink-0 text-xs text-steen">{PROJECT_STATUS[project.status]}</span>
              </div>
              <p className="text-xs text-steen">{[project.dueDate && `deadline ${formatShort(project.dueDate)}`, `${openTasks} open`].filter(Boolean).join(" · ")}</p>
              <Bar value={doneTasks} max={openTasks + doneTasks} />
            </Link>
          );
        })}
        {all && (
          <form action={createProjectAction} className="flex gap-2 pt-2">
            <input type="hidden" name="clientId" value={id} />
            <input type="hidden" name="area" value="zakelijk" />
            <input name="name" required placeholder="Nieuw project voor deze klant..." className="input flex-1" />
            <button className="btn">Toevoegen</button>
          </form>
        )}
      </div>
    </Panel>
  );

  const notesPanel = (
    <Panel label="Notities en gesprekken" aside={notesRows.length} bodyClassName="p-0">
      <NoteList rows={notesRows} showClient={false} empty="Nog geen notities voor deze klant." />
      <form action={createNoteAction} className="flex flex-wrap gap-2 border-t border-lijn px-5 py-3">
        <input type="hidden" name="clientId" value={id} />
        <input type="hidden" name="area" value="zakelijk" />
        <input type="hidden" name="open" value="1" />
        <NoteTypeSelect withoutInbox />
        <input name="title" required placeholder="Gespreksverslag, afspraak, info..." className="input min-w-0 flex-1" />
        <button className="btn">Toevoegen</button>
      </form>
    </Panel>
  );

  const facts: [string, React.ReactNode][] = [
    ["KvK", client.kvkNumber],
    ["Btw", client.vatNumber],
    ["Adres", [client.address, client.city].filter(Boolean).join(", ")],
    ["Betaaltermijn", `${client.paymentTermDays} dagen`],
    ["Wachtwoorden", client.vaultRef],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={["Klanten", since && `${CLIENT_STATUS[client.status].toLowerCase()} sinds ${since}`].filter(Boolean).join(" · ")}
        title={client.name}
        sub={[primary?.name, primary?.email, primary?.phone].filter(Boolean).join(" · ") || undefined}
      >
        {modules.dossier && client.tags.map((tag) => (
          <Link key={tag} href={`/klanten?tag=${encodeURIComponent(tag)}`} className="badge border-lijn text-steen hover:text-nacht">{tag}</Link>
        ))}
        <Badge tone={tone[client.status]}>{CLIENT_STATUS[client.status]}</Badge>
        <Link href={`${base}?tab=gegevens`} className="btn">Bewerken</Link>
      </PageHeader>

      <Tabs variant="line" active={current.href} items={tabs.map(({ href, label, count }) => ({ href, label, count }))} />

      {current.key === "overzicht" && (
        <>
          <KpiRow>
            <Kpi label={`Omzet ${year}`} value={formatEuroRound(revenueYear)} sub={`${paidThisYear.length} ${paidThisYear.length === 1 ? "factuur" : "facturen"} betaald`} />
            <Kpi label="Per maand" value={formatEuroRound(mrrCents)} sub={`${running.length} ${running.length === 1 ? "afspraak" : "afspraken"}`} />
            <Kpi label={`Uren ${year}`} value={formatHours(hours.rate?.minutes ?? 0)} sub={queueMinutes > 0 ? `${formatDuration(queueMinutes)} te factureren` : "niets te factureren"} />
            <Kpi label="Open taken" value={tasks.length} sub={overdue > 0 ? `${overdue} te laat` : "niets te laat"} tone={overdue > 0 ? "rood" : undefined} />
          </KpiRow>
          <Columns
            main={
              <>
                {taskPanel(5)}
                {projectPanel(false)}
                {notesPanel}
              </>
            }
            side={
              <>
                <Panel label="Contactpersonen" aside={contacts.length}>
                  {contacts.length === 0 && <Empty>Nog geen contactpersonen.</Empty>}
                  <div className="divide-y divide-lijn">
                    {contacts.map((c) => (
                      <div key={c.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="text-[15px] font-bold text-nacht">{c.name}</p>
                          <p className="truncate text-xs text-steen">{[c.role, c.email, c.phone].filter(Boolean).join(" · ")}</p>
                        </div>
                        {c.isPrimary && <Badge tone="diep">Primair</Badge>}
                      </div>
                    ))}
                  </div>
                </Panel>
                {modules.dossier && (
                  <Panel label="Gegevens" aside={<Link href={`${base}?tab=gegevens`} className="hover:text-nacht">alles</Link>}>
                    <dl className="divide-y divide-lijn text-sm">
                      {facts.map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                          <dt className="text-steen">{k}</dt>
                          <dd className="min-w-0 truncate text-right text-nacht">{v || "–"}</dd>
                        </div>
                      ))}
                    </dl>
                  </Panel>
                )}
                {modules.afspraken && (
                  <Panel label="Afspraken en termijnen" aside={mrrCents > 0 ? `${formatEuroRound(mrrCents)} p/m` : <Link href={`${base}?tab=afspraken`} className="hover:text-nacht">beheren</Link>}>
                    {running.length === 0 && <Empty>Geen lopende afspraken.</Empty>}
                    <div className="divide-y divide-lijn">
                      {running.map((a) => (
                        <Link key={a.id} href={`${base}?tab=afspraken`} className="block py-2.5 first:pt-0 last:pb-0 hover:[&_p:first-child]:underline">
                          <p className="text-[15px] text-nacht">{a.label}</p>
                          <p className="text-xs text-steen">
                            {[a.monthlyCents > 0 ? `${formatEuroRound(a.monthlyCents)} p/m` : formatEuro(a.amountCents), a.endDate ? `loopt tot ${formatShort(a.endDate)}` : a.startDate && a.startDate > t ? `start ${formatShort(a.startDate)}` : null].filter(Boolean).join(" · ")}
                          </p>
                        </Link>
                      ))}
                    </div>
                  </Panel>
                )}
              </>
            }
          />
          {backlinks.length > 0 && <BacklinksPanel backlinks={backlinks} title="Genoemd in" />}
        </>
      )}

      {current.key === "taken" && taskPanel()}
      {current.key === "projecten" && projectPanel(true)}
      {current.key === "notities" && notesPanel}

      {current.key === "afspraken" && (
        <div className="space-y-8">
          {modules.afspraken && (
            <section>
              <SectionTitle>Afspraken en termijnen</SectionTitle>
              <ClientAgreements
                clientId={id}
                agreements={agreements}
                installments={installments}
                mrrCents={mrrCents}
                websites={websites.map((w) => ({ id: w.id, name: w.domain }))}
                projects={clientProjects}
                budgets={hours.budgets}
              />
            </section>
          )}
          {modules.pipeline && (
            <section className="space-y-2">
              <SectionTitle aside={<Link href="/pipeline" className="text-xs text-steen hover:text-nacht">Pipeline</Link>}>Leads en offertes</SectionTitle>
              {leadRows.length > 0 ? (
                <div className="card"><ul className="divide-y divide-lijn">{leadRows.map((l) => <LeadLine key={l.id} l={l} />)}</ul></div>
              ) : (
                <Empty>Nog geen leads of offertes.</Empty>
              )}
              <form action={createLeadAction} className="flex gap-2">
                <input type="hidden" name="clientId" value={id} />
                <input name="title" required placeholder="Nieuwe kans bij deze klant, bijv. Extra beheer..." className="input flex-1" />
                <button className="btn">Lead toevoegen</button>
              </form>
            </section>
          )}
        </div>
      )}

      {current.key === "uren" && (
        <div className="space-y-4">
          <KpiRow>
            <Kpi label={`Uren ${year}`} value={formatHours(hours.rate?.minutes ?? 0)} />
            <Kpi label="Declarabel" value={formatHours(hours.rate?.billableMinutes ?? 0)} />
            <Kpi label="Effectief uurtarief" value={hours.rate?.rateCents != null ? formatEuro(hours.rate.rateCents) : "–"} sub={hours.rate?.rateCents != null ? `${formatEuro(hours.rate.revenueCents)} omzet` : undefined} />
            <Kpi label="Te factureren" value={formatDuration(queueMinutes)} />
          </KpiRow>
          {hours.queue.length > 0 && (
            <Panel label="Te factureren uren" bodyClassName="p-0">
              <BillingQueue groups={hours.queue} showClient={false} />
            </Panel>
          )}
          <Panel label="Recente uren" aside={<Link href={`/uren?klant=${id}`} className="hover:text-nacht">alle uren</Link>}>
            <div className="space-y-3">
              <RecentEntries entries={hours.recent} />
              <StartTimerForm clients={options.clients} projects={clientProjects} descriptions={descriptions} clientId={id} />
              <ManualTimeForm clients={options.clients} projects={clientProjects} descriptions={descriptions} today={t} clientId={id} />
            </div>
          </Panel>
        </div>
      )}

      {current.key === "aangiftes" && (
        <section id="aangiftes" className="space-y-2">
          <SectionTitle aside={<Link href="/aangiftes" className="text-xs text-steen hover:text-nacht">Alle aangiftes</Link>}>{showFilings ? "Aangiftes" : "Aangiftes (geen boekhoudafspraak)"}</SectionTitle>
          {filingsBlock}
        </section>
      )}

      {current.key === "websites" && (
        <section>
          <SectionTitle>Websites</SectionTitle>
          <WebsiteList clientId={id} sites={websites} />
        </section>
      )}

      {current.key === "gegevens" && (
        <div className="space-y-8">
          {modules.dossier && (
            <section className="space-y-2">
              <SectionTitle>Gegevens</SectionTitle>
              <ClientDetails client={client} />
              <details className="card p-4" open>
                <summary className="cursor-pointer text-sm font-bold">Klantgegevens bewerken</summary>
                <ClientEditForm client={client} />
              </details>
            </section>
          )}
          <section>
            <SectionTitle>Contactpersonen</SectionTitle>
            <ContactList clientId={id} contacts={contacts} />
          </section>
          {modules.dossier && (
            <section>
              <SectionTitle>Documenten</SectionTitle>
              <DocumentList clientId={id} documents={documents} />
            </section>
          )}
          {(client.info || !modules.dossier) && (
            <section className="space-y-2">
              <SectionTitle>Vaste informatie</SectionTitle>
              {client.info ? <p className="card whitespace-pre-wrap p-4 text-sm leading-relaxed">{client.info}</p> : <Empty>Nog geen vaste informatie.</Empty>}
              {!modules.dossier && (
                <details className="card p-4" open>
                  <summary className="cursor-pointer text-sm font-bold">Naam, status en vaste informatie bewerken</summary>
                  <ClientBasicForm client={client} />
                </details>
              )}
            </section>
          )}
          <form action={deleteClientAction.bind(null, id)} className="border-t border-lijn pt-4">
            <button className="btn-ghost text-xs">Klant verwijderen (contactpersonen, websites, documentlinks, afspraken en termijnen gaan mee; taken, projecten en notities blijven)</button>
          </form>
        </div>
      )}
    </div>
  );
}
