/** Dagboek (1 december): labels voor stemming en energie, ook in de browser te gebruiken. */
export const MOODS = [
  { value: 1, label: "Zwaar", face: "😞" },
  { value: 2, label: "Matig", face: "😕" },
  { value: 3, label: "Oké", face: "😐" },
  { value: 4, label: "Goed", face: "🙂" },
  { value: 5, label: "Top", face: "😄" },
] as const;
export const ENERGY = ["Leeg", "Laag", "Gewoon", "Goed", "Vol"] as const;
export const moodLabel = (m: number | null | undefined) => (m ? MOODS[m - 1]?.label ?? null : null);
