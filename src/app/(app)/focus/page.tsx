import { PhoneShell } from "@/components/phone-shell";
import { FocusScreen } from "@/components/phone-parts";
import { listTasks } from "@/lib/data";
import { today } from "@/lib/dates";
import { getFocus, isActive } from "@/lib/focus";
import { currentAndNext, dayRhythm, nowMinutes } from "@/lib/rhythm";
import { toMin } from "@/lib/rhythm-shared";

export const metadata = { title: "Focus" };

/**
 * Focus (design v3, telefoon): ring met de resterende tijd van je blok, de taak waaraan je werkt
 * met "Taak afronden", en de meldingen die Marc OS zolang vasthoudt.
 */
export default async function FocusPage() {
  const t = today();
  const [focus, r, tasks] = await Promise.all([getFocus(), dayRhythm(t), listTasks({ view: "today" })]);
  const now = nowMinutes();
  const { current } = currentAndNext(r.blocks, now);
  // Taken in het huidige blok eerst, dan diep werk en de rest op prioriteit
  const ordered = [...tasks].sort(
    (a, b) => Number(b.planBlockId === current?.id) - Number(a.planBlockId === current?.id) || a.priority - b.priority || (a.planTime ?? "99").localeCompare(b.planTime ?? "99"),
  );
  const active = focus && isActive(focus) ? focus : null;

  const screen = (
    <FocusScreen
      active={active ? { startedAt: active.startedAt, until: active.until, taskId: active.taskId, blockTitle: active.blockTitle } : null}
      block={current ? { title: current.title, end: current.endTime, minutesLeft: toMin(current.endTime) - now, deep: current.kind === "diep_werk" } : null}
      tasks={ordered.slice(0, 12).map((x) => ({ id: x.id, title: x.title, meta: [x.clientName, x.projectName].filter(Boolean).join(" · ") || null }))}
      held={(focus?.held ?? []).map((h) => ({ title: h.title, body: h.body, at: h.at }))}
    />
  );
  // Tijdens focus: alleen de klok en de taak, zonder kop (design 2 december)
  if (active) return <div className="mx-auto max-w-3xl">{screen}</div>;
  return (
    <PhoneShell active="focus" eyebrow="Diep werk zonder meldingen" title="Focus" sub="Kies een taak en hoe lang. Marc OS houdt zolang meldingen vast en geeft ze daarna in één bericht.">
      {screen}
    </PhoneShell>
  );
}
