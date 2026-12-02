import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * All settings come from the environment (docker-compose passes them from .env).
 * The Firefly token may also be given as FIREFLY_III_ACCESS_TOKEN_FILE.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  TZ: z.string().default('Europe/Amsterdam'),

  /** Public origin of the app as seen by the browser, e.g. https://app.localhost:8443 */
  APP_ORIGIN: z.string().url(),
  /** Directory for SQLite and generated reports (bind-mounted to data/app). */
  DATA_DIR: z.string().default('/data'),

  FIREFLY_URL: z.string().url().default('http://app:8080'),
  /** Leeg zolang Firefly nog niet op de VPS draait: dan geeft elke Firefly-vraag een duidelijke fout. */
  FIREFLY_III_ACCESS_TOKEN: z.string().default(''),

  /** URL Firefly uses to reach this backend (internal Docker network). */
  WEBHOOK_URL: z.string().url().default('http://backend:3000/webhooks/firefly'),
  /** Max. age of a webhook signature in seconds (replay protection). */
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().default(600),

  /** First day that Firefly holds complete data (ISO date). Earlier periods need manual input. */
  LEDGER_START: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default('2026-10-01'),

  /** Session lifetime in days. */
  SESSION_DAYS: z.coerce.number().int().default(30),

  /** Name on the IB exports, and the surname for the file name (IB_<Achternaam>_<JJJJ>). */
  REPORT_SUBJECT: z.string().default('M. Lonsain'),
  REPORT_SURNAME: z.string().regex(/^[A-Za-z-]+$/).default('Lonsain'),
  REPORT_INITIALS: z.string().regex(/^[A-Z]{1,4}$/).default('ML'),
  /** Optional PNG logo for the Word export (MLC house style). */
  REPORT_LOGO_PATH: z.string().optional(),
  /** Claude API (category suggestions). The key lives in secrets/, never in .env or Git. */
  ANTHROPIC_API_KEY_FILE: z.string().default('/secrets/anthropic.key'),
  LLM_MODEL: z.string().default('claude-haiku-5-5'),
  LLM_DAILY_LIMIT: z.coerce.number().int().min(0).default(50),

  /** Data Importer: configuration folder (data/importer, read-write) and internal URL for uploads. */
  IMPORTER_CONFIG_DIR: z.string().default('/importer'),
  /** Group id of the importer (www-data, 33): new configurations are shared with this group. Unset: the group of the folder. */
  IMPORTER_GID: z.coerce.number().int().positive().optional(),
  IMPORTER_URL: z.string().url().default('http://importer:8080'),
  AUTO_IMPORT_SECRET: z.string().optional(),

  /** Enable Banking (bank links): application id and private key. Optional: without them the bank page only shows status. */
  ENABLE_BANKING_APP_ID: z.string().optional(),
  ENABLE_BANKING_KEY_FILE: z.string().default('/secrets/enablebanking.pem'),
  ENABLE_BANKING_API: z.string().url().default('https://api.enablebanking.com'),
  /** Redirect URL as registered in the Enable Banking application (docker-compose: the importer's /eb-callback). */
  ENABLE_BANKING_REDIRECT_URL: z.string().url().optional(),

  /** Moneybird (business administration): personal API token in secrets/, optional administration id (else the first). */
  MONEYBIRD_TOKEN_FILE: z.string().default('/secrets/moneybird.token'),
  MONEYBIRD_ADMINISTRATION_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d+$/).optional()),
  MONEYBIRD_API: z.string().url().default('https://moneybird.com/api/v2'),

  /** Read-only path to the ops scheduler status file. */
  OPS_STATUS_PATH: z.string().default('/ops-state/status.json'),
});

export type Config = z.infer<typeof schema>;

/** Secrets that may be given as <NAME>_FILE (Docker secrets style). Only these, not every *_FILE variable. */
const FILE_SECRETS = ['FIREFLY_III_ACCESS_TOKEN', 'AUTO_IMPORT_SECRET'] as const;

function withFileSecrets(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...env };
  for (const base of FILE_SECRETS) {
    const file = env[`${base}_FILE`];
    if (file && !out[base]) out[base] = readFileSync(file, 'utf8').trim();
  }
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(withFileSecrets(env));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid configuration:\n  ${issues}`);
  }
  return parsed.data;
}
