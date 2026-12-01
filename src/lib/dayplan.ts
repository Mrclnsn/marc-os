import "server-only";
import * as agent from "./agent";
import { getTask } from "./data";
import { formatDate, today } from "./dates";
import { dayRhythm, findBlockOnDate } from "./rhythm";

/*
 * Dagplan van Hermes (design v3, 1 december): open voorstellen van plan_task, leesbaar gemaakt.
 * Per voorstel: welke taak, waar hij nu staat en waar Hermes hem wil hebben.
 */

export type PlanMove = {
  proposalId: string;
  nr: number;
  taskId: string;
  title: string;
  estimateMin: number | null;
  reason: string | null;
  from: string; // "niet gepland", "vandaag · Klantwerk", "3 dec"
  date: string | null; // doeldag; null = uit de planning
  blockId: string | null;
  blockTitle: string | null;
  time: string | null;
  to: string;
};

export async function planMoves(): Promise<PlanMove[]> {
  const open = (await agent.listProposals({ status: "pending", limit: 50 })).filter((p) => p.tool === "plan_task");
  const t = today();
  const out: PlanMove[] = [];
  for (const p of open) {
    const a = (p.args ?? {}) as { taskId?: string; date?: string | null; block?: string | null; time?: string | null };
    if (!a.taskId) continue;
    const task = await getTask(a.taskId).catch(() => null);
    if (!task) continue;
    const date = a.date ?? null;
    const block = date && a.block ? await findBlockOnDate(date, a.block).catch(() => null) : null;
    let fromBlock: string | null = null;
    if (task.planDate && task.planBlockId) {
      const r = await dayRhythm(task.planDate);
      fromBlock = r.blocks.find((b) => b.id === task.planBlockId)?.title ?? null;
    }
    const day = (d: string) => (d === t ? "vandaag" : formatDate(d));
    out.push({
      proposalId: p.id,
      nr: p.nr,
      taskId: task.id,
      title: task.title,
      estimateMin: task.estimateMin ?? null,
      reason: p.reason,
      from: task.planDate ? [day(task.planDate), fromBlock, task.planTime].filter(Boolean).join(" · ") : "niet gepland",
      date,
      blockId: block?.id ?? null,
      blockTitle: block?.title ?? (a.block || null),
      time: a.time ?? null,
      to: date ? [day(date), block?.title ?? a.block, a.time].filter(Boolean).join(" · ") : "uit de planning",
    });
  }
  return out;
}
