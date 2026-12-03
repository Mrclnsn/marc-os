/**
 * Open- en dichtklappen van de menugroepen in de zijbalk.
 * - opened: groepen die Marc zelf heeft uitgeklapt (bewaard per apparaat).
 * - collapsedActive: de groep van de open pagina die Marc zelf heeft ingeklapt (geldt tot hij verder navigeert).
 */
export type MenuState = { opened: string[]; collapsedActive: string | null };

/** Groep zonder kop staat altijd open; de groep van de open pagina staat open, tenzij Marc hem net inklapte. */
export function isGroupOpen(key: string, hasLabel: boolean, hasActive: boolean, state: MenuState): boolean {
  if (!hasLabel) return true;
  if (hasActive) return state.collapsedActive !== key;
  return state.opened.includes(key);
}

/** Nieuwe menustand na een klik op de kop van een groep. */
export function toggleGroup(key: string, hasActive: boolean, state: MenuState): MenuState {
  if (hasActive) {
    const collapse = state.collapsedActive !== key;
    return { opened: state.opened.filter((k) => k !== key), collapsedActive: collapse ? key : null };
  }
  const opened = state.opened.includes(key) ? state.opened.filter((k) => k !== key) : [...state.opened, key];
  return { ...state, opened };
}

/** Bewaarde lijst uit localStorage veilig inlezen: alleen tekstsleutels, de rest valt weg. */
export function parseOpened(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
