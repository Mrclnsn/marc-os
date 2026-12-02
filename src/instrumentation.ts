/** Start bij het opstarten van de server het achtergrondwerk van Geld privé (webhook in Firefly, meldingen). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.DATABASE_URL) return;
  const { startHbBackground } = await import("@/lib/hb/server");
  startHbBackground().catch((err) => console.error("Geld privé: starten mislukt", err));
}
