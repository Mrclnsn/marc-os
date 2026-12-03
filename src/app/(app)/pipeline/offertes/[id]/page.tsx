import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/brand";
import { Columns, Panel } from "@/components/ui";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { priceText } from "@/components/agreement-parts";
import { QuoteStatusChip } from "@/components/pipeline-parts";
import { QuoteLineFields } from "@/components/quote-line-fields";
import { findClientByName, getQuote, listWebsites } from "@/lib/data";
import { formatDate, today } from "@/lib/dates";
import { SERVICE_KIND } from "@/lib/labels";
import { formatEuro } from "@/lib/money";
import {
  acceptQuoteAction,
  addQuoteLineAction,
  deleteQuoteAction,
  deleteQuoteLineAction,
  duplicateQuoteAction,
  setQuoteStatusAction,
  updateQuoteAction,
  updateQuoteLineAction,
} from "@/app/actions";

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = await getQuote(id);
  if (!q) notFound();
  const clientId = q.clientId ?? q.lead.clientId;
  const sites = clientId ? await listWebsites({ clientId }) : [];
  const domains = [...new Set([...sites.map((s) => s.website.domain), ...q.lines.map((l) => l.domain).filter((d): d is string => !!d)])];
  const editable = q.status !== "accepted";
  const sameName = !clientId ? await findClientByName(q.lead.companyName) : null;
  const existing = sameName && sameName.name.trim().toLowerCase() === q.lead.companyName.trim().toLowerCase() ? sameName : null;
  const company = q.clientName ?? q.lead.companyName;
  const t = today();
  const hasWebsite = q.lines.some((l) => l.kind === "website" && l.pricing === "one_off");
  const newDomains = q.lines.map((l) => l.domain).filter((d): d is string => !!d && !sites.some((s) => s.website.domain === d));

  const steps = [
    { key: "draft", label: "Concept", date: q.quoteDate, done: true },
    { key: "sent", label: "Verstuurd", date: q.sentAt, done: q.status !== "draft" },
    {
      key: "accepted",
      label: q.status === "rejected" ? "Afgewezen" : q.status === "expired" ? "Verlopen" : "Akkoord",
      date: q.decidedAt,
      done: q.status === "accepted" || q.status === "rejected" || q.status === "expired",
    },
    { key: "done", label: "Verwerkt in afspraken", date: null, done: q.status === "accepted" && q.lines.some((l) => l.agreementId) },
  ];

  return (
    <div className="space-y-6">
      <Link href={`/pipeline/${q.leadId}`} className="inline-block text-sm text-steen hover:text-nacht">
        ← {company} · {q.lead.title}
      </Link>
      <PageHeader eyebrow={`Pipeline · ${company}`} title={q.title ? `${q.title} ${q.number}` : `Offerte ${q.number}`} sub={q.notes ? q.notes.split("\n")[0] : undefined}>
        <QuoteStatusChip status={q.status} />
        {q.url && (
          <a href={q.url} target="_blank" rel="noreferrer" className="btn">
            Document openen
          </a>
        )}
        {q.status === "draft" && (
          <form action={setQuoteStatusAction.bind(null, id, "sent")}>
            <button className="btn-primary">Markeer als verstuurd</button>
          </form>
        )}
      </PageHeader>

      <Columns
        main={
          <>
            <Panel label="Regels" aside="excl. btw" bodyClassName="p-0">
              {q.lines.length === 0 && <p className="px-5 py-3 text-sm text-steen">Nog geen regels. Voeg hieronder een dienst toe.</p>}
              <ul className="divide-y divide-lijn">
                {q.lines.map((l) => (
                  <li key={l.id}>
                    <Swipe label={l.description || SERVICE_KIND[l.kind]} onDelete={editable ? deleteQuoteLineAction.bind(null, l.id) : undefined}>
                      <div className="group px-5 py-3 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-nacht">{l.description || SERVICE_KIND[l.kind]}</p>
                            <p className="text-xs text-steen">
                              {SERVICE_KIND[l.kind]}
                              {l.domain && ` · ${l.domain}`}
                              {l.budgetCents ? ` · budget ${formatEuro(l.budgetCents)}` : ""}
                              {l.sessionsPerMonth ? ` · ${l.sessionsPerMonth} sessies/mnd` : ""}
                              {l.startDate && ` · start ${formatDate(l.startDate)}`}
                              {l.agreementId && clientId && (
                                <>
                                  {" "}
                                  ·{" "}
                                  <Link href={`/klanten/${clientId}`} className="hover:text-nacht">
                                    afspraak aangemaakt
                                  </Link>
                                </>
                              )}
                            </p>
                          </div>
                          <span className="flex items-center gap-1">
                            <span className="tabular-nums font-bold text-nacht">{priceText(l)}</span>
                            {editable && <DeleteButton label={l.description || SERVICE_KIND[l.kind]} onDelete={deleteQuoteLineAction.bind(null, l.id)} />}
                          </span>
                        </div>
                        {editable && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-xs text-steen hover:text-nacht">Bewerken</summary>
                            <form action={updateQuoteLineAction.bind(null, l.id)} className="mt-2 space-y-2">
                              <QuoteLineFields value={l} domains={domains} />
                              <button className="btn btn-sm">Opslaan</button>
                            </form>
                          </details>
                        )}
                      </div>
                    </Swipe>
                  </li>
                ))}
              </ul>
              {q.lines.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 border-t border-lijn bg-parel px-5 py-3 text-sm md:grid-cols-4">
                  <div>
                    <dt className="label">Eenmalig</dt>
                    <dd className="font-bold tabular-nums text-nacht">{formatEuro(q.totals.oneOffCents)}</dd>
                  </div>
                  <div>
                    <dt className="label">Per maand (MRR)</dt>
                    <dd className="font-bold tabular-nums text-nacht">{formatEuro(q.totals.monthlyCents)}</dd>
                  </div>
                  <div>
                    <dt className="label">Uurwerk</dt>
                    <dd className="font-bold tabular-nums text-nacht">
                      {q.totals.hourlyLines ? (q.totals.hourlyBudgetCents ? `${formatEuro(q.totals.hourlyBudgetCents)} budget` : "op uurbasis") : "–"}
                    </dd>
                  </div>
                  <div>
                    <dt className="label">Waarde 1e jaar</dt>
                    <dd className="font-bold tabular-nums text-nacht">{formatEuro(q.totals.firstYearCents)}</dd>
                  </div>
                </dl>
              )}
            </Panel>
            {editable && (
              <details className="rounded-md border border-lijn bg-vlak p-5" open={q.lines.length === 0}>
                <summary className="cursor-pointer text-xs uppercase tracking-[0.18em] text-steen hover:text-nacht">Regel toevoegen</summary>
                <form action={addQuoteLineAction.bind(null, id)} className="mt-3 space-y-3">
                  <QuoteLineFields isNew domains={domains} />
                  <button className="btn-primary">Toevoegen</button>
                </form>
              </details>
            )}
            <p className="text-xs text-steen">Waarde 1e jaar = eenmalig + 12 x maandbedrag + budgetten van uurwerk.</p>

            <Panel label="Voorwaarden en gegevens">
              <dl className="divide-y divide-lijn text-sm">
                <div className="py-2.5 first:pt-0">
                  <dt className="text-nacht">Datum</dt>
                  <dd className="text-xs text-steen">{formatDate(q.quoteDate)}</dd>
                </div>
                <div className="py-2.5">
                  <dt className="text-nacht">Geldig tot</dt>
                  <dd className="text-xs text-steen">{q.validUntil ? `${formatDate(q.validUntil)}${q.validUntil < t && q.status === "sent" ? " (verlopen)" : ""}` : "–"}</dd>
                </div>
                {q.notes && (
                  <div className="py-2.5">
                    <dt className="text-nacht">Notitie</dt>
                    <dd className="whitespace-pre-line text-xs text-steen">{q.notes}</dd>
                  </div>
                )}
              </dl>
              <details className="mt-3 border-t border-lijn pt-3">
                <summary className="cursor-pointer text-xs text-steen hover:text-nacht">Offertegegevens bewerken</summary>
                <form action={updateQuoteAction.bind(null, id)} className="mt-3 space-y-3">
                  <div className="grid gap-3 md:grid-cols-4">
                    <label className="block md:col-span-2">
                      <span className="label">Titel</span>
                      <input name="title" defaultValue={q.title ?? ""} className="input w-full" />
                    </label>
                    <label className="block">
                      <span className="label">Datum</span>
                      <input type="date" name="quoteDate" defaultValue={q.quoteDate} className="input w-full" />
                    </label>
                    <label className="block">
                      <span className="label">Geldig tot</span>
                      <input type="date" name="validUntil" defaultValue={q.validUntil ?? ""} className="input w-full" />
                    </label>
                  </div>
                  <label className="block">
                    <span className="label">Link naar het document (OneDrive, Drive)</span>
                    <input name="url" type="url" defaultValue={q.url ?? ""} placeholder="https://" className="input w-full" />
                  </label>
                  <textarea name="notes" rows={3} defaultValue={q.notes ?? ""} placeholder="Notitie (uitgangspunten, wat niet inbegrepen is)" className="input w-full" />
                  <button className="btn">Opslaan</button>
                </form>
                {editable && (
                  <form action={deleteQuoteAction.bind(null, id, q.leadId)} className="mt-3">
                    <button className="btn-ghost text-xs">Offerte verwijderen</button>
                  </form>
                )}
              </details>
            </Panel>
          </>
        }
        side={
          <>
            <Panel label="Status">
              <ol className="divide-y divide-lijn">
                {steps.map((st) => (
                  <li key={st.key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span aria-hidden className={`h-4 w-4 shrink-0 rounded-sm border ${st.done ? "border-diep bg-diep" : "border-steen"}`} />
                    <span className={`flex-1 text-[15px] ${st.done ? "text-nacht" : "text-sub"}`}>{st.label}</span>
                    {st.date && st.done && <span className="text-xs text-steen">{formatDate(st.date)}</span>}
                  </li>
                ))}
              </ol>
              {editable && (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-lijn pt-4">
                  {(q.status === "rejected" || q.status === "expired") && (
                    <form action={setQuoteStatusAction.bind(null, id, "sent")}>
                      <button className="btn btn-sm">Opnieuw verstuurd</button>
                    </form>
                  )}
                  {q.status === "sent" && (
                    <form action={setQuoteStatusAction.bind(null, id, "rejected")}>
                      <button className="btn btn-sm">Afgewezen</button>
                    </form>
                  )}
                  {q.status !== "draft" && (
                    <form action={setQuoteStatusAction.bind(null, id, "draft")}>
                      <button className="btn btn-sm">Terug naar concept</button>
                    </form>
                  )}
                  <form action={duplicateQuoteAction.bind(null, id)}>
                    <button className="btn btn-sm">Kopie als nieuwe versie</button>
                  </form>
                </div>
              )}
            </Panel>
            {editable && (
              <>
                {q.lines.length > 0 && (
                  <details className="rounded-md border border-diep/70 bg-parel p-5">
                    <summary className="cursor-pointer font-bold text-nacht">Akkoord van de klant verwerken</summary>
                    <div className="mt-3 space-y-3 text-sm">
                      <p>Met één klik gebeurt het volgende:</p>
                      <ul className="list-disc space-y-1 pl-5 text-grafiet">
                        <li>
                          {clientId || existing ? (
                            <>
                              Klant <b>{company}</b>
                              {existing ? " (bestaat al)" : ""} wordt (of blijft) actief.
                            </>
                          ) : (
                            <>
                              Nieuwe klant <b>{company}</b> (actief, klant sinds vandaag{q.lead.contactName ? `, contactpersoon ${q.lead.contactName}` : ""}).
                            </>
                          )}
                        </li>
                        {newDomains.length > 0 && (
                          <li>
                            Nieuwe website{newDomains.length > 1 ? "s" : ""}: {[...new Set(newDomains)].join(", ")}.
                          </li>
                        )}
                        <li>
                          {q.lines.length} afspra{q.lines.length > 1 ? "ken" : "ak"} (actief): {q.lines.map((l) => l.description || SERVICE_KIND[l.kind]).join(", ")}.
                        </li>
                        {hasWebsite && <li>Websiteproject, en 2 termijnen van 50%: de eerste staat direct klaar om te factureren.</li>}
                        {q.lines.some((l) => l.pricing === "one_off" && l.kind !== "website") && <li>Overig eenmalig werk: 1 termijn bij oplevering.</li>}
                        <li>Lead op gewonnen{q.lead.status !== "won" ? "" : " (al gewonnen)"}; andere open offertes van deze lead worden afgewezen.</li>
                        {q.url && <li>Link naar het offertedocument bij de documenten van de klant.</li>}
                      </ul>
                      <form action={acceptQuoteAction.bind(null, id)} className="flex flex-wrap items-end gap-3">
                        <label className="block">
                          <span className="label">Startdatum afspraken</span>
                          <input type="date" name="startDate" defaultValue={t} className="input" />
                        </label>
                        <button className="btn-primary">Akkoord: maak klant, afspraken en termijn</button>
                      </form>
                      <p className="text-xs text-steen">Regels met een eigen startdatum houden die datum.</p>
                    </div>
                  </details>
                )}
              </>
            )}
            {q.status === "accepted" && clientId && (
              <section className="space-y-2 rounded-md border border-ok/60 bg-vlak p-5">
                <h2 className="text-xs uppercase tracking-[0.18em] text-ok">Verwerkt</h2>
                <p className="text-sm text-grafiet">
                  Akkoord op {formatDate(q.decidedAt)}. Afspraken, termijnen en eventuele projecten staan in het{" "}
                  <Link href={`/klanten/${clientId}`} className="font-bold text-nacht underline">
                    klantdossier van {company}
                  </Link>{" "}
                  en bij{" "}
                  <Link href="/afspraken" className="font-bold text-nacht underline">
                    Afspraken
                  </Link>
                  .
                </p>
                <form action={duplicateQuoteAction.bind(null, id)}>
                  <button className="btn-ghost">Kopie als nieuwe offerte</button>
                </form>
              </section>
            )}
          </>
        }
      />
    </div>
  );
}
