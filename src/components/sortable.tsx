"use client";

import { useId, useState, type CSSProperties, type ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { restrictToVertical } from "./sortable-modifiers";

export type DragHandleProps = {
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (el: HTMLElement | null) => void;
};

/**
 * Lijst die je op volgorde sleept, op de Mac (muis, of toetsenbord met spatie en pijltjes)
 * en op de telefoon (greep even vasthouden en slepen). Alleen de greep start het slepen,
 * zodat scrollen en tikken op een taak gewoon blijven werken.
 */
export function SortableList<T extends { id: string }>({
  items,
  onReorder,
  renderItem,
  as: Tag = "ul",
  className,
}: {
  items: T[];
  onReorder: (ids: string[]) => void | Promise<void>;
  renderItem: (item: T, handle: DragHandleProps, dragging: boolean) => ReactNode;
  as?: "ul" | "ol" | "div";
  className?: string;
}) {
  // Vaste id: anders verschillen de aria-id's van dnd-kit tussen server en browser
  const dndId = useId();
  const [order, setOrder] = useState(items);
  // Nieuwe gegevens van de server (na opslaan of een andere wijziging) winnen
  const [seen, setSeen] = useState(items);
  if (seen !== items) {
    setSeen(items);
    setOrder(items);
  }

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = order.findIndex((x) => x.id === active.id);
    const to = order.findIndex((x) => x.id === over.id);
    if (from < 0 || to < 0) return;
    const next = arrayMove(order, from, to);
    setOrder(next);
    void onReorder(next.map((x) => x.id));
  }

  return (
    <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} modifiers={[restrictToVertical]}>
      <SortableContext items={order.map((x) => x.id)} strategy={verticalListSortingStrategy}>
        <Tag className={className}>
          {order.map((item) => (
            <SortableItem key={item.id} id={item.id} as={Tag === "div" ? "div" : "li"}>
              {(handle, dragging) => renderItem(item, handle, dragging)}
            </SortableItem>
          ))}
        </Tag>
      </SortableContext>
    </DndContext>
  );
}

function SortableItem({ id, as: Tag, children }: { id: string; as: "li" | "div"; children: (handle: DragHandleProps, dragging: boolean) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    position: "relative",
    zIndex: isDragging ? 10 : undefined,
  };
  return (
    <Tag ref={setNodeRef} style={style} className={isDragging ? "bg-vlak shadow-lg ring-1 ring-nacht/20" : undefined}>
      {children({ attributes, listeners, setActivatorNodeRef }, isDragging)}
    </Tag>
  );
}

/** De greep (⋮⋮). Op de telefoon even vasthouden, dan slepen. */
export function DragHandle({ handle, label = "Verslepen" }: { handle: DragHandleProps; label?: string }) {
  const { attributes, listeners, setActivatorNodeRef } = handle;
  return (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label={label}
      title={label}
      className="-ml-2 mt-[1px] grid h-6 w-5 shrink-0 cursor-grab touch-none select-none place-items-center rounded-sm text-steen/70 hover:bg-parel hover:text-nacht active:cursor-grabbing"
    >
      <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" fill="currentColor">
        <circle cx="2" cy="2" r="1.3" />
        <circle cx="6" cy="2" r="1.3" />
        <circle cx="2" cy="7" r="1.3" />
        <circle cx="6" cy="7" r="1.3" />
        <circle cx="2" cy="12" r="1.3" />
        <circle cx="6" cy="12" r="1.3" />
      </svg>
    </button>
  );
}
