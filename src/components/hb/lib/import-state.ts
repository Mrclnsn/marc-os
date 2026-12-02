/** Status van de bankimport, zoals de planner (geld-ops) die doorgeeft. */
export interface ImportJob {
  last_success: string | null;
  last_error: string | null;
  last_message?: string | null;
  last_try?: string | null;
  running?: boolean;
}

export type ImportState = 'onbekend' | 'aangevraagd' | 'geen-reactie' | 'loopt' | 'mislukt' | 'gelukt' | 'nog-niet';

/** De planner kijkt elke 15 seconden; na twee minuten zonder start is er iets mis. */
const NO_RESPONSE_MS = 120_000;

/** Vergelijkt tijdstippen, geen teksten: de app schrijft UTC (Z), de planner lokale tijd (+01:00). */
export function importState(job: ImportJob | null | undefined, requested: string | null | undefined, now: number): ImportState {
  if (job?.running) return 'loopt';
  const asked = requested ? Date.parse(requested) : NaN;
  // last_try is in hele seconden; een verzoek in dezelfde seconde telt dus als opgepakt
  const tried = job?.last_try ? Date.parse(job.last_try) + 999 : NaN;
  if (!Number.isNaN(asked) && !(tried >= asked)) return now - asked > NO_RESPONSE_MS ? 'geen-reactie' : 'aangevraagd';
  if (!job) return 'onbekend';
  // De planner wist last_error bij succes, dus een fout hoort altijd bij de laatste poging
  if (job.last_error) return 'mislukt';
  return job.last_success ? 'gelukt' : 'nog-niet';
}
