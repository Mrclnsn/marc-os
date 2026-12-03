"use client";

import { confirmAndDelete, deleteLabel } from "@/lib/delete-confirm";

/*
 * Verwijderen, overal hetzelfde (Marc, 3 december): op de Mac een prullenbakje op de regel, op de telefoon vegen
 * (zie swipe.tsx). Het prullenbakje staat daarom alleen vanaf md in beeld; zet de regel in een Swipe met onDelete.
 */

export function TrashIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3.5 5.5h13" />
      <path d="M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5" />
      <path d="M5 5.5l.8 10.6a1 1 0 0 0 1 .9h6.4a1 1 0 0 0 1-.9L15 5.5" />
      <path d="M8.5 8.5v5.5M11.5 8.5v5.5" />
    </svg>
  );
}

/**
 * Prullenbakje op een regel (alleen Mac); zichtbaar bij hover of focus van een ouder met class "group".
 * Met confirm vraagt hij eerst om bevestiging, zoals bij verwijderen dat veel meeneemt.
 */
export function DeleteButton({
  label,
  onDelete,
  disabled = false,
  confirm,
}: {
  label: string;
  onDelete: () => void;
  disabled?: boolean;
  confirm?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => confirmAndDelete(onDelete, confirm, (q) => window.confirm(q))}
      disabled={disabled}
      aria-label={deleteLabel(label)}
      title="Verwijderen"
      className="btn-ghost w-7 justify-center px-0 text-steen opacity-40 hover:text-rood focus:opacity-100 group-hover:opacity-100 disabled:opacity-20 hidden md:inline-flex"
    >
      <TrashIcon />
    </button>
  );
}
