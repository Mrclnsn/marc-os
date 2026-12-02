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
import { moveWishAction, removeWishAction } from "@/app/wish-actions";
import { Swipe } from "./swipe";
import { DragHandle, type DragHandleProps } from "./sortable";

export type WishCard = {
  id: string;
  title: string;
  categoryId: string | null;
  area: "prive" | "zakelijk";
  imageUrl: string | null;
  best: { shop: string; priceCents: number; url: string } | null;
  offers: number;
  firstPriceCents: number | null;
  targetPriceCents: number | null;
  belowTarget: boolean;
};

const NONE = "__geen";
type Col = { key: string; label: string };
type Columns = Record<string, WishCard[]>;

const eur = new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" });
const money = (c: number) => eur.format(c / 100);

function group(cards: WishCard[], cols: Col[]): Columns {
  const out: Columns = Object.fromEntries(cols.map((c) => [c.key, [] as WishCard[]]));
  for (const c of cards) (out[c.categoryId ?? NONE] ??= []).push(c);
  return out;
}

/**
 * Verlanglijst als bord: een kolom per categorie. Sleep een wens aan de greep naar een andere categorie
 * of op volgorde binnen een categorie. Op de telefoon: greep vasthouden, of de keuzelijst onder de kaart.
 */
export function WishBoard({ cards, categories }: { cards: WishCard[]; categories: { id: string; name: string }[] }) {
  const dndId = useId();
  const columns: Col[] = [...categories.map((c) => ({ key: c.id, label: c.name })), { key: NONE, label: "Zonder categorie" }];
  const [cols, setCols] = useState<Columns>(() => group(cards, columns));
  const [seen, setSeen] = useState({ cards, categories });
  if (seen.cards !== cards || seen.categories !== categories) {
    setSeen({ cards, categories });
    setCols(group(cards, columns));
  }
  const [activeId, setActiveId] = useState<string | null>(null);
  const [startCol, setStartCol] = useState<string | null>(null);
  const [, start] = useTransition();

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const colOf = (id: string, c: Columns = cols): string | null => {
    if (columns.some((x) => x.key === id)) return id;
    return columns.find((x) => (c[x.key] ?? []).some((card) => card.id === id))?.key ?? null;
  };
  const active = activeId ? Object.values(cols).flat().find((c) => c.id === activeId) ?? null : null;
  const save = (id: string, col: string, list: WishCard[]) => start(() => void moveWishAction(id, col === NONE ? null : col, list.map((x) => x.id)));

  function moveTo(id: string, to: string) {
    const from = colOf(id);
    if (!from || from === to) return;
    const card = cols[from]!.find((x) => x.id === id)!;
    const list = [{ ...card, categoryId: to === NONE ? null : to }, ...(cols[to] ?? [])];
    setCols({ ...cols, [from]: cols[from]!.filter((x) => x.id !== id), [to]: list });
    save(id, to, list);
  }

  function onDragStart(e: DragStartEvent) {
    const id = String(e.active.id);
    setActiveId(id);
    setStartCol(colOf(id));
  }

  function onDragOver(e: DragOverEvent) {
    const { active: a, over } = e;
    if (!over) return;
    const from = colOf(String(a.id));
    const to = colOf(String(over.id));
    if (!from || !to || from === to) return;
    setCols((c) => {
      const card = c[from]?.find((x) => x.id === a.id);
      if (!card) return c;
      const target = c[to] ?? [];
      const overIndex = target.findIndex((x) => x.id === over.id);
      const at = overIndex < 0 ? target.length : overIndex;
      return { ...c, [from]: c[from]!.filter((x) => x.id !== a.id), [to]: [...target.slice(0, at), { ...card, categoryId: to === NONE ? null : to }, ...target.slice(at)] };
    });
  }

  function onDragEnd(e: DragEndEvent) {
    const id = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    setActiveId(null);
    const col = colOf(id);
    if (!col || !over) {
      setCols(group(cards, columns));
      return;
    }
    let list = cols[col] ?? [];
    const from = list.findIndex((x) => x.id === id);
    const to = list.findIndex((x) => x.id === over);
    if (from >= 0 && to >= 0 && from !== to) list = arrayMove(list, from, to);
    setCols({ ...cols, [col]: list });
    if (col === startCol && from === to) return;
    save(id, col, list);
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
        setCols(group(cards, columns));
      }}
    >
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 md:grid md:snap-none md:grid-cols-[repeat(auto-fill,minmax(250px,1fr))] md:gap-x-4 md:gap-y-8 md:overflow-visible">
        {columns.map((col) =>
          col.key === NONE && !(cols[NONE] ?? []).length && categories.length > 0 && !activeId ? null : (
            <Column key={col.key} id={col.key} label={col.label} cards={cols[col.key] ?? []} columns={columns} onMove={moveTo} />
          ),
        )}
      </div>
      <DragOverlay>{active ? <Card card={active} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}

function Column({ id, label, cards, columns, onMove }: { id: string; label: string; cards: WishCard[]; columns: Col[]; onMove: (id: string, to: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const total = cards.reduce((s, c) => s + (c.best?.priceCents ?? 0), 0);
  return (
    <section className="w-[78vw] shrink-0 snap-start md:w-auto">
      <h3 className="mb-2 flex items-baseline gap-2 border-b-[3px] border-nacht pb-1.5 text-xs font-bold uppercase tracking-[0.12em] text-nacht">
        <span className="truncate">{label}</span>
        <span className="font-normal text-steen">{cards.length}</span>
        {total > 0 && <span className="ml-auto font-normal normal-case tracking-normal text-steen">{money(total)}</span>}
      </h3>
      <SortableContext id={id} items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className={`min-h-20 space-y-2 rounded-sm p-0.5 transition-colors ${isOver ? "bg-parel" : ""}`}>
          {cards.map((c) => (
            <SortableCard key={c.id} card={c} columns={columns} onMove={onMove} />
          ))}
          {cards.length === 0 && <li className="rounded-sm border border-dashed border-lijn px-3 py-4 text-center text-xs text-steen">Sleep hier een wens heen</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

function SortableCard({ card, columns, onMove }: { card: WishCard; columns: Col[]; onMove: (id: string, to: string) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={isDragging ? "opacity-30" : undefined}>
      <Swipe label={card.title} onDelete={() => removeWishAction(card.id)} className="rounded-sm">
        <Card card={card} handle={{ attributes, listeners, setActivatorNodeRef }} columns={columns} onMove={onMove} />
      </Swipe>
    </li>
  );
}

function Card({ card, handle, overlay, columns, onMove }: { card: WishCard; handle?: DragHandleProps; overlay?: boolean; columns?: Col[]; onMove?: (id: string, to: string) => void }) {
  const change = card.best && card.firstPriceCents && card.best.priceCents !== card.firstPriceCents ? Math.round(((card.best.priceCents - card.firstPriceCents) / card.firstPriceCents) * 100) : null;
  const current = card.categoryId ?? NONE;
  return (
    <div className={`card relative p-3 ${overlay ? "rotate-1 shadow-xl ring-1 ring-nacht/30" : "hover:border-nacht/40"}`}>
      {card.belowTarget && <span className="absolute inset-y-0 left-0 w-[3px] bg-nacht" title="Onder je doelprijs" />}
      <div className="flex items-start gap-2">
        {handle && <DragHandle handle={handle} label={`Verslepen: ${card.title}`} />}
        {card.imageUrl && (
          // Afbeelding van de winkel: klein, zonder optimalisatie (externe domeinen)
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.style.display = "none")} className="h-12 w-12 shrink-0 rounded-sm border border-lijn bg-white object-contain" />
        )}
        <div className="min-w-0 flex-1">
          <Link href={`/verlanglijst/${card.id}`} className="line-clamp-2 text-sm font-bold leading-snug text-nacht hover:underline">
            {card.title}
          </Link>
          <p className="mt-0.5 truncate text-xs text-steen">
            {card.best ? (
              <>
                <span className="font-bold text-nacht">{money(card.best.priceCents)}</span> bij {card.best.shop}
                {card.offers > 1 ? ` · ${card.offers} winkels` : ""}
              </>
            ) : card.offers ? (
              "prijs onbekend"
            ) : (
              "nog geen winkel"
            )}
          </p>
          {(change != null || card.targetPriceCents || card.area === "zakelijk") && (
            <p className="mt-0.5 truncate text-[11px] text-steen">
              {[
                change != null ? `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}% sinds toegevoegd` : null,
                card.targetPriceCents ? `${card.belowTarget ? "onder doel " : "doel "}${money(card.targetPriceCents)}` : null,
                card.area === "zakelijk" ? "zakelijk" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
      </div>
      {onMove && columns && (
        <select aria-label={`Verplaats ${card.title} naar`} value={current} onChange={(e) => onMove(card.id, e.target.value)} className="input mt-2 w-full py-1 text-xs md:hidden">
          {columns.map((c) => (
            <option key={c.key} value={c.key}>
              {c.key === current ? c.label : `Naar ${c.label.toLowerCase()}`}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
