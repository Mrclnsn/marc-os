/**
 * Verwijderen na een eventuele bevestiging. Waar een vraag is (bijvoorbeeld "met alle vinkjes?"),
 * gaat het alleen door als Marc ja zegt; zonder vraag meteen.
 * Geeft terug of er verwijderd is.
 */
export function confirmAndDelete(onDelete: () => void, question: string | undefined, ask: (question: string) => boolean): boolean {
  if (question && !ask(question)) return false;
  onDelete();
  return true;
}

/** Toegankelijke naam van het prullenbakje: "Melk verwijderen". */
export function deleteLabel(name: string): string {
  const clean = name.trim();
  return clean ? `${clean} verwijderen` : "Verwijderen";
}
