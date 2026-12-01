/** Media en lezen (1 december): labels die ook in de browser gelden. */

export const MEDIA_KINDS = {
  book: { label: "Boek", plural: "Boeken", unit: "blz" },
  film: { label: "Film", plural: "Films", unit: null },
  series: { label: "Serie", plural: "Series", unit: "afl" },
  podcast: { label: "Podcast", plural: "Podcasts", unit: "afl" },
  article: { label: "Artikel", plural: "Artikelen", unit: null },
  other: { label: "Overig", plural: "Overig", unit: null },
} as const;
export type MediaKind = keyof typeof MEDIA_KINDS;

export const MEDIA_STATUS = {
  busy: { label: "Bezig", book: "Aan het lezen", other: "Aan het kijken" },
  want: { label: "Wil ik", book: "Wil ik lezen", other: "Wil ik zien" },
  done: { label: "Klaar", book: "Uitgelezen", other: "Gezien" },
  dropped: { label: "Gestopt", book: "Weggelegd", other: "Gestopt" },
} as const;
export type MediaStatus = keyof typeof MEDIA_STATUS;

export const statusLabel = (status: string, kind: string) => {
  const s = MEDIA_STATUS[status as MediaStatus];
  if (!s) return status;
  return kind === "book" || kind === "article" ? s.book : kind === "podcast" ? s.label : s.other;
};

export const kindLabel = (k: string) => MEDIA_KINDS[k as MediaKind]?.label ?? k;

export function mediaPct(m: { progress: number | null; progressTotal: number | null; status: string }): number | null {
  if (m.status === "done") return 100;
  if (!m.progressTotal || m.progress == null) return null;
  return Math.max(0, Math.min(100, Math.round((m.progress / m.progressTotal) * 100)));
}
