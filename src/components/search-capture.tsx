"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { captureFullAction } from "@/app/attachment-actions";

/**
 * "Zoeken of vastleggen" (design v3). Enter zoekt in je second brain; Vastleggen zet het in de inbox.
 * ⌘K of Ctrl+K zet de cursor erin, vanaf elke plek op Vandaag.
 */
export function SearchCapture() {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const capture = () => {
    const text = q.trim();
    if (!text) return ref.current?.focus();
    start(async () => {
      const fd = new FormData();
      fd.set("text", text);
      const r = await captureFullAction(null, fd);
      setMsg(r.ok ? "In je inbox gezet." : r.error);
      if (r.ok) setQ("");
    });
  };

  return (
    <form
      role="search"
      className="relative w-full md:w-80"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) router.push(`/notities/zoeken?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <input
        ref={ref}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setMsg(null);
        }}
        placeholder="Zoeken of vastleggen"
        aria-label="Zoeken of vastleggen"
        autoComplete="off"
        className="input w-full pr-28"
      />
      <span className="absolute inset-y-0 right-1.5 flex items-center gap-1">
        {q.trim() ? (
          <button type="button" onClick={capture} disabled={pending} className="rounded-sm bg-nacht px-2 py-1 text-xs font-bold text-op-nacht disabled:opacity-50">
            {pending ? "Bezig…" : "Vastleggen"}
          </button>
        ) : (
          <kbd className="hidden rounded-sm border border-lijn px-1.5 py-0.5 font-sans text-[11px] text-steen md:inline">⌘K</kbd>
        )}
      </span>
      {msg && <p role="status" className="absolute left-0 top-full mt-1 text-xs text-steen">{msg}</p>}
    </form>
  );
}
