import type { Modifier } from "@dnd-kit/core";

/** Alleen op en neer slepen: een lijst heeft maar één richting. */
export const restrictToVertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });
