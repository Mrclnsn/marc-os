"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { addSubtasksAction, deleteTaskAction, reorderTasksAction, toggleTaskAction } from "@/app/actions";
import type { SubtaskItem } from "@/lib/data";
import { DragHandle, SortableList } from "./sortable";

/** Teller "2/5" met een dun balkje, voor in een takenrij. */
export function SubtaskCount({ items }: { items: SubtaskItem[] }) {
  const done = items.filter((x) => x.status === "done").length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  return (
    <span className="inline-flex items-center gap-1.5" title={`${done} van ${items.length} subtaken af`}>
      <span className="relative h-[3px] w-8 overflow-hidden rounded-full bg-lijn">
        <span className="absolute inset-y-0 left-0 bg-nacht" style={{ width: `${pct}%` }} />
      </span>
      <span className={done === items.length ? "text-nacht" : ""}>
        {done}/{items.length}
      </span>
    </span>
  );
}

/**
 * Afvinklijst met subtaken. Met `editable` kun je slepen, verwijderen en toevoegen
 * (taakpagina); zonder is het een compacte lijst onder een takenrij.
 */
export function SubtaskChecklist({ parentId, items, editable = false }: { parentId: string; items: SubtaskItem[]; editable?: boolean }) {
  const [list, setList] = useState(items);
  const [seen, setSeen] = useState(items);
  if (seen !== items) {
    setSeen(items);
    setList(items);
  }
  const [, start] = useTransition();

  function toggle(id: string, done: boolean) {
    setList((l) => l.map((x) => (x.id === id ? { ...x, status: done ? "done" : "todo" } : x)));
    start(() => toggleTaskAction(id, done));
  }
  function remove(id: string) {
    setList((l) => l.filter((x) => x.id !== id));
    start(() => deleteTaskAction(id));
  }

  const row = (x: SubtaskItem, handle?: Parameters<typeof DragHandle>[0]["handle"]) => {
    const done = x.status === "done";
    return (
      <div className="group/sub flex items-center gap-3 py-1.5">
        {handle && <DragHandle handle={handle} label={`Verslepen: ${x.title}`} />}
        <button
          type="button"
          aria-label={done ? `Heropenen: ${x.title}` : `Afronden: ${x.title}`}
          onClick={() => toggle(x.id, !done)}
          className={`grid h-4 w-4 shrink-0 place-items-center rounded-[3px] text-[10px] font-bold transition-colors ${
            done ? "border-[1.5px] border-nacht bg-nacht text-op-nacht" : "border-[1.5px] border-nacht/35 hover:border-nacht"
          }`}
        >
          {done ? "✓" : ""}
        </button>
        <Link href={`/taken/${x.id}`} className={`min-w-0 flex-1 truncate text-sm ${done ? "text-steen line-through" : "text-grafiet hover:text-nacht"}`}>
          {x.title}
        </Link>
        {editable && (
          <button
            type="button"
            onClick={() => remove(x.id)}
            aria-label={`Verwijderen: ${x.title}`}
            className="btn-ghost px-1.5 py-0 text-xs md:opacity-0 md:group-hover/sub:opacity-100"
          >
            ✕
          </button>
        )}
      </div>
    );
  };

  return (
    <div>
      {editable ? (
        <SortableList
          items={list}
          as="ul"
          className="divide-y divide-lijn"
          onReorder={(ids) => start(() => reorderTasksAction(ids))}
          renderItem={(x, handle) => row(x, handle)}
        />
      ) : (
        <ul>
          {list.map((x) => (
            <li key={x.id}>{row(x)}</li>
          ))}
        </ul>
      )}
      <AddSubtasks parentId={parentId} compact={!editable} />
    </div>
  );
}

/** Subtaak toevoegen. Enter voegt toe; een geplakt lijstje wordt per regel een subtaak. */
export function AddSubtasks({ parentId, compact = false }: { parentId: string; compact?: boolean }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const ref = useRef<HTMLTextAreaElement>(null);

  function submit() {
    const value = text.trim();
    if (!value) return;
    start(async () => {
      await addSubtasksAction(parentId, value);
      setText("");
      ref.current?.focus();
    });
  }

  return (
    <div className={`flex items-start gap-2 ${compact ? "pt-1" : "pt-3"}`}>
      <textarea
        ref={ref}
        rows={text.includes("\n") ? Math.min(8, text.split("\n").length) : 1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={compact ? "+ Subtaak" : "Subtaak toevoegen (een lijstje plakken mag: elke regel wordt een subtaak)"}
        aria-label="Subtaak toevoegen"
        className={`input flex-1 resize-none ${compact ? "border-transparent bg-transparent px-0 py-1 text-sm focus:border-lijn focus:px-2" : ""}`}
        disabled={pending}
      />
      {(!compact || text) && (
        <button type="button" onClick={submit} disabled={pending || !text.trim()} className={compact ? "btn-ghost text-xs" : "btn"}>
          Toevoegen
        </button>
      )}
    </div>
  );
}
