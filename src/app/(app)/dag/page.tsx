import Link from "next/link";
import { getISOWeek, parseISO } from "date-fns";
import { ProposalCard } from "@/components/hermes-parts";
import { PhoneShell } from "@/components/phone-shell";
import { ApprovePlanButton } from "@/components/phone-parts";
import { TaskList } from "@/components/task-row";
import { Panel } from "@/components/cockpit";
import { MoodPicker } from "@/components/mood-picker";
import { Bar } from "@/components/ui";
import { toView } from "@/app/hermes-actions";
import * as agent from "@/lib/agent";
import { getCockpit } from "@/lib/cockpit";
import { listTasks } from "@/lib/data";
import { addDaysIso, formatLong } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { planMoves } from "@/lib/dayplan";
import { getFocus, isActive } from "@/lib/focus";
import { healthSnapshot } from "@/lib/health";
import { fmtSleep } from "@/lib/health-shared";
import { getEntry } from "@/lib/journal";
import { toMin } from "@/lib/rhythm-shared";
import { nowMinutes } from "@/lib/rhythm";

export const metadata = { title: "Mijn dag" };

/**
 * Mijn dag (design 2 december). Links de briefing van je chief of staff, het blok van nu met de taak
 * waaraan je werkt en de rest van de dag per blok. Rechts wat om jou vraagt, vandaag in het kort en je stemming.
 */
export default async function DayPage() {
  const [c, pending, moves, focus, tasks] = await Promise.all([
    getCockpit(),
    agent.listProposals({ status: "pending", limit: 20 }),
    planMoves(),
    getFocus(),
    listTasks({ view: "today" }),
  ]);
  const [journal, health] = await Promise.all([getEntry(c.date), healthSnapshot(c.date).catch(() => null)]);
  const others = await Promise.all(pending.filter((p) => p.tool !== "plan_task").map(toView));
  const now = nowMinutes();
  const hour = Math.floor(now / 60);
  const hello = hour < 6 ? "Goedenacht" : hour < 12 ? "Goedemorgen" : hour < 18 ? "Goedemiddag" : "Goedenavond";
  const tomorrow = addDaysIso(c.date, 1);
  const open = c.focus.length + c.rest.length;
  const total = open + c.doneCount;
  const current = c.day.find((b) => b.current) ?? null;
  const next = c.day.find((b) => !b.past && !b.current) ?? null;
  const rest = c.day.filter((b) => !b.past && !b.current);
  const alerts = c.signals.filter((s) => s.level === "alert" && s.group !== "Taken");
  const asks = others.length + c.overdue.length + alerts.length;
  const focusOn = isActive(focus);
  const tl = c.timeline;

  const inBlock = (id: string) => tasks.filter((x) => x.planDate === c.date && x.planBlockId === id && x.status !== "done");
  const nowTask = (current && inBlock(current.id)[0]) ?? c.focus[0] ?? null;
  const loose = tasks.filter((x) => x.planDate === c.date && !x.planBlockId && x.status !== "done" && x.id !== nowTask?.id);

  const paras = (c.briefing?.body ?? c.autoBriefing)
    .split(/\n+/)
    .map((l) => l.replace(/^[#*\-\s]+/, "").trim())
    .filter(Boolean);
  const sentences = paras.length > 1 ? paras : (paras[0] ?? "").split(/(?<=\.)\s+/);
  const lead = sentences[0] ?? "";
  const points = sentences.slice(1, 5);

  const free = tl.work && !tl.dayOver && tl.freeMin != null ? `Nog ${formatDuration(tl.freeMin)} vrije werktijd tot ${tl.work.end}.` : tl.dayOver ? "De werkdag zit erop." : "";
  const sub = `${c.rhythm.name ? `${c.rhythm.name.charAt(0).toUpperCase()}${c.rhythm.name.slice(1)}. ` : ""}${free}`;

  const blockPct = current ? Math.round(((now - toMin(current.start)) / Math.max(1, toMin(current.end) - toMin(current.start))) * 100) : 0;
  const left = current ? toMin(current.end) - now : 0;
  const sleep = health?.today.sleep?.totalMin;

  return (
    <PhoneShell active="dag" wide eyebrow={`${formatLong(c.date)} · week ${getISOWeek(parseISO(c.date))}`} title={`${hello}, Marc`} sub={sub}>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {/* De briefing */}
          <section className="rounded-md border border-diep/40 px-5 py-5 md:px-7 md:py-6" style={{ background: "linear-gradient(160deg, #251e45 0%, #2b2170 100%)" }}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs uppercase tracking-[0.18em] text-diep">
                Chief of staff · {c.briefing ? `${(c.briefing.heading ?? "briefing").toLowerCase()}${c.briefingAt ? ` ${c.briefingAt}` : ""}` : "je dag in het kort"}
              </p>
            </div>
            <p className="mt-3 text-[19px] leading-snug text-nacht md:text-[22px]">{lead}</p>
            {points.length > 0 && (
              <ul className="mt-4 space-y-1.5">
                {points.map((p, i) => (
                  <li key={i} className="flex gap-3 text-[15px] text-grafiet">
                    <span aria-hidden className="text-diep">→</span>
                    <span className="min-w-0">{p}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {moves.length > 0 && <ApprovePlanButton count={moves.length} inline />}
              <Link href="/dag/plan" className={moves.length ? "btn" : "btn-primary"}>
                Bekijk dagplan
              </Link>
              <Link href="/hermes" className="btn">
                Vraag iets
              </Link>
            </div>
          </section>

          {/* Nu */}
          {current || next ? (
            <section className={`rounded-md border px-5 py-5 ${current ? "border-diep/70 bg-vlak" : "border-lijn bg-vlak"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-diep">
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-diep" />
                  {current ? `Nu · ${current.title}` : `Straks · ${next!.title}`}
                </p>
                <span className="text-sm tabular-nums text-grafiet">
                  {current ? `${current.start} – ${current.end} · nog ${formatDuration(left)}` : `${next!.start} – ${next!.end}`}
                </span>
              </div>
              {current && <Bar value={blockPct} max={100} className="mt-3" />}
              <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  {nowTask ? (
                    <>
                      <Link href={`/taken/${nowTask.id}`} className="block text-2xl font-bold leading-tight text-nacht hover:underline">
                        {nowTask.title}
                      </Link>
                      <p className="mt-1 text-sm text-steen">
                        {[nowTask.clientName, nowTask.projectName && `project ${nowTask.projectName}`, nowTask.estimateMin && `${nowTask.estimateMin} min ingeschat`].filter(Boolean).join(" · ") || "geen klant of project"}
                      </p>
                    </>
                  ) : (
                    <p className="text-lg text-grafiet">Nog geen taak in dit blok.</p>
                  )}
                </div>
                <Link href="/focus" className="btn-primary px-5 py-2.5">
                  {focusOn ? "Naar je focus" : "Focus starten"}
                </Link>
              </div>
            </section>
          ) : null}

          {/* Rest van de dag */}
          <Panel title="Rest van de dag" aside={c.rhythm.name ?? undefined}>
            {rest.length === 0 && loose.length === 0 ? (
              <p className="px-5 py-4 text-sm text-steen">{c.day.length ? "Je dagritme zit erop." : "Geen dagritme vandaag."}</p>
            ) : (
              <ol>
                {rest.map((b) => {
                  const list = inBlock(b.id);
                  const mins = toMin(b.end) - toMin(b.start);
                  return (
                    <li key={b.id} className="border-b border-lijn last:border-b-0">
                      <div className="flex items-baseline gap-4 px-5 pt-3.5 pb-2">
                        <span className="w-11 shrink-0 text-[13px] tabular-nums text-steen">{b.start}</span>
                        <span className={`min-w-0 flex-1 truncate text-[15px] font-bold ${b.kind === "pauze" ? "font-normal text-steen" : "text-nacht"}`}>{b.title}</span>
                        <span className="shrink-0 text-xs tabular-nums text-steen">{formatDuration(mins)}</span>
                      </div>
                      {list.length > 0 && (
                        <div className="pb-1 pl-11">
                          <TaskList tasks={list} today={c.date} tomorrow={tomorrow} showClient />
                        </div>
                      )}
                      {list.length === 0 && <div className="pb-1.5" />}
                    </li>
                  );
                })}
                {loose.length > 0 && (
                  <li>
                    <p className="px-5 pt-3.5 pb-1 text-xs uppercase tracking-[0.18em] text-steen">Zonder blok</p>
                    <div className="pl-11">
                      <TaskList tasks={loose} today={c.date} tomorrow={tomorrow} />
                    </div>
                  </li>
                )}
              </ol>
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-6">
          {/* Vraagt om jou */}
          <Panel title="Vraagt om jou" aside={asks ? <span className="font-bold text-rood">{asks}</span> : undefined}>
            {asks === 0 ? (
              <p className="px-5 py-4 text-sm text-steen">Niets. Alles staat op zijn plek.</p>
            ) : (
              <div className="divide-y divide-lijn">
                {others.length > 0 && (
                  <div className="space-y-2 p-4">
                    {others.map((p) => (
                      <ProposalCard key={p.id} proposal={p} compact />
                    ))}
                  </div>
                )}
                {c.overdue.length > 0 && (
                  <div>
                    <p className="px-5 pt-3.5 text-xs uppercase tracking-[0.18em] text-rood">Te laat</p>
                    <TaskList tasks={c.overdue} today={c.date} tomorrow={tomorrow} />
                  </div>
                )}
                {alerts.map((s, i) => (
                  <Link key={i} href={s.href} className="block px-5 py-3.5 hover:bg-parel/50">
                    <span className="text-xs uppercase tracking-[0.18em] text-rood">{s.group}</span>
                    <span className="mt-1 block text-[15px] font-bold text-nacht">{s.title}</span>
                    {s.detail && <span className="block truncate text-xs text-steen">{s.detail}</span>}
                  </Link>
                ))}
              </div>
            )}
          </Panel>

          {/* Vandaag in het kort */}
          <Panel title="Vandaag in het kort">
            <ul className="space-y-4 px-5 py-4">
              <Stat label="Taken af" value={`${c.doneCount} van ${total}`} pct={total ? c.doneCount / total : 0} tone="diep" />
              {c.habitTotals.total > 0 && <Stat label="Gewoontes" value={`${c.habitTotals.done} van ${c.habitTotals.total}`} pct={c.habitTotals.done / c.habitTotals.total} tone="ok" />}
              {c.training && <Stat label="Sport deze week" value={`${c.training.sessions} van ${c.training.goal}`} pct={c.training.goal ? c.training.sessions / c.training.goal : 0} tone="ok" />}
              {sleep ? <Stat label="Slaap vannacht" value={fmtSleep(sleep)} pct={Math.min(1, sleep / 480)} tone="steen" /> : null}
            </ul>
          </Panel>

          {/* Stemming */}
          <Panel title={hour >= 17 ? "Hoe was je dag?" : "Hoe begin je de dag?"} aside={<Link href="/dagboek" className="hover:text-nacht">dagboek</Link>}>
            <div className="px-5 py-4">
              <MoodPicker date={c.date} mood={journal?.mood ?? null} />
            </div>
          </Panel>
        </div>
      </div>
    </PhoneShell>
  );
}

function Stat({ label, value, pct, tone }: { label: string; value: string; pct: number; tone: "diep" | "ok" | "steen" }) {
  return (
    <li>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-grafiet">{label}</span>
        <span className="font-bold tabular-nums text-nacht">{value}</span>
      </p>
      <Bar value={pct} max={1} tone={tone} className="mt-2" />
    </li>
  );
}
