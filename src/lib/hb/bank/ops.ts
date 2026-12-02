import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context';

/** Status of the ops scheduler (status.json, read-only) and requests to it (data/app/requests). */
export interface OpsJob {
  last_success: string | null;
  last_error: string | null;
  last_message?: string | null;
  last_try?: string | null;
  running?: boolean;
}
export type OpsStatus = ({ updated: string } & Record<string, OpsJob | string>) | null;

export function readOpsStatus(ctx: AppContext): OpsStatus {
  try {
    return JSON.parse(readFileSync(ctx.config.OPS_STATUS_PATH, 'utf8')) as OpsStatus;
  } catch {
    return null;
  }
}

/** Asks the ops scheduler to import now. Ops reads data/app/requests (read-only) and runs within ~15 seconds. */
export function requestImport(ctx: AppContext): string {
  const dir = join(ctx.config.DATA_DIR, 'requests');
  mkdirSync(dir, { recursive: true });
  const at = ctx.now().toISOString();
  writeFileSync(join(dir, 'import'), at + '\n');
  return at;
}

