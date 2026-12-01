import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { MediaForm, StatusActions, Stars } from "@/components/media-parts";
import { daysBetween, formatNear } from "@/lib/dates";
import { getMedia, kindLabel, mediaPct, statusLabel } from "@/lib/media";

export const dynamic = "force-dynamic";

export default async function MediaItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const m = await getMedia(id);
  if (!m) notFound();
  const pct = mediaPct(m);
  const days = m.startedAt && m.finishedAt ? daysBetween(m.startedAt, m.finishedAt) + 1 : null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={<Link href={`/media?soort=${m.kind}`} className="hover:text-nacht">Media · {kindLabel(m.kind)}</Link>} title={m.title} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Panel title="Gegevens en notities">
          <div className="p-4">
            <MediaForm item={m} />
          </div>
        </Panel>
        <aside className="order-first space-y-5 lg:order-none">
          <section className="card relative overflow-hidden p-4">
            <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-diep" />
            <p className="text-[11px] uppercase tracking-[0.14em] text-steen">{statusLabel(m.status, m.kind)}</p>
            {m.creator && <p className="mt-1 text-sm text-grafiet">{m.creator}</p>}
            <div className="mt-3">
              <Stars id={m.id} rating={m.rating} size="text-2xl" />
            </div>
            {pct != null && (
              <>
                <div className="mt-3 h-1.5 rounded-[2px] bg-lijn"><div className="h-full rounded-[2px] bg-diep" style={{ width: `${pct}%` }} /></div>
                <p className="mt-1 text-xs tabular-nums text-steen">{pct}%{m.progress != null && m.progressTotal ? ` · ${m.progress} van ${m.progressTotal}` : ""}</p>
              </>
            )}
            <p className="mt-3 text-xs text-steen">
              {m.startedAt ? `Begonnen ${formatNear(m.startedAt)}` : ""}
              {m.finishedAt ? `${m.startedAt ? ", " : ""}klaar ${formatNear(m.finishedAt)}` : ""}
              {days && days > 1 ? ` (${days} dagen)` : ""}
            </p>
            {m.url && <a href={m.url} target="_blank" rel="noreferrer" className="mt-2 block text-sm font-bold text-diep hover:underline">Link openen →</a>}
            <div className="mt-4">
              <StatusActions id={m.id} status={m.status} kind={m.kind} />
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
