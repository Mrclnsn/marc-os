import Link from "next/link";
import { getISOWeek, parseISO } from "date-fns";
import { TaskList } from "@/components/task-row";
import { QuickAddTask } from "@/components/quick-add";
import { Panel, SignalPanel } from "@/components/cockpit";
import { DayRhythm, GoalsPanel, HermesStrip, MainGoalPanel, ProjectsPanel, StatRow } from "@/components/dashboard";
import { PageHeader } from "@/components/brand";
import { Tabs } from "@/components/ui";
import { getCockpit } from "@/lib/cockpit";
import { TIMEZONE, addDaysIso, formatLong } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { getOptions } from "@/lib/options";
import * as agent from "@/lib/agent";

function greeting() {
  const hour = Number(new Intl.DateTimeFormat("nl-NL", { hour: "numeric", hour12: false, timeZone: TIMEZONE }).format(new Date()));
  if (hour < 6) return "Goedenacht";
  if (hour < 12) return "Goedemorgen";
  if (hour < 18) return "Goedemiddag";
  return "Goedenavond";
}

/**
 * Vandaag volgens het design van 2 december (donker).
 * Kop met datum, begroeting en samenvatting, rechts Alles / Zakelijk / Privé en de lijn; daaronder de briefing
 * van de chief of staff en vier cijfers. Links focus vandaag, komende 7 dagen en klanten en projecten;
 * rechts hoofddoel, doelen, dagritme en signalen.
 */
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ gebied?: string }> }) {
  const { gebied } = await searchParams;
  const area = gebied === "zakelijk" || gebied === "prive" ? gebied : undefined;
  const [c, options, pending] = await Promise.all([getCockpit(area), getOptions(), agent.pendingCount()]);
  const t = c.date;
  const tomorrow = addDaysIso(t, 1);
  const open = c.focus.length + c.rest.length;
  const tl = c.timeline;

  const free = tl.work && !tl.dayOver && tl.freeMin != null ? `, nog ${formatDuration(tl.freeMin)} vrije werktijd tot ${tl.work.end}` : "";
  const events = tl.calendar === "ok" && c.eventsToday > 0 ? ` ${c.eventsToday === 1 ? "1 afspraak" : `${c.eventsToday} afspraken`} vandaag.` : "";
  const summary = `${c.rhythm.name ? `${c.rhythm.name.charAt(0).toUpperCase()}${c.rhythm.name.slice(1)}. ` : ""}${c.doneCount} van ${c.doneCount + open} ${c.doneCount + open === 1 ? "taak" : "taken"} af${free}.${events}`;
  const focus = [...c.focus, ...c.rest];

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={`${formatLong(t)} · week ${getISOWeek(parseISO(t))}`} title={`${greeting()}, Marc`} sub={summary}>
        <Tabs
          active={area ? `/?gebied=${area}` : "/"}
          items={[
            { href: "/", label: "Alles" },
            { href: "/?gebied=zakelijk", label: "Zakelijk" },
            { href: "/?gebied=prive", label: "Privé" },
          ]}
        />
      </PageHeader>

      <div className="-mt-2 space-y-6">
        <HermesStrip briefing={c.briefing} auto={c.autoBriefing} at={c.briefingAt} pending={pending} />

        <StatRow c={c} />

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div id="taken" className="min-w-0 scroll-mt-20 space-y-6">
            <Panel id="vandaag" title="Focus vandaag" aside={`${open} ${open === 1 ? "taak" : "taken"}${c.overdue.length ? ` · ${c.overdue.length} achterstallig` : ""}`}>
              <TaskList tasks={focus} today={t} tomorrow={tomorrow} empty="Niets meer open voor vandaag. Kies iets uit de komende dagen." />
              <div className="border-t border-lijn p-3">
                <QuickAddTask clients={options.clients} projects={options.projects} defaults={{ planDate: t, area }} placeholder="Taak voor vandaag..." />
              </div>
            </Panel>

            <Panel title="Komende 7 dagen" aside={<Link href="/taken" className="hover:text-nacht">alle taken</Link>}>
              <TaskList tasks={c.upcoming} today={t} tomorrow={tomorrow} empty="Niets gepland voor de komende week." />
            </Panel>

            <ProjectsPanel projects={c.projects} />
          </div>

          <div className="min-w-0 space-y-6">
            <MainGoalPanel goals={c.goalCards} />
            <GoalsPanel goals={c.goalCards} />
            <DayRhythm day={c.day} name={c.rhythm.name} />
            <SignalPanel signals={c.signals} />
          </div>
        </div>
      </div>
    </div>
  );
}
