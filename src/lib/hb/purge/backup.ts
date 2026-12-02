import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface GeldBackup {
  name: string;
  at: string;
  bytes: number;
}

const MAX_AGE_MS = 26 * 3600_000;
/** Een back-up van een lege Firefly is ongeveer 8 KB; die telt niet als vangnet. */
const MIN_BYTES = 64 * 1024;

/** Nieuwste versleutelde back-up van Geld privé (scripts/cron.sh backup). */
export function latestGeldBackup(dir = process.env.BACKUP_DIR ?? '/backups'): GeldBackup | null {
  try {
    const name = readdirSync(dir).filter((n) => /^geld-\d{4}-\d{2}-\d{2}\.tar\.gz\.enc$/.test(n)).sort().pop();
    if (!name) return null;
    const st = statSync(join(dir, name));
    return { name, at: st.mtime.toISOString(), bytes: st.size };
  } catch {
    return null;
  }
}

/** Reden waarom opruimen nu niet mag, of null als de back-up goed genoeg is. */
export function backupProblem(backup: GeldBackup | null, now: Date): string | null {
  if (!backup) return 'Er is nog geen back-up van Geld privé.';
  if (now.getTime() - Date.parse(backup.at) > MAX_AGE_MS) return 'De laatste back-up van Geld privé is ouder dan een dag.';
  if (backup.bytes < MIN_BYTES) return 'De laatste back-up van Geld privé is te klein om compleet te zijn.';
  return null;
}
