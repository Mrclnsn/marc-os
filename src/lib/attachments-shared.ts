/** Bijlagen: regels die ook in de browser gelden (zonder database). */

export type AttachmentOwner = "note" | "task" | "project" | "source" | "contract" | "document";

/** Per bestand. Foto's worden in de browser eerst verkleind, dus dit raakt vooral pdf's en documenten. */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
/** Per keer opslaan (alle bestanden samen); gelijk aan bodySizeLimit in next.config.ts min wat ruimte. */
export const ATTACHMENT_MAX_TOTAL = 48 * 1024 * 1024;

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  eml: "message/rfc822",
  zip: "application/zip",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

export function extOf(name: string) {
  return name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
}

/** Type uit de extensie, anders wat de browser zegt. Nooit iets wat als webpagina kan draaien. */
export function guessMime(name: string, given?: string | null) {
  const m = MIME[extOf(name)] ?? (given || "application/octet-stream");
  return /html|xml|javascript|svg/i.test(m) ? "application/octet-stream" : m;
}

/** Bestandsnaam zonder map, stuurtekens of rare lengte. */
export function cleanFilename(name: string) {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  return (base || "bestand").slice(0, 160);
}

export function isImageMime(mime: string) {
  return /^image\/(jpeg|png|gif|webp)$/.test(mime);
}

/** Mag in de browser getoond worden (de rest wordt gedownload). */
export function isInlineMime(mime: string) {
  return isImageMime(mime) || mime === "application/pdf" || mime === "text/plain" || /^(audio|video)\//.test(mime);
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace(".", ",")} MB`;
}

export function attachmentUrl(id: string, download = false) {
  return `/api/files/${id}${download ? "?download=1" : ""}`;
}
