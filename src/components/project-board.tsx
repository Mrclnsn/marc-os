"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { moveProjectAction } from "@/app/actions";
import { DragHandle, type DragHandleProps } from "./sortable";

export type BoardStatus = "idea" | "planned" | "active" | "waiting" | "done";

export type BoardCard = {
  id: string;
  name: string;
  status: BoardStatus;
  area: "zakelijk" | "prive";
  client: string | null;
  goal: string | null;
  dueDate: string | null;
  pct: number;
  openTasks: number;
  doneTasks: number;
  nextMilestone: { title: string; dueDate: string | null } | null;
  nextTask: string | null;
};

export const BOARD_COLUMNS: { key: BoardStatus; label: string }[] = [
  { key: "idea", label: "Idee" },
  { key: "planned", label: "Gepland" },
  { key: "active", label: "Actief" },
  { key: "waiting", label: "Wacht" },
  { key: "done", label: "Afgerond" },
];

type Columns = Record<BoardStatus, BoardCard[]>;

const nlDate = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short" });
const short = (iso: string) => nlDate.format(new Date(`${iso}T12:00:00`));

function group(cards: BoardCard[]): Columns {
  const out = { idea: [], planned: [], active: [], waiting: [], done: [] } as Columns;
  for (const c of cards) out[c.status].push(c);
  return out;
}

/**
 * Projectbord: kolommen per status. Sleep een kaart aan de greep naar een andere kolom
 * (status verandert) of binnen een kolom (volgorde). Op de telefoon: greep even vasthouden.
 */
export function ProjectBoard({ cards, today }: { cards: BoardCard[]; today: string }) {
  const dndId = useId();
  const [cols, setCols] = useState<Columns>(() => group(cards));
  const [seen, setSeen] = useState(cards);
  if (seen !== cards) {
    setSeen(cards);
    setCols(group(cards));
  }
  const [activeId, setActiveId] = useState<string | null>(null);
  const [startCol, setStartCol] = useState<BoardStatus | null>(null);
  const [, start] = useTransition();

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const colOf = (id: string, c: Columns = cols): BoardStatus | null => {
    if ((BOARD_COLUMNS as { key: string }[]).some((x) => x.key === id)) return id as BoardStatus;
    return BOARD_COLUMNS.find((x) => c[x.key].some((card) => card.id === id))?.key ?? null;
  };
  const active = activeId ? BOARD_COLUMNS.flatMap((x) => cols[x.key]).find((c) => c.id === activeId) ?? null : null;

  // Telefoon: verplaatsen met een keuzelijst, zonder over de hele breedte te slepen
  function moveTo(id: string, to: BoardStatus) {
    const from = colOf(id);
    if (!from || from === to) return;
    const card = cols[from].find((x) => x.id === id)!;
    const list = [{ ...card, status: to }, ...cols[to]];
    setCols({ ...cols, [from]: cols[from].filter((x) => x.id !== id), [to]: list });
    start(() => moveProjectAction(id, to, list.map((x) => x.id)));
  }

  function onDragStart(e: DragStartEvent) {
    const id = String(e.active.id);
    setActiveId(id);
    setStartCol(colOf(id));
  }

  // Tijdens het slepen schuift de kaart al mee naar de kolom waar je boven hangt
  function onDragOver(e: DragOverEvent) {
    const { active: a, over } = e;
    if (!over) return;
    const from = colOf(String(a.id));
    const to = colOf(String(over.id));
    if (!from || !to || from === to) return;
    setCols((c) => {
      const card = c[from].find((x) => x.id === a.id);
      if (!card) return c;
      const target = c[to];
      const overIndex = target.findIndex((x) => x.id === over.id);
      const at = overIndex < 0 ? target.length : overIndex;
      return {
        ...c,
        [from]: c[from].filter((x) => x.id !== a.id),
        [to]: [...target.slice(0, at), { ...card, status: to }, ...target.slice(at)],
      };
    });
  }

  function onDragEnd(e: DragEndEvent) {
    const id = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    setActiveId(null);
    const col = colOf(id);
    if (!col || !over) {
      setCols(group(cards));
      return;
    }
    let list = cols[col];
    const from = list.findIndex((x) => x.id === id);
    const to = list.findIndex((x) => x.id === over);
    if (from >= 0 && to >= 0 && from !== to) list = arrayMove(list, from, to);
    const next = { ...cols, [col]: list };
    setCols(next);
    if (col === startCol && from === to) return;
    start(() => moveProjectAction(id, col, list.map((x) => x.id)));
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setCols(group(cards));
      }}
    >
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 md:grid md:snap-none md:grid-cols-5 md:overflow-visible">
        {BOARD_COLUMNS.map((col) => (
          <Column key={col.key} id={col.key} label={col.label} cards={cols[col.key]} today={today} onMove={moveTo} />
        ))}
      </div>
      <DragOverlay>{active ? <Card card={active} today={today} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}

function Column({ id, label, cards, today, onMove }: { id: BoardStatus; label: string; cards: BoardCard[]; today: string; onMove: (id: string, to: BoardStatus) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section className="w-[78vw] shrink-0 snap-start md:w-auto">
      <h3 className="mb-2 flex items-baseline gap-2 border-b-[3px] border-nacht pb-1.5 text-xs font-bold uppercase tracking-[0.12em] text-nacht">
        {label}
        <span className="font-normal text-steen">{cards.length}</span>
      </h3>
      <SortableContext id={id} items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className={`min-h-24 space-y-2 rounded-sm p-0.5 transition-colors ${isOver ? "bg-parel" : ""}`}>
          {cards.map((c) => (
            <SortableCard key={c.id} card={c} today={today} onMove={onMove} />
          ))}
          {cards.length === 0 && <li className="rounded-sm border border-dashed border-lijn px-3 py-4 text-center text-xs text-steen">Sleep hier een project heen</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

function SortableCard({ card, today, onMove }: { card: BoardCard; today: string; onMove: (id: string, to: BoardStatus) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={isDragging ? "opacity-30" : undefined}>
      <Card card={card} today={today} handle={{ attributes, listeners, setActivatorNodeRef }} onMove={onMove} />
    </li>
  );
}

function Card({ card, today, handle, overlay, onMove }: { card: BoardCard; today: string; handle?: DragHandleProps; overlay?: boolean; onMove?: (id: string, to: BoardStatus) => void }) {
  const late = card.status !== "done" && card.dueDate != null && card.dueDate < today;
  const total = card.openTasks + card.doneTasks;
  return (
    <div className={`card relative p-3 ${overlay ? "rotate-1 shadow-xl ring-1 ring-nacht/30" : "hover:border-nacht/40"}`}>
      {late && <span className="absolute inset-y-0 left-0 w-[3px] bg-nacht" title="Deadline voorbij" />}
      <div className="flex items-start gap-2">
        {handle && <DragHandle handle={handle} label={`Verslepen: ${card.name}`} />}
        <div className="min-w-0 flex-1">
          <Link href={`/projecten/${card.id}`} className="block text-sm font-bold leading-snug text-nacht hover:underline">
            {card.name}
          </Link>
          <p className="mt-0.5 truncate text-xs text-steen">
            {[card.client ?? (card.area === "prive" ? "Privé" : "Bedrijf algemeen"), card.dueDate && `${late ? "te laat: " : ""}${short(card.dueDate)}`].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {total > 0 && (
        <div className="mt-2.5 flex items-center gap-2 text-xs text-steen">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-lijn">
            <div className="h-1 bg-nacht" style={{ width: `${card.pct}%` }} />
          </div>
          <span className="tabular-nums">{card.doneTasks}/{total}</span>
        </div>
      )}
      {(card.nextMilestone || card.nextTask) && card.status !== "done" && (
        <div className="mt-2 space-y-0.5 text-xs">
          {card.nextMilestone && (
            <p className="truncate text-grafiet" title="Volgende mijlpaal">
              ◆ {card.nextMilestone.title}
              {card.nextMilestone.dueDate && <span className="text-steen"> · {short(card.nextMilestone.dueDate)}</span>}
            </p>
          )}
          {card.nextTask && <p className="truncate text-steen" title="Volgende taak">→ {card.nextTask}</p>}
        </div>
      )}
      {card.goal && <p className="mt-2 truncate text-[11px] uppercase tracking-[0.1em] text-steen" title="Draagt bij aan doel">Doel: {card.goal}</p>}
      {onMove && (
        <select
          aria-label={`Verplaats ${card.name} naar`}
          value={card.status}
          onChange={(e) => onMove(card.id, e.target.value as BoardStatus)}
          className="input mt-2 w-full py-1 text-xs md:hidden"
        >
          {BOARD_COLUMNS.map((c) => (
            <option key={c.key} value={c.key}>
              {c.key === card.status ? c.label : `Naar ${c.label.toLowerCase()}`}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
