"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { addScheduleItem, addWorkoutPlan, deleteScheduleItem, deleteWorkoutPlan, updateWorkoutPlan } from "@/lib/training";
import type { PlanKind } from "@/lib/training-shared";

/* Server actions voor het trainingsplan (1 december). */

export type TrainingResult = { ok: true } | { ok: false; error: string };

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};

async function attempt(fn: () => Promise<unknown>): Promise<TrainingResult> {
  try {
    await requireSession();
    await fn();
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function planWorkoutAction(_: TrainingResult | null, fd: FormData): Promise<TrainingResult> {
  return attempt(() =>
    addWorkoutPlan({
      date: s(fd, "date") ?? "",
      kind: (s(fd, "kind") ?? "kracht") as PlanKind,
      title: s(fd, "title"),
      durationMin: Number(s(fd, "durationMin") ?? 45),
      time: s(fd, "time"),
    }),
  );
}

export async function setWorkoutPlanStatusAction(id: string, status: "planned" | "done" | "skipped") {
  return attempt(() => updateWorkoutPlan(id, { status }));
}

export async function deleteWorkoutPlanAction(id: string) {
  return attempt(() => deleteWorkoutPlan(id));
}

export async function addScheduleItemAction(_: TrainingResult | null, fd: FormData): Promise<TrainingResult> {
  const days = fd.getAll("weekday").map((d) => Number(d)).filter((d) => d >= 1 && d <= 7);
  if (!days.length) return { ok: false, error: "Kies minstens één dag." };
  return attempt(async () => {
    for (const weekday of days) {
      await addScheduleItem({
        weekday,
        kind: (s(fd, "kind") ?? "kracht") as PlanKind,
        title: s(fd, "title"),
        durationMin: Number(s(fd, "durationMin") ?? 45),
        time: s(fd, "time"),
      });
    }
  });
}

export async function deleteScheduleItemAction(id: string) {
  return attempt(() => deleteScheduleItem(id));
}
