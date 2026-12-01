"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import * as agent from "@/lib/agent";
import { approveProposal } from "@/lib/mcp";
import { completeTask } from "@/lib/data";
import { endFocus, setFocusTask, startFocus } from "@/lib/focus";

/* Telefoonschermen uit design v3 (1 december): dagplan goedkeuren en focus. */

function refresh() {
  revalidatePath("/", "layout");
}

/** Alle open plan_task-voorstellen van Hermes in één keer uitvoeren ("Plan goedkeuren"). */
export async function approvePlanAction(): Promise<{ executed: number; failed: number; errors: string[] }> {
  await requireSession();
  const open = (await agent.listProposals({ status: "pending", limit: 50 })).filter((p) => p.tool === "plan_task");
  let executed = 0;
  const errors: string[] = [];
  for (const p of open) {
    const r = await approveProposal(p.id, "app");
    if (r.ok) executed++;
    else errors.push(`${p.title}: ${r.error}`);
  }
  refresh();
  return { executed, failed: errors.length, errors };
}

export async function rejectMoveAction(proposalId: string) {
  await requireSession();
  await agent.rejectProposal(proposalId, "app", "Niet in het dagplan");
  refresh();
}

export async function startFocusAction(minutes: number, taskId?: string | null, blockTitle?: string | null) {
  await requireSession();
  await startFocus({ minutes, taskId, blockTitle });
  refresh();
}

/** Focus stoppen. Vastgehouden meldingen stonden al op het scherm; ze worden niet alsnog gepusht. */
export async function stopFocusAction() {
  await requireSession();
  await endFocus();
  refresh();
}

/** Taak van de focus afronden; de focus loopt door met de volgende taak (als die er is). */
export async function finishFocusTaskAction(taskId: string, nextTaskId: string | null) {
  await requireSession();
  await completeTask(taskId);
  await setFocusTask(nextTaskId);
  refresh();
}
