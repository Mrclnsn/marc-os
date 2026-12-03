"use client";

import { useEffect, useRef, useState, useTransition } from "react";

/*
 * Vegen op de telefoon (design 2 december):
 * - naar rechts: naar vandaag;
 * - naar links: de knoppen Later (naar morgen) en Verwijder;
 * - na verwijderen 5 seconden "Ongedaan maken"; pas daarna wordt er echt verwijderd.
 * Alleen met de vinger; met de muis gebeurt er niets (op de Mac staat er een knop Vandaag).
 */

const OPEN = 168; // breedte van Later + Verwijder
const TRIGGER = 72;

export function Swipe({
  children,
  label,
  onToday,
  onLater,
  onDelete,
  className = "",
}: {
  children: React.ReactNode;
  /** Naam in de melding na verwijderen */
  label: string;
  onToday?: () => Promise<unknown>;
  onLater?: () => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
  className?: string;
}) {
  const [dx, setDx] = useState(0);
  const [drag, setDrag] = useState(false);
  const [gone, setGone] = useState(false);
  const [, start] = useTransition();
  const startRef = useRef<{
    x: number;
    y: number;
    base: number;
    lock: "x" | "y" | null;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDelete = useRef<(() => Promise<unknown>) | null>(null);

  // Wie wegnavigeert tijdens de 5 seconden: het verwijderen gaat gewoon door
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      const run = pendingDelete.current;
      pendingDelete.current = null;
      if (run) void run();
    },
    [],
  );

  const active = !!(onToday || onLater || onDelete);
  const maxLeft = onLater || onDelete ? -((onLater ? OPEN / 2 : 0) + (onDelete ? OPEN / 2 : 0)) : 0;

  const onPointerDown = (e: React.PointerEvent) => {
    if (!active || e.pointerType === "mouse") return;
    // Een regel in een regel (subtaak in een taak): alleen de binnenste schuift
    e.stopPropagation();
    startRef.current = { x: e.clientX, y: e.clientY, base: dx, lock: null };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = startRef.current;
    if (!s) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!s.lock) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      s.lock = Math.abs(mx) > Math.abs(my) ? "x" : "y";
      if (s.lock === "x") setDrag(true);
    }
    if (s.lock !== "x") return;
    let next = s.base + mx;
    if (!onToday) next = Math.min(0, next);
    next = Math.max(maxLeft - 24, Math.min(140, next));
    setDx(next);
  };
  const onPointerUp = () => {
    const s = startRef.current;
    startRef.current = null;
    setDrag(false);
    if (!s || s.lock !== "x") return;
    if (dx > TRIGGER && onToday) {
      setDx(0);
      start(async () => {
        await onToday();
      });
      return;
    }
    setDx(dx < -TRIGGER / 2 && maxLeft < 0 ? maxLeft : 0);
  };

  const remove = () => {
    if (!onDelete) return;
    setDx(0);
    setGone(true);
    pendingDelete.current = onDelete;
    timer.current = setTimeout(() => {
      const run = pendingDelete.current;
      pendingDelete.current = null;
      timer.current = null;
      if (run)
        start(async () => {
          await run();
        });
    }, 5000);
  };
  const undo = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pendingDelete.current = null;
    setGone(false);
  };

  if (gone) {
    return (
      <>
        <div className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-md border border-lijn bg-parel px-4 py-3 shadow-lg shadow-black/40 md:bottom-6">
          <span className="min-w-0 truncate text-sm text-nacht">{label} verwijderd</span>
          <button type="button" onClick={undo} className="shrink-0 text-sm font-bold text-diep">
            Ongedaan maken
          </button>
        </div>
      </>
    );
  }

  if (!active) return <div className={className}>{children}</div>;

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* Achtergrond: links Vandaag, rechts Later en Verwijder */}
      {onToday && dx > 0 && (
        <div className="absolute inset-y-0 left-0 flex items-center bg-diep px-5 text-sm font-bold text-op-nacht" style={{ width: Math.max(dx, 0) }}>
          <span className="whitespace-nowrap">☀ Vandaag</span>
        </div>
      )}
      {dx < 0 && (
        <div className="absolute inset-y-0 right-0 flex">
          {onLater && (
            <button
              type="button"
              onClick={() => {
                setDx(0);
                start(async () => {
                  await onLater();
                });
              }}
              className="w-[84px] bg-parel text-sm font-bold text-nacht"
            >
              Later
            </button>
          )}
          {onDelete && (
            <button type="button" onClick={remove} className="w-[84px] bg-rood text-sm font-bold text-op-nacht">
              Verwijder
            </button>
          )}
        </div>
      )}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative bg-vlak ${drag ? "" : "transition-transform duration-200"}`}
        style={{ transform: `translateX(${dx}px)`, touchAction: "pan-y" }}
      >
        {children}
      </div>
    </div>
  );
}
