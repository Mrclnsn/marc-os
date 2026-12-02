import Link from "next/link";
import { PageHeader, SectionTitle } from "@/components/brand";
import { Tabs } from "@/components/ui";
import { GoalForm, GoalTemplates } from "@/components/goal-parts";
import { GoalCardV3, GoalLine } from "@/components/goal-view";
import { listGoals, listHabits, listLearning } from "@/lib/data";
import { formatShort, today } from "@/lib/dates";
import { milestonesThisMonth } from "@/lib/goals";
import { GOAL_TEMPLATES, STATUS_TONE } from "@/lib/goals-shared";
import { getModules } from "@/lib/settings";

export const dynamic = "force-dynamic";

const TABS = [
  { key: undefined, label: "Alles" },
  { key: "zakelijk", label: "Zakelijk" },
  { key: "gezondheid", label: "Gezondheid" },
  { key: "leren", label: "Groei" },
  { key: "prive", label: "Privé" },
] as const;

/**
 * Doelen volgens design v3 (1 december): een donkere kopband met de periode, de stand en "+ Nieuw doel";
 * tabs per gebied; doelkaarten in twee kolommen met status, groot getal, verloop en wat er nodig is;
 * mijlpalen van deze maand. Daaronder voorbeelden, nieuw doel en komende, afgelopen en gearchiveerde doelen.
 */
export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ gebied?: string }> }) {
  const { gebied } = await searchParams;
  const area = TABS.find((x) => x.key === gebied)?.key;
  const t = today();
  const [all, habits, learning, modules, milestones] = await Promise.all([listGoals({ includeArchived: true }), listHabits(), listLearning(), getModules(), milestonesThisMonth()]);
  const active = all.filter((g) => !g.archivedAt);
  const running = active.filter((g) => g.startDate <= t && g.endDate >= t);
  const upcoming = active.filter((g) => g.startDate > t);
  const ended = active.filter((g) => g.endDate < t);
  const archived = all.filter((g) => g.archivedAt);
  // Subdoelen staan onder hun bovenliggende doel als dat ook loopt
  const runningIds = new Set(running.map((g) => g.id));
  const top = running.filter((g) => !g.parentId || !runningIds.has(g.parentId));
  const shown = area ? top.filter((g) => g.area === area) : top;
  const tones = running.filter((g) => g.eval.status !== "inactive" && g.eval.status !== "no_data").map((g) => STATUS_TONE[g.eval.status]);
  const count = (x: string) => tones.filter((y) => y === x).length;
  const perArea = (k?: string) => (k ? top.filter((g) => g.area === k).length : top.length);
  const quarter = `Q${Math.floor((Number(t.slice(5, 7)) - 1) / 3) + 1} ${t.slice(0, 4)}`;
  const month = new Intl.DateTimeFormat("nl-NL", { month: "long" }).format(new Date(`${t}T12:00:00`));
  const shownMs = area ? milestones.filter((m) => all.find((g) => g.id === m.goalId)?.area === area) : milestones;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={`${quarter} · ${month}`}
        title="Doelen"
        sub={running.length === 0 ? "Nog geen lopende doelen." : `${running.length} lopend: ${count("good")} op schema, ${count("warn")} achter, ${count("bad")} met risico.`}
      >
        <Link href="/leren" className="btn">
          Leren
        </Link>
        <a href="#nieuw" className="btn-primary">
          Nieuw doel
        </a>
      </PageHeader>

      <Tabs
        variant="line"
        className="-mt-4"
        active={area ? `/doelen?gebied=${area}` : "/doelen"}
        items={TABS.map((x) => ({ href: x.key ? `/doelen?gebied=${x.key}` : "/doelen", label: `${x.label} · ${perArea(x.key)}` }))}
      />

      <section className="space-y-3">
        {shown.length ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {shown.map((g) => (
              <GoalCardV3 key={g.id} g={g} sub={running.filter((c) => c.parentId === g.id)} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-steen">{area ? "Geen lopende doelen in dit gebied." : "Nog geen lopende doelen. Begin met een voorbeeld hieronder of maak een eigen doel."}</p>
        )}
        <p className="text-xs text-steen">
          Het streepje op de balk is waar je rond deze tijd zou moeten staan. Op schema vanaf 95% daarvan, voor op schema vanaf 110%, achter vanaf 80%, daaronder risico.
          Bij een doel per week of maand telt het gemiddelde over de weken die voorbij zijn. De lijn naast het getal toont je ingevoerde standen.
        </p>
      </section>

      <section className="space-y-3">
        <SectionTitle aside={<span className="text-xs text-steen">{shownMs.filter((m) => m.done).length} van {shownMs.length} klaar</span>}>Mijlpalen deze maand</SectionTitle>
        {shownMs.length === 0 ? (
          <p className="text-sm text-steen">Geen mijlpalen met een datum in {month}. Voeg ze toe bij een doel.</p>
        ) : (
          <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1 md:mx-0 md:px-0">
            {shownMs.map((m) => {
              const late = !m.done && m.dueDate < t;
              return (
                <Link key={m.id} href={`/doelen/${m.goalId}`} className={`relative w-64 shrink-0 snap-start rounded-md border bg-vlak px-4 py-3 ${m.done ? "border-ok/70" : late ? "border-rood/80" : "border-steen/60"} hover:border-nacht`}>
                  <p className={`text-xs uppercase tracking-[0.18em] ${late ? "text-rood" : m.done ? "text-ok" : "text-steen"}`}>
                    {m.done ? "klaar" : late ? `te laat · ${formatShort(m.dueDate)}` : formatShort(m.dueDate)}
                  </p>
                  <p className={`mt-1 line-clamp-2 text-sm font-bold text-nacht ${m.done ? "line-through" : ""}`}>{m.title}</p>
                  <p className="mt-0.5 truncate text-xs text-steen">{m.goalTitle}</p>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle>Voorbeelden uit je propositie</SectionTitle>
        <GoalTemplates templates={GOAL_TEMPLATES} existing={active.map((g) => g.title.toLowerCase())} />
        <p className="text-xs text-steen">Eén klik maakt het doel voor dit jaar (of dit kwartaal); daarna kun je alles aanpassen. Doelen die op een uitgeschakelde module leunen, tellen mee zodra die module aan staat.</p>
      </section>

      <section id="nieuw" className="scroll-mt-20 space-y-3">
        <SectionTitle>Nieuw doel</SectionTitle>
        <div className="card p-4">
          <GoalForm
            today={t}
            modules={modules}
            habits={habits.map((h) => ({ id: h.id, label: `${h.title} (${h.frequencyLabel})` }))}
            learning={learning.filter((l) => l.status !== "afgerond").map((l) => ({ id: l.id, label: l.title }))}
            parents={active.map((g) => ({ id: g.id, label: `${g.title} · ${g.periodLabel}` }))}
          />
        </div>
      </section>

      {upcoming.length > 0 && (
        <section className="space-y-3">
          <SectionTitle>Komend</SectionTitle>
          <ul className="card divide-y divide-lijn">{upcoming.map((g) => <GoalLine key={g.id} g={g} />)}</ul>
        </section>
      )}
      {ended.length > 0 && (
        <section className="space-y-3">
          <SectionTitle>Afgelopen</SectionTitle>
          <ul className="card divide-y divide-lijn">{ended.map((g) => <GoalLine key={g.id} g={g} />)}</ul>
        </section>
      )}
      {archived.length > 0 && (
        <section className="space-y-3">
          <SectionTitle>Gearchiveerd</SectionTitle>
          <ul className="card divide-y divide-lijn">{archived.map((g) => <GoalLine key={g.id} g={g} />)}</ul>
        </section>
      )}
    </div>
  );
}
