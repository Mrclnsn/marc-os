import Link from "next/link";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { deleteMediaAction } from "@/app/media-actions";
import { PageHeader } from "@/components/brand";
import { KpiTiles, Panel, type Tile } from "@/components/cockpit";
import { AddMediaForm, ProgressInput, StatusActions, Stars } from "@/components/media-parts";
import { formatNear } from "@/lib/dates";
import { kindLabel, listMedia, MEDIA_KINDS, mediaPct, mediaStats, statusLabel } from "@/lib/media";
import type { MediaItem } from "@/db/schema";

export const dynamic = "force-dynamic";
export const metadata = { title: "Media" };

const meta = (m: MediaItem) => [kindLabel(m.kind), m.creator, m.recommendedBy ? `tip van ${m.recommendedBy}` : null].filter(Boolean).join(" · ");

/**
 * Media en lezen (1 december): waar je mee bezig bent (met voortgang), wat je nog wilt lezen of zien,
 * en wat je af hebt met je beoordeling. Filter op soort met ?soort=.
 */
export default async function MediaPage({ searchParams }: { searchParams: Promise<{ soort?: string }> }) {
  const { soort } = await searchParams;
  const kind = soort && soort in MEDIA_KINDS ? soort : undefined;
  const [items, stats] = await Promise.all([listMedia({ kind }), mediaStats()]);
  const busy = items.filter((m) => m.status === "busy");
  const want = items.filter((m) => m.status === "want");
  const done = items.filter((m) => m.status === "done");
  const dropped = items.filter((m) => m.status === "dropped");
  const year = stats.year;
  const doneYear = done.filter((m) => m.finishedAt?.startsWith(year));
  const doneEarlier = done.filter((m) => !m.finishedAt?.startsWith(year));

  const tiles: Tile[] = [
    { key: "boeken", label: `Boeken ${year}`, value: String(stats.booksThisYear), sub: stats.pagesThisYear ? `${stats.pagesThisYear.toLocaleString("nl-NL")} bladzijden` : "uitgelezen" },
    { key: "gezien", label: `Gezien ${year}`, value: String(stats.watchedThisYear), sub: "films en series" },
    { key: "bezig", label: "Bezig", value: String(stats.busy), sub: `${stats.want} op de lijst` },
    { key: "score", label: "Gemiddeld", value: stats.avgRating != null ? `${String(stats.avgRating).replace(".", ",")} ★` : "–", sub: "je beoordeling" },
  ];
  const link = (k?: string) => (k ? `/media?soort=${k}` : "/media");

  const row = (m: MediaItem, extra?: React.ReactNode) => (
    <li key={m.id}>
      <Swipe label={m.title} onDelete={deleteMediaAction.bind(null, m.id)}>
        <div className="group flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2.5">
          <Link href={`/media/${m.id}`} className="min-w-0 flex-1 basis-56">
            <span className="block truncate text-sm font-bold text-nacht hover:underline">{m.title}</span>
            <span className="block truncate text-xs text-steen">{meta(m)}</span>
          </Link>
          {extra}
          <DeleteButton label={m.title} confirm={`${m.title} weghalen?`} onDelete={deleteMediaAction.bind(null, m.id)} />
        </div>
      </Swipe>
    </li>
  );

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Leven" title="Media en lezen">
        <div className="flex flex-wrap items-center gap-4">
          <Link href={link()} className={!kind ? "tab-active" : "tab"}>Alles</Link>
          {Object.entries(MEDIA_KINDS)
            .filter(([k]) => k !== "other")
            .map(([k, v]) => (
              <Link key={k} href={link(k)} className={kind === k ? "tab-active" : "tab"}>{v.plural}</Link>
            ))}
        </div>
      </PageHeader>

      <KpiTiles kpis={tiles} />

      {busy.length > 0 && (
        <section>
          <p className="label">Nu bezig</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {busy.map((m) => {
              const pct = mediaPct(m);
              const unit = MEDIA_KINDS[m.kind as keyof typeof MEDIA_KINDS]?.unit;
              return (
                <div key={m.id} className="card relative overflow-hidden p-4">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-diep">{statusLabel(m.status, m.kind)}{m.startedAt ? ` · sinds ${formatNear(m.startedAt)}` : ""}</p>
                  <Link href={`/media/${m.id}`} className="mt-1 block text-lg font-bold leading-snug text-nacht hover:underline">{m.title}</Link>
                  <p className="truncate text-xs text-steen">{meta(m)}</p>
                  {pct != null && (
                    <div className="mt-3 h-1.5 rounded-[2px] bg-lijn" aria-label={`${pct}%`}>
                      <div className="h-full rounded-[2px] bg-diep" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    {unit ? <ProgressInput id={m.id} progress={m.progress} total={m.progressTotal} unit={unit} /> : <span />}
                    <StatusActions id={m.id} status={m.status} kind={m.kind} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Wil ik nog" aside={String(want.length)}>
          {want.length === 0 ? (
            <p className="px-4 py-4 text-sm text-steen">De lijst is leeg. Zet hieronder iets op de lijst.</p>
          ) : (
            <ul className="divide-y divide-lijn">{want.map((m) => row(m, <StatusActions id={m.id} status={m.status} kind={m.kind} />))}</ul>
          )}
        </Panel>
        <Panel title={`Klaar in ${year}`} aside={String(doneYear.length)}>
          {doneYear.length === 0 ? (
            <p className="px-4 py-4 text-sm text-steen">Nog niets afgerond dit jaar.</p>
          ) : (
            <ul className="divide-y divide-lijn">
              {doneYear.map((m) =>
                row(
                  m,
                  <span className="flex items-center gap-3">
                    <Stars id={m.id} rating={m.rating} />
                    <span className="w-14 text-right text-xs tabular-nums text-steen">{formatNear(m.finishedAt)}</span>
                  </span>,
                ),
              )}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Toevoegen">
        <div className="p-4">
          <AddMediaForm defaultKind={kind ?? "book"} />
        </div>
      </Panel>

      {(doneEarlier.length > 0 || dropped.length > 0) && (
        <details className="card px-4 py-3">
          <summary className="cursor-pointer text-sm text-steen">Eerder afgerond ({doneEarlier.length}) en weggelegd ({dropped.length})</summary>
          <ul className="mt-2 divide-y divide-lijn">
            {[...doneEarlier, ...dropped].map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link href={`/media/${m.id}`} className="min-w-0 truncate text-grafiet hover:underline">{m.title}</Link>
                <span className="flex shrink-0 items-center gap-2 text-xs text-steen">
                  {m.status === "done" ? <Stars id={m.id} rating={m.rating} size="text-sm" /> : statusLabel(m.status, m.kind)}
                  {m.finishedAt && <span className="tabular-nums">{formatNear(m.finishedAt)}</span>}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
