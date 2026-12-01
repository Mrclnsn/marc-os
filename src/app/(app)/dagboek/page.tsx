import Link from "next/link";
import { PageHeader, SectionTitle } from "@/components/brand";
import { JournalForm } from "@/components/journal-parts";
import { addDaysIso, formatLong, formatShort, today } from "@/lib/dates";
import { getEntry, journalStats, listEntries } from "@/lib/journal";
import { MOODS, moodLabel } from "@/lib/journal-shared";

export const metadata = { title: "Dagboek" };

/** Kleur per stemming: tinten van Nacht (huisstijl), lege dag Parel. */
const SHADE = ["", "color-mix(in srgb, var(--nacht) 18%, transparent)", "color-mix(in srgb, var(--nacht) 36%, transparent)", "color-mix(in srgb, var(--nacht) 55%, transparent)", "color-mix(in srgb, var(--nacht) 78%, transparent)", "var(--diep)"];

/**
 * Dagboek en stemming (1 december): vandaag (of een gekozen dag) invullen, twaalf weken stemming in een raster,
 * verbanden met slaap, sport en stappen, en de laatste notities.
 */
export default async function JournalPage({ searchParams }: { searchParams: Promise<{ dag?: string }> }) {
  const { dag } = await searchParams;
  const t = today();
  const date = dag && /^\d{4}-\d{2}-\d{2}$/.test(dag) && dag <= t ? dag : t;
  const from = addDaysIso(t, -83);
  const [entry, entries, stats] = await Promise.all([getEntry(date), listEntries(from, t), journalStats(90)]);
  const byDate = new Map(entries.map((e) => [e.date, e]));
  // Raster: 12 weken, kolom per week (maandag boven)
  const start = (() => {
    const d = new Date(`${from}T00:00:00Z`);
    const dow = (d.getUTCDay() + 6) % 7;
    return addDaysIso(from, -dow);
  })();
  const weeks: string[][] = [];
  for (let d = start; d <= t; d = addDaysIso(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDaysIso(d, i)));

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Leven" title="Dagboek">
        {date !== t && <Link href="/dagboek" className="btn-ghost text-sm">Naar vandaag</Link>}
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="card relative overflow-hidden p-4 md:p-5">
          <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-diep" />
          <p className="mb-3 text-[11px] uppercase tracking-[0.14em] text-steen"><span className="capitalize">{formatLong(date)}</span>{date === t ? " · vandaag" : ""}</p>
          <JournalForm key={date} date={date} entry={entry ? { mood: entry.mood, energy: entry.energy, body: entry.body, gratitude: entry.gratitude, tags: entry.tags } : null} label={date === t ? "vandaag" : formatShort(date)} />
        </section>

        <aside className="space-y-5">
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: "Reeks", value: `${stats.streak}`, sub: stats.streak === 1 ? "dag" : "dagen" },
              { label: "Stemming", value: stats.avgMood != null ? String(stats.avgMood).replace(".", ",") : "–", sub: stats.avgMood != null ? moodLabel(Math.round(stats.avgMood))!.toLowerCase() : "90 dagen" },
              { label: "Geschreven", value: `${stats.days}`, sub: "van 90 dagen" },
            ].map((s) => (
              <div key={s.label} className="card relative overflow-hidden px-3 pb-2.5 pt-3">
                <span aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-nacht" />
                <p className="text-[10px] uppercase tracking-[0.14em] text-steen">{s.label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums leading-none text-nacht">{s.value}</p>
                <p className="mt-1 truncate text-[11px] text-steen">{s.sub}</p>
              </div>
            ))}
          </div>

          <section className="card p-4">
            <p className="label">Stemming, laatste 12 weken</p>
            <div className="flex gap-[3px] overflow-x-auto">
              {weeks.map((w, i) => (
                <div key={i} className="flex flex-col gap-[3px]">
                  {w.map((d) => {
                    const e = byDate.get(d);
                    const future = d > t;
                    return future ? (
                      <span key={d} className="h-4 w-4" />
                    ) : (
                      <Link
                        key={d}
                        href={`/dagboek?dag=${d}`}
                        title={`${formatShort(d)}${e?.mood ? `: ${moodLabel(e.mood)}` : e ? ": geschreven" : ""}`}
                        className={`h-4 w-4 rounded-[2px] ${d === date ? "ring-2 ring-diep ring-offset-1 ring-offset-[var(--vlak)]" : ""}`}
                        style={{ background: e?.mood ? SHADE[e.mood] : e ? "var(--lijn)" : "var(--parel)" }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-steen">
              {MOODS.map((m) => (
                <span key={m.value} className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: SHADE[m.value] }} />
                  {m.label}
                </span>
              ))}
            </p>
          </section>

          <section className="card p-4">
            <p className="label">Verbanden</p>
            {stats.links.length === 0 ? (
              <p className="text-sm text-steen">Na een paar weken met stemming en Apple Health zie je hier of sport, slaap en stappen je stemming raken.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {stats.links.map((l) => (
                  <li key={l.label}>
                    <p className="text-grafiet">{l.label}</p>
                    <p className="text-xs text-steen">
                      stemming <b className={l.withValue > l.without ? "text-ok" : l.withValue < l.without ? "text-rood" : "text-nacht"}>{String(l.withValue).replace(".", ",")}</b> tegenover {String(l.without).replace(".", ",")} ({l.n} dagen)
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[11px] text-steen">Alleen wat de cijfers laten zien; geen oorzaak of advies.</p>
          </section>

          {stats.topTags.length > 0 && (
            <section className="card p-4">
              <p className="label">Labels</p>
              <div className="flex flex-wrap gap-1.5">
                {stats.topTags.map((x) => (
                  <span key={x.tag} className="chip">#{x.tag} · {x.n}{x.avgMood != null ? ` · ${String(x.avgMood).replace(".", ",")}` : ""}</span>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      <section className="space-y-3">
        <SectionTitle>Laatste dagen</SectionTitle>
        {entries.length === 0 ? (
          <p className="text-sm text-steen">Nog niets geschreven. Begin vandaag; twee zinnen is genoeg.</p>
        ) : (
          <ul className="card divide-y divide-lijn">
            {entries.slice(0, 14).map((e) => (
              <li key={e.id}>
                <Link href={`/dagboek?dag=${e.date}`} className="flex gap-3 px-4 py-3 hover:bg-parel">
                  <span className="w-7 shrink-0 text-xl leading-none" aria-hidden>{e.mood ? MOODS[e.mood - 1]!.face : "·"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex justify-between gap-2 text-sm">
                      <span className="font-bold capitalize text-nacht">{formatLong(e.date)}</span>
                      <span className="shrink-0 text-xs text-steen">{[moodLabel(e.mood), e.tags.map((x) => `#${x}`).join(" ")].filter(Boolean).join(" · ")}</span>
                    </span>
                    {e.body && <span className="line-clamp-2 text-sm text-steen">{e.body}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
