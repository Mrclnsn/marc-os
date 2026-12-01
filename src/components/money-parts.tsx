"use client";

import { useState, useTransition } from "react";
import { syncMoneybirdAction, type SyncState } from "@/app/money-actions";
import type { FinView } from "@/lib/moneybird-shared";

/** Knop "Nu bijwerken": haalt de gekozen periode en de lopende maand opnieuw op uit Moneybird. */
export function SyncButton({ view, anchor }: { view: FinView; anchor: string }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState<SyncState | null>(null);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-ghost text-sm" disabled={pending} onClick={() => start(async () => setState(await syncMoneybirdAction(view, anchor)))}>
        {pending ? "Bezig met bijwerken…" : "Nu bijwerken"}
      </button>
      {state && <span className={`text-xs ${state.ok ? "text-steen" : "font-bold text-nacht"}`} role="status">{state.ok ? state.message : state.error}</span>}
    </span>
  );
}
