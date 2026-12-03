import { PageHeader, SectionTitle } from "@/components/brand";
import { PlanningTabs } from "@/components/planning-nav";
import { DeleteButton } from "@/components/delete-button";
import { Swipe } from "@/components/swipe";
import { deleteHabitAction } from "@/app/leven-actions";
import { HabitAdmin, HabitCheckList, HabitForm, HabitHistory, NewHabit } from "@/components/habit-parts";
import { listHabits, listRhythms } from "@/lib/data";
import { today } from "@/lib/dates";
import { healthRuleLabel } from "@/lib/health-shared";

export const dynamic = "force-dynamic";

/** Gewoontes: afvinken, reeks en percentage per week en maand, laatste 28 dagen, beheren. */
export default async function HabitsPage() {
  const t = today();
  const [all, rhythms] = await Promise.all([listHabits({ includeArchived: true }), listRhythms()]);
  const active = all.filter((h) => !h.archivedAt);
  const archived = all.filter((h) => h.archivedAt);
  const blocks = rhythms.flatMap((r) => r.blocks.map((b) => ({ id: b.id, label: `${r.name} · ${b.startTime} ${b.title}` })));
  const todays = active.filter((h) => h.dueToday || h.doneToday);
  const doneToday = todays.filter((h) => h.doneToday).length;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Planning" title="Gewoontes" />
      <PlanningTabs active="gewoontes" />

      <NewHabit blocks={blocks} startOpen={active.length === 0} />

      <section className="space-y-3">
        <SectionTitle aside={<span className="text-xs text-steen">{doneToday} van {todays.length}</span>}>Vandaag</SectionTitle>
        {todays.length ? (
          <div className="card">
            <HabitCheckList
              date={t}
              grouped
              habits={todays.map((h) => ({ id: h.id, title: h.title, done: h.doneToday, due: h.dueToday, streak: h.streak, streakUnit: h.streakUnit, weekPct: h.week.pct, frequency: h.whenLabel, block: h.blockTitle, time: h.time, moment: h.momentKey }))}
            />
          </div>
        ) : (
          <p className="text-sm text-steen">{active.length ? "Vandaag staat er geen gewoonte op het programma." : "Nog geen gewoontes. Voeg er hierboven een toe, bijvoorbeeld sporten (3x per week) of de dagafsluiting (werkdagen om 17:15)."}</p>
        )}
      </section>

      {active.length > 0 && (
        <section className="space-y-3">
          <SectionTitle>Overzicht</SectionTitle>
          <ul className="card divide-y divide-lijn">
            {active.map((h) => (
              <li key={h.id}>
                <Swipe label={h.title} onDelete={deleteHabitAction.bind(null, h.id)}>
                  <div className="group space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                      <div className="flex min-w-0 items-start gap-1">
                        <div className="min-w-0">
                          <p className="font-bold text-nacht">{h.title}</p>
                          <p className="text-xs text-steen">
                            {h.whenLabel} · {h.area === "prive" ? "privé" : "zakelijk"}
                            {h.blockTitle ? ` · bij ${h.blockTitle} (${h.blockStart})` : ""}
                            {h.healthRule ? ` · automatisch ${healthRuleLabel(h.healthRule)}` : ""}
                          </p>
                        </div>
                        <DeleteButton label={h.title} confirm={`"${h.title}" en alle vinkjes verwijderen?`} onDelete={deleteHabitAction.bind(null, h.id)} />
                      </div>
                      <dl className="grid grid-cols-3 gap-x-6 text-center">
                        <div>
                          <dt className="text-[10px] uppercase tracking-[0.12em] text-steen">Reeks</dt>
                          <dd className="hud-mono text-lg font-bold tabular-nums text-nacht">{h.streak} <span className="text-xs font-normal text-steen">{h.streakUnit}</span></dd>
                        </div>
                        <div>
                          <dt className="text-[10px] uppercase tracking-[0.12em] text-steen">Week</dt>
                          <dd className="hud-mono text-lg font-bold tabular-nums text-nacht">{h.week.pct ?? "–"}{h.week.pct !== null && "%"}</dd>
                          <dd className="text-[10px] text-steen">{h.week.done} van {h.week.target}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] uppercase tracking-[0.12em] text-steen">Maand</dt>
                          <dd className="hud-mono text-lg font-bold tabular-nums text-nacht">{h.month.pct ?? "–"}{h.month.pct !== null && "%"}</dd>
                          <dd className="text-[10px] text-steen">{h.month.done} van {h.month.target}</dd>
                        </div>
                      </dl>
                    </div>
                    <HabitHistory id={h.id} title={h.title} history={h.history} today={t} />
                    <details>
                      <summary className="cursor-pointer text-xs text-steen hover:text-nacht">Bewerken</summary>
                      <div className="mt-3 space-y-3">
                        <HabitForm id={h.id} blocks={blocks} habit={{ title: h.title, area: h.area, frequency: h.frequency, timesPerWeek: h.timesPerWeek, weekdays: h.weekdays, blockId: h.blockId, notes: h.notes, healthRule: h.healthRule, time: h.time, moment: h.moment, remind: h.remind }} />
                        <HabitAdmin id={h.id} archived={false} />
                      </div>
                    </details>
                  </div>
                </Swipe>
              </li>
            ))}
          </ul>
          <p className="text-xs text-steen">
            Kalender: de laatste 28 dagen per week (ma t/m zo). Gevuld = gedaan, open = had gemoeten, gestippeld = vandaag, doorgestreept = hoefde niet,
            grijs = geen vaste dag. Klik een dag om te zien welke dag het is en kies gedaan, niet gedaan of hoefde niet (ziek, vakantie, rustdag).
            Percentage: gedaan tegenover wat er tot nu toe had gemoeten. Vandaag en de startdag tellen pas mee als ze zijn afgevinkt; dagen die niet hoefden tellen niet mee.
          </p>
        </section>
      )}


      {archived.length > 0 && (
        <section className="space-y-3">
          <SectionTitle>Gestopt</SectionTitle>
          <ul className="card divide-y divide-lijn">
            {archived.map((h) => (
              <li key={h.id}>
                <Swipe label={h.title} onDelete={deleteHabitAction.bind(null, h.id)}>
                  <div className="group flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <span className="text-steen">{h.title} · {h.whenLabel}</span>
                    <span className="flex items-center gap-1">
                      <HabitAdmin id={h.id} archived />
                        <DeleteButton label={h.title} confirm={`"${h.title}" en alle vinkjes verwijderen?`} onDelete={deleteHabitAction.bind(null, h.id)} />
                    </span>
                  </div>
                </Swipe>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
