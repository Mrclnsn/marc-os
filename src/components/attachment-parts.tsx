"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import {
  captureFullAction,
  deleteAttachmentAction,
  updateInboxItemAction,
  uploadAttachmentsAction,
  type ActionResult,
} from "@/app/attachment-actions";
import { ATTACHMENT_MAX_BYTES, attachmentUrl, extOf, formatBytes, isImageMime, type AttachmentOwner } from "@/lib/attachments-shared";

export type AttachmentItem = { id: string; filename: string; mime: string; size: number };

function Message({ state }: { state: ActionResult | null }) {
  if (!state) return null;
  return (
    <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-nacht"}`} role="status">
      {state.ok ? state.message : state.error}
    </p>
  );
}

/* ---------------- Bestanden kiezen ---------------- */

/** Foto's groter dan 1,5 MB of 2400 px worden verkleind tot JPEG: scherp genoeg, veel kleiner (back-ups, mobiele data). */
async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|heic|heif|webp)$/.test(file.type) || file.size < 1.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  }
}

/**
 * Bestandskeuze voor in een formulier (veld "files"): kiezen, slepen of plakken (schermafbeelding op de Mac),
 * op de telefoon ook de camera. De gekozen bestanden staan als lijst eronder en zijn weer weg te halen.
 */
export function FilePicker({ files, setFiles, pasteTarget }: { files: File[]; setFiles: (f: File[]) => void; pasteTarget?: React.RefObject<HTMLElement | null> }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tooBig, setTooBig] = useState<string[]>([]);

  const add = async (list: FileList | File[]) => {
    setBusy(true);
    const shrunk = await Promise.all([...list].map(shrinkImage));
    setBusy(false);
    setTooBig(shrunk.filter((f) => f.size > ATTACHMENT_MAX_BYTES).map((f) => f.name));
    setFiles([...files, ...shrunk.filter((f) => f.size <= ATTACHMENT_MAX_BYTES)]);
  };

  // De gekozen bestanden in het echte veld zetten, zodat ze met het formulier meegaan
  useEffect(() => {
    if (!input.current) return;
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    input.current.files = dt.files;
  }, [files]);

  // Plakken van een afbeelding (bijv. schermafbeelding) in het tekstvak
  useEffect(() => {
    const el = pasteTarget?.current;
    if (!el) return;
    const onPaste = (e: ClipboardEvent) => {
      const pasted = [...(e.clipboardData?.files ?? [])];
      if (pasted.length) {
        e.preventDefault();
        void add(pasted.map((f, i) => (f.name === "image.png" ? new File([f], `Schermafbeelding ${new Date().toLocaleString("nl-NL").replace(/[/:]/g, "-")}${i ? ` ${i + 1}` : ""}.png`, { type: f.type }) : f)));
      }
    };
    el.addEventListener("paste", onPaste);
    return () => el.removeEventListener("paste", onPaste);
  });

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) void add(e.dataTransfer.files);
      }}
      className={`rounded-sm border border-dashed px-3 py-2 transition-colors ${drag ? "border-nacht bg-parel" : "border-lijn"}`}
    >
      <input ref={input} type="file" name="files" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={() => {}} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="btn cursor-pointer">
          + Bijlage
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files?.length) void add(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        <span className="text-xs text-steen">{busy ? "Foto's verkleinen..." : "Foto, pdf of document. Slepen of plakken kan ook. Max. 20 MB per bestand."}</span>
      </div>
      {tooBig.length > 0 && <p className="mt-1 text-sm font-bold text-nacht">Te groot (max. 20 MB): {tooBig.join(", ")}</p>}
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm">
              <span className="chip uppercase">{extOf(f.name) || "bestand"}</span>
              <span className="min-w-0 flex-1 truncate text-grafiet">{f.name}</span>
              <span className="text-xs tabular-nums text-steen">{formatBytes(f.size)}</span>
              <button type="button" className="btn-ghost px-1.5 text-xs" aria-label={`${f.name} weghalen`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Braindump ---------------- */

/**
 * Braindump (1 december): één regel en enter blijft de snelste weg. Met "+ Notitie en bijlage" komt er
 * een tekstvak (markdown, [[links]] mogen) en bestanden bij.
 */
export function CaptureForm({ startOpen = false }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [files, setFiles] = useState<File[]>([]);
  const [formKey, setFormKey] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [state, action, pending] = useActionState(async (prev: ActionResult | null, fd: FormData) => {
    const r = await captureFullAction(prev, fd);
    if (r.ok) {
      setFiles([]);
      setFormKey((k) => k + 1);
      setOpen(startOpen);
      setTimeout(() => titleRef.current?.focus(), 0);
    }
    return r;
  }, null);

  return (
    <form key={formKey} action={action} className="space-y-2">
      <div className="flex gap-2">
        <input
          ref={titleRef}
          name="text"
          placeholder={open ? "Titel of eerste gedachte" : "Braindump: typ iets en druk op enter"}
          className="input min-w-0 flex-1"
          autoComplete="off"
          aria-label="Braindump"
          required={!open}
        />
        <button className="btn" disabled={pending}>
          {pending ? "Bezig..." : "Naar inbox"}
        </button>
      </div>
      {open ? (
        <div className="space-y-2">
          <textarea
            ref={bodyRef}
            name="body"
            rows={5}
            placeholder="Uitwerking, lijstje, gespreksaantekening... Markdown en [[links]] mogen. Plak hier ook een schermafbeelding."
            className="input w-full resize-y text-[15px] leading-relaxed"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
            }}
          />
          <FilePicker files={files} setFiles={setFiles} pasteTarget={bodyRef} />
        </div>
      ) : (
        <button type="button" className="btn-ghost -ml-2 text-xs" onClick={() => { setOpen(true); setTimeout(() => bodyRef.current?.focus(), 0); }}>
          + Notitie en bijlage
        </button>
      )}
      <Message state={state} />
    </form>
  );
}

/* ---------------- Lijst en toevoegen ---------------- */

function DeleteButton({ id, name }: { id: string; name: string }) {
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  if (!sure)
    return (
      <button type="button" className="btn-ghost px-1.5 text-xs" aria-label={`${name} verwijderen`} onClick={() => setSure(true)}>
        ✕
      </button>
    );
  return (
    <span className="flex items-center gap-1 text-xs">
      <button type="button" className="btn-ghost px-1.5 text-xs font-bold text-nacht" disabled={pending} onClick={() => start(() => deleteAttachmentAction(id))}>
        {pending ? "..." : "Verwijderen"}
      </button>
      <button type="button" className="btn-ghost px-1.5 text-xs" onClick={() => setSure(false)}>
        Nee
      </button>
    </span>
  );
}

/** Bijlagen tonen: foto's als miniatuur, de rest als regel met type en grootte. */
export function AttachmentList({ items, editable = true }: { items: AttachmentItem[]; editable?: boolean }) {
  if (!items.length) return null;
  const images = items.filter((a) => isImageMime(a.mime));
  const other = items.filter((a) => !isImageMime(a.mime));
  return (
    <div className="space-y-2">
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {images.map((a) => (
            <li key={a.id} className="group relative">
              <a href={attachmentUrl(a.id)} target="_blank" rel="noopener" title={`${a.filename} (${formatBytes(a.size)})`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={attachmentUrl(a.id)} alt={a.filename} loading="lazy" className="h-24 w-24 rounded-sm border border-lijn object-cover" />
              </a>
              {editable && (
                <span className="absolute right-0.5 top-0.5 rounded-sm bg-vlak/90 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                  <DeleteButton id={a.id} name={a.filename} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {other.length > 0 && (
        <ul className="divide-y divide-lijn rounded-sm border border-lijn">
          {other.map((a) => (
            <li key={a.id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
              <span className="chip uppercase">{extOf(a.filename) || "bestand"}</span>
              <a href={attachmentUrl(a.id)} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate text-nacht underline-offset-2 hover:underline">
                {a.filename}
              </a>
              <span className="text-xs tabular-nums text-steen">{formatBytes(a.size)}</span>
              <a href={attachmentUrl(a.id, true)} className="btn-ghost px-1.5 text-xs" aria-label={`${a.filename} downloaden`}>
                ↓
              </a>
              {editable && <DeleteButton id={a.id} name={a.filename} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Blok "Bijlagen" voor een notitie, taak, project of bron: lijst plus toevoegen. */
export function AttachmentSection({ kind, ownerId, items, title = "Bijlagen" }: { kind: AttachmentOwner; ownerId: string; items: AttachmentItem[]; title?: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (prev: ActionResult | null, fd: FormData) => {
    const r = await uploadAttachmentsAction(kind, ownerId, prev, fd);
    if (r.ok) {
      setFiles([]);
      setFormKey((k) => k + 1);
    }
    return r;
  }, null);
  return (
    <section className="space-y-2">
      <h2 className="flex items-baseline gap-2 text-[11px] uppercase tracking-[0.14em] text-steen">
        {title}
        {items.length > 0 && <span className="tabular-nums">{items.length}</span>}
      </h2>
      <AttachmentList items={items} />
      <form key={formKey} action={action} className="space-y-2">
        <FilePicker files={files} setFiles={setFiles} />
        {files.length > 0 && (
          <button className="btn-primary" disabled={pending}>
            {pending ? "Opslaan..." : files.length === 1 ? "Bijlage opslaan" : `${files.length} bijlagen opslaan`}
          </button>
        )}
        <Message state={state} />
      </form>
    </section>
  );
}

/** Inbox-item uitwerken voordat je het verwerkt: titel, tekst en bestanden erbij. */
export function InboxEditForm({ id, title, body, onDone }: { id: string; title: string; body: string | null; onDone?: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [state, action, pending] = useActionState(async (prev: ActionResult | null, fd: FormData) => {
    const r = await updateInboxItemAction(id, prev, fd);
    if (r.ok) {
      setFiles([]);
      onDone?.();
    }
    return r;
  }, null);
  return (
    <form action={action} className="space-y-2">
      <input name="title" defaultValue={title} className="input w-full font-medium" aria-label="Titel" required />
      <textarea ref={bodyRef} name="body" defaultValue={body ?? ""} rows={5} placeholder="Uitwerking" className="input w-full resize-y text-[15px] leading-relaxed" />
      <FilePicker files={files} setFiles={setFiles} pasteTarget={bodyRef} />
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending}>
          {pending ? "Opslaan..." : "Opslaan"}
        </button>
        <Message state={state} />
      </div>
    </form>
  );
}
