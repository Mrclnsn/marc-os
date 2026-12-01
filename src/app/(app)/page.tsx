import Link from "next/link";
import { cookies } from "next/headers";
import { getISOWeek, parseISO } from "date-fns";
import { TaskList } from "@/components/task-row";
import { QuickAddTask } from "@/components/quick-add";
import { CaptureForm } from "@/components/attachment-parts";
import { AgentsPanel, HabitsPanel, KpiTiles, Panel, SignalPanel } from "@/components/cockpit";
import { CockpitStyleSwitch } from "@/components/cockpit-client";
import { DayRhythm, GoalRowCards, HermesStrip, InboxPanel, ProjectsPanel, StatRow } from "@/components/dashboard";
import { SearchCapture } from "@/components/search-capture";
import { getCockpit } from "@/lib/cockpit";
import { TIMEZONE, addDaysIso, formatLong } from "@/lib/dates";
import { COCKPIT_COOKIE, parseCockpitStyle } from "@/lib/modules";
import { getOptions } from "@/lib/options";
import type { AgentsData } from "@/components/cockpit";
import { hermesStatus } from "@/lib/hermes";
import * as agent from "@/lib/agent";
import { toView } from "@/app/hermes-actions";
import { routineStatuses } from "@/lib/routines";
import { whatsappStatus } from "@/lib/whatsapp";

/** Gegevens voor het paneel Hermes en agents: status, akkoordwachtrij, laatste activiteit en vaste routines. */
async function agentsData(today: string): Promise<AgentsData> {
  const [status, pending, pendingTotal, hermesLast, claudeLast, routines, wa] = await Promise.all([
    hermesStatus(),
    agent.listProposals({ status: "pending", limit: 4 }),
    agent.pendingCount(),
    agent.lastActivity("hermes"),
    agent.lastActivity("claude"),
    routineStatuses(today),
    whatsappStatus(),
  ]);
  const time = (iso: string) => new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }).format(new Date(iso));
  return {
    status: { configured: status.configured, online: status.online },
    whatsapp: wa.configured ? (wa.state === "connected" ? "verbonden" : wa.state ? "niet verbonden" : "onbekend") : null,
    pending: await Promise.all(pending.map(toView)),
    pendingTotal,
    hermesLast: hermesLast ? { at: hermesLast.at.toISOString(), summary: hermesLast.summary } : null,
    claudeLast: claudeLast ? { at: claudeLast.at.toISOString(), summary: claudeLast.summary } : null,
    routines: routines
      .filter((r) => r.setting.enabled && !(r.blocked === "module staat uit"))
      .map((r) => ({
        name: r.label,
        when: r.blocked ?? r.schedule,
        state: r.current ? (r.current.status as "ok" | "failed" | "running") : null,
        detail: r.current ? `${r.current.status === "ok" ? "klaar" : r.current.status === "failed" ? "mislukt" : "bezig"} ${time(r.current.at)}` : null,
      })),
  };
}

function greeting() {
  const hour = Number(new Intl.DateTimeFormat("nl-NL", { hour: "numeric", hour12: false, timeZone: TIMEZONE }).format(new Date()));
  if (hour < 6) return "Goedenacht";
  if (hour < 12) return "Goedemorgen";
  if (hour < 18) return "Goedemiddag";
  return "Goedenavond";
}

/**
 * Vandaag volgens design v3 (1 december).
 * Kop met begroeting en samenvatting, zoeken of vastleggen; de briefingstrook van Hermes; vier cijfers;
 * de doelenrij; drie kolommen: dagritme, klanten en projecten, inbox. Daaronder de taken van vandaag,
 * gewoontes, signalen en Hermes. Geen agenda en geen focusuren op Vandaag (die staan op Planning).
 * De stijl Iron Man (HUD) blijft per apparaat te kiezen.
 */
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ gebied?: string }> }) {
  const { gebied } = await searchParams;
  const area = gebied === "zakelijk" || gebied === "prive" ? gebied : undefined;
  const [c, options, store] = await Promise.all([getCockpit(area), getOptions(), cookies()]);
  const agents = await agentsData(c.date);
  const style = parseCockpitStyle(store.get(COCKPIT_COOKIE)?.value);
  const hud = style === "ironman";
  const t = c.date;
  const tomorrow = addDaysIso(t, 1);
  const open = c.focus.length + c.rest.length;
  const business = c.kpis.filter((k) => ["uren", "mrr", "factureren", "offertes", "aangiftes"].includes(k.key));

  const tabs = [
    { key: undefined, label: "Alles" },
    { key: "zakelijk", label: "Zakelijk" },
    { key: "prive", label: "Privé" },
  ];
  const events = c.timeline.calendar === "ok" ? ` en ${c.eventsToday === 0 ? "geen afspraken" : c.eventsToday === 1 ? "1 afspraak" : `${c.eventsToday} afspraken`}` : "";
  const summary = `Je hebt ${c.doneCount} van ${c.doneCount + open} ${c.doneCount + open === 1 ? "taak" : "taken"} af${events} vandaag.${c.rhythm.current ? ` Nu: ${c.rhythm.current}.` : c.rhythm.next ? ` Straks: ${c.rhythm.next}.` : ""}`;

  return (
    <div className={`-mx-5 -mb-28 -mt-8 min-h-dvh px-5 pb-36 pt-6 md:-mx-12 md:-mb-16 md:-mt-12 md:px-8 md:pb-24 md:pt-8 ${hud ? "hud" : ""}`}>
      <div className="space-y-5">
        {/* Kop: datum, begroeting en samenvatting; rechts filter, zoeken en stijl */}
        <header className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-4 ${hud ? "border-b border-[var(--hud)]/40" : "border-b-[3px] border-nacht"}`}>
          <div className="min-w-0">
            <p className="hud-mono eyebrow mb-1.5">
              <span className="capitalize">{formatLong(t)}</span> · week {getISOWeek(parseISO(t))}
              {hud && <span className="ml-2 text-[var(--hud)]">· systemen online</span>}
            </p>
            <h1 className="glow text-3xl font-bold leading-none tracking-tight text-nacht md:text-4xl">{greeting()}, Marc</h1>
            <p className="mt-2 text-[15px] text-grafiet">{summary}</p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-3 md:w-auto">
            <SearchCapture />
            <div className="flex items-center gap-4">
              {tabs.map((tab) => (
                <Link key={tab.label} href={tab.key ? `/?gebied=${tab.key}` : "/"} className={area === tab.key ? "tab-active" : "tab"}>
                  {tab.label}
                </Link>
              ))}
            </div>
            <CockpitStyleSwitch style={style} />
            <Link href="/instellingen" aria-label="Instellingen" className="hidden h-9 w-9 place-items-center rounded-full bg-nacht text-sm font-bold text-op-nacht md:grid">
              M
            </Link>
          </div>
        </header>

        <HermesStrip briefing={c.briefing} auto={c.autoBriefing} at={c.briefingAt} pending={agents.pendingTotal} />

        <StatRow c={c} />

        <GoalRowCards goals={c.goalCards} />

        <div className="grid gap-5 lg:grid-cols-3">
          <DayRhythm day={c.day} name={c.rhythm.name} />
          <ProjectsPanel projects={c.projects} />
          <InboxPanel inbox={c.inbox}>
            <CaptureForm />
          </InboxPanel>
        </div>

        <div className="grid gap-5 min-[1024px]:grid-cols-[minmax(0,1fr)_380px] min-[1700px]:grid-cols-[minmax(0,1fr)_420px]">
          {/* Taken van vandaag */}
          <div id="taken" className="min-w-0 scroll-mt-20 space-y-5">
            <Panel id="vandaag" title="Focus" aside={`${c.doneCount} afgerond vandaag`}>
              <div className="genummerd">
                <TaskList tasks={c.focus} today={t} tomorrow={tomorrow} empty="Niets meer open voor vandaag. Kies iets uit de komende dagen." />
              </div>
            </Panel>

            <Panel id="achterstallig" title="Verder vandaag" aside={c.overdue.length ? `${c.overdue.length} achterstallig` : `${c.rest.length}`}>
              <TaskList tasks={c.rest} today={t} tomorrow={tomorrow} empty="Verder niets gepland." />
              <div className="border-t border-lijn p-2">
                <QuickAddTask clients={options.clients} projects={options.projects} defaults={{ planDate: t, area }} placeholder="Taak voor vandaag..." />
              </div>
            </Panel>

            <Panel title="Komende 7 dagen" aside={<Link href="/taken" className="hover:text-nacht">Alle taken</Link>}>
              <TaskList tasks={c.upcoming} today={t} tomorrow={tomorrow} empty="Niets gepland voor de komende week." />
            </Panel>
          </div>

          {/* Rechts: gewoontes, signalen, cijfers van de zaak en Hermes */}
          <div className="min-w-0 space-y-5">
            <HabitsPanel habits={c.habits} date={t} />
            <SignalPanel signals={c.signals} />
            {business.length > 0 && (
              <div className="grid grid-cols-2 gap-3">
                {business.map((k) => (
                  <KpiTiles key={k.key} kpis={[k]} />
                ))}
              </div>
            )}
            <AgentsPanel data={agents} />
          </div>
        </div>
      </div>
    </div>
  );
}
