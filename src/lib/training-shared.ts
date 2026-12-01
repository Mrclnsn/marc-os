import { WORKOUT_KINDS, type WorkoutKind } from "./health-shared";

/** Soorten voor een geplande training: de soorten uit Apple Health plus "vrij" (elke training telt). */
export const PLAN_KINDS = { ...WORKOUT_KINDS, vrij: "Vrije training" } as const;
export type PlanKind = keyof typeof PLAN_KINDS;
export const PLAN_KIND_KEYS = Object.keys(PLAN_KINDS) as PlanKind[];

/** Welke trainingen gelden voor een geplande soort, naast dezelfde soort. */
const RELATED: Partial<Record<PlanKind, WorkoutKind[]>> = {
  cardio: ["hardlopen", "fietsen", "zwemmen", "sport"],
  kracht: [],
  sport: ["cardio"],
  yoga: [],
  overig: ["kracht", "cardio", "hardlopen", "fietsen", "zwemmen", "yoga", "sport"],
};

/** Past een training van soort `workoutKind` bij een planning van soort `plan`? (Ook bij een andere maar verwante soort.) */
export function planMatches(plan: PlanKind, workoutKind: string): boolean {
  if (plan === "vrij") return workoutKind !== "wandelen";
  if (plan === workoutKind) return true;
  return (RELATED[plan] ?? []).includes(workoutKind as WorkoutKind);
}

export const planLabel = (p: { kind: string; title?: string | null }) => p.title?.trim() || PLAN_KINDS[p.kind as PlanKind] || p.kind;
