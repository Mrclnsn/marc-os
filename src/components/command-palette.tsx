"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { captureFullAction } from "@/app/attachment-actions";

/*
 * Zoekvenster (1 december): ⌘K of Ctrl+K vanaf elke pagina, of de zoekknop op de telefoon.
 * Zoekt in alles; pijltjes en Enter openen een resultaat. Onderaan: alle resultaten, zoeken in de
 * second brain en vastleggen in de inbox.
 */

type Hit = { kind: string; id: string; title: string; sub: string | null; href: string };

const LABEL: Record<string, string> = {
  page: "Pagina",
  task: "Taak",
  project: "Project",
  client: "Klant",
  note: "Notitie",
  inbox: "Inbox",
  source: "Bron",
  goal: "Doel",
  learning: "Leren",
  habit: "Gewoonte",
  wish: "Wens",
  contract: "Vaste last",
  document: "Document",
  journal: "Dagboek",
  template: "Sjabloon",
  media: "Media",
  recipe: "Recept",
};

export const OPEN_SEARCH = "marcos:zoeken";

export function openSearch(q?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH, { detail: q ?? "" }));
}

export function SearchButton({ className = "" }: { className?: string }) {
  return (
    <button type="button" onClick={() => openSearch()} aria-label="Zoeken" className={className}>
      <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="8.5" cy="8.5" r="5.5" />
        <path d="m13 13 4.5 4.5" strokeLinecap="round" />
      </svg>
    </button>
  );
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);

  const show = useCallback((initial = "") => {
    setOpen(true);
    setQ(initial);
    setMsg(null);
    setSel(0);
    setTimeout(() => input.current?.select(), 0);
  }, []);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
      }
    };
    const onOpen = (e: Event) => show((e as CustomEvent<string>).detail ?? "");
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_SEARCH, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_SEARCH, onOpen);
    };
  }, [show]);

  useEffect(() => {
    if (!open) return;
    const term = q.trim();
    const id = ++reqId.current;
    if (term.length < 2) {
      const t = setTimeout(() => setHits([]), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(term)}`);
        const j = (await r.json()) as { hits: Hit[] };
        if (id === reqId.current) {
          setHits(j.hits);
          setSel(0);
        }
      } catch {
        /* netwerk weg: oude resultaten laten staan */
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, 140);
    return () => clearTimeout(t);
  }, [q, open]);

  const term = q.trim();
  const extra = term
    ? [
        { key: "all", title: `Alle resultaten voor "${term}"`, href: `/zoeken?q=${encodeURIComponent(term)}` },
        { key: "brain", title: "Zoeken in de second brain (op betekenis)", href: `/notities/zoeken?q=${encodeURIComponent(term)}` },
        { key: "capture", title: `"${term}" in de inbox zetten`, href: "" },
      ]
    : [];
  const total = hits.length + extra.length;

  const go = (i: number) => {
    if (i < hits.length) {
      router.push(hits[i]!.href);
      close();
      return;
    }
    const x = extra[i - hits.length];
    if (!x) return;
    if (x.key === "capture") {
      start(async () => {
        const fd = new FormData();
        fd.set("text", term);
        const r = await captureFullAction(null, fd);
        setMsg(r.ok ? "In je inbox gezet." : r.error);
        if (r.ok) setQ("");
      });
      return;
    }
    router.push(x.href);
    close();
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-[8vh] backdrop-blur-[2px] md:pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label="Zoeken" className="w-full max-w-xl overflow-hidden rounded-sm border border-lijn bg-[var(--vlak)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-lijn px-4">
          <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-steen" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <circle cx="8.5" cy="8.5" r="5.5" />
            <path d="m13 13 4.5 4.5" strokeLinecap="round" />
          </svg>
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setMsg(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => (total ? (s + 1) % total : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => (total ? (s - 1 + total) % total : 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (total) go(sel);
              }
            }}
            placeholder="Zoek taken, klanten, notities, abonnementen…"
            aria-label="Zoeken"
            autoComplete="off"
            className="w-full bg-transparent py-3.5 text-base text-nacht outline-none placeholder:text-steen"
          />
          {loading && <span className="text-xs text-steen">…</span>}
          <kbd className="hidden rounded-sm border border-lijn px-1.5 py-0.5 text-[11px] text-steen md:inline">Esc</kbd>
        </div>
        <ul className="max-h-[60vh] overflow-y-auto py-1" role="listbox">
          {term.length >= 2 && !loading && hits.length === 0 && <li className="px-4 py-2 text-sm text-steen">Niets gevonden.</li>}
          {hits.map((h, i) => (
            <li key={`${h.kind}-${h.id}`} role="option" aria-selected={sel === i}>
              <button type="button" onMouseEnter={() => setSel(i)} onClick={() => go(i)} className={`flex w-full items-baseline gap-3 px-4 py-2 text-left ${sel === i ? "bg-diep-zacht" : ""}`}>
                <span className={`w-20 shrink-0 text-[10px] uppercase tracking-[0.12em] ${sel === i ? "text-diep" : "text-steen"}`}>{LABEL[h.kind] ?? h.kind}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-nacht">{h.title}</span>
                  {h.sub && <span className="block truncate text-xs text-steen">{h.sub}</span>}
                </span>
              </button>
            </li>
          ))}
          {extra.map((x, j) => {
            const i = hits.length + j;
            return (
              <li key={x.key} role="option" aria-selected={sel === i} className={j === 0 ? "mt-1 border-t border-lijn pt-1" : ""}>
                <button type="button" disabled={x.key === "capture" && pending} onMouseEnter={() => setSel(i)} onClick={() => go(i)} className={`block w-full truncate px-4 py-2 text-left text-sm ${sel === i ? "bg-diep-zacht text-diep" : "text-grafiet"}`}>
                  {x.key === "capture" && pending ? "Bezig…" : x.title}
                </button>
              </li>
            );
          })}
          {!term && <li className="px-4 py-3 text-sm text-steen">Typ minstens twee letters. Pijltjes en Enter om te openen.</li>}
        </ul>
        {msg && <p role="status" className="border-t border-lijn px-4 py-2 text-sm text-steen">{msg}</p>}
      </div>
    </div>
  );
}
