"use client";

import { useOptimistic, useTransition } from "react";
import { setMoodAction } from "@/app/journal-actions";
import { MOODS } from "@/lib/journal-shared";

/** Vijf knoppen voor de stemming van vandaag (Mijn dag); komt in het dagboek. */
export function MoodPicker({ date, mood }: { date: string; mood: number | null }) {
  const [, start] = useTransition();
  const [current, setCurrent] = useOptimistic(mood);
  return (
    <div className="grid grid-cols-5 gap-2">
      {MOODS.map((m) => (
        <button
          key={m.value}
          type="button"
          aria-pressed={current === m.value}
          onClick={() =>
            start(async () => {
              setCurrent(m.value);
              await setMoodAction(date, m.value);
            })
          }
          className={`rounded-sm border px-1 py-2 text-[13px] transition-colors ${current === m.value ? "border-diep bg-diep text-op-nacht font-bold" : "border-lijn bg-veld text-grafiet hover:border-steen"}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
