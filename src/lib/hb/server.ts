import type { FastifyInstance } from 'fastify';
import { scheduleAlerts, setAlertNotifier } from './alerts/service';
import { buildApp } from './app';
import { loadConfig } from './config';
import type { AppContext } from './context';
import { type DB, makeDb, migrate, postgresDriver } from './db/index';
import { FireflyClient } from './firefly/client';
import { ensureWebhook } from './webhooks/register';

/*
 * De geldmodule (voorheen de backend van het Huishoudboekje) draait binnen Marc OS: één Fastify-app
 * per proces, die de route /api/hb/[...path] met inject() aanroept. Geen eigen poort, geen eigen login:
 * de route controleert eerst de sessie van Marc OS.
 *
 * Instellingen komen uit de .env van Marc OS (zie .env.example, blok "Geld privé").
 */

export function hbConfig(env: NodeJS.ProcessEnv = process.env) {
  const prod = env.NODE_ENV === 'production';
  const origin = env.GELD_APP_ORIGIN ?? (prod && env.DOMAIN ? `https://${env.DOMAIN}` : 'http://localhost:3000');
  const dataDir = env.GELD_DATA_DIR ?? (prod ? '/data/geld' : './.local-geld');
  return loadConfig({
    NODE_ENV: prod ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development',
    TZ: env.TZ ?? 'Europe/Amsterdam',
    APP_ORIGIN: origin,
    DATA_DIR: dataDir,
    FIREFLY_URL: env.FIREFLY_URL ?? 'http://firefly:8080',
    FIREFLY_III_ACCESS_TOKEN: env.FIREFLY_TOKEN ?? '',
    WEBHOOK_URL: env.GELD_WEBHOOK_URL ?? 'http://app:3000/api/hb/webhooks/firefly',
    LEDGER_START: env.GELD_LEDGER_START ?? '2026-10-01',
    REPORT_SUBJECT: env.GELD_REPORT_SUBJECT ?? 'M. Lonsain',
    REPORT_SURNAME: env.GELD_REPORT_SURNAME ?? 'Lonsain',
    REPORT_INITIALS: env.GELD_REPORT_INITIALS ?? 'ML',
    REPORT_LOGO_PATH: env.GELD_REPORT_LOGO ?? 'public/brand/logo_zwart.png',
    ANTHROPIC_API_KEY_FILE: `${dataDir}/secrets/anthropic.key`,
    LLM_MODEL: env.GELD_LLM_MODEL ?? 'claude-haiku-5-5',
    LLM_DAILY_LIMIT: env.GELD_LLM_DAILY_LIMIT ?? '50',
    IMPORTER_CONFIG_DIR: env.GELD_IMPORTER_DIR ?? `${dataDir}/importer`,
    IMPORTER_GID: env.GELD_IMPORTER_GID || undefined,
    IMPORTER_URL: env.GELD_IMPORTER_URL ?? 'http://importer:8080',
    AUTO_IMPORT_SECRET: env.GELD_AUTO_IMPORT_SECRET || undefined,
    ENABLE_BANKING_APP_ID: env.ENABLE_BANKING_APP_ID || undefined,
    ENABLE_BANKING_KEY_FILE: env.ENABLE_BANKING_KEY_FILE ?? `${dataDir}/secrets/enablebanking.pem`,
    ENABLE_BANKING_REDIRECT_URL: env.ENABLE_BANKING_REDIRECT_URL || `${origin}/api/hb/banks/callback`,
    MONEYBIRD_TOKEN_FILE: `${dataDir}/secrets/moneybird.token`,
    MONEYBIRD_ADMINISTRATION_ID: env.GELD_MONEYBIRD_ADMINISTRATION_ID ?? env.MONEYBIRD_ADMINISTRATION_ID ?? '',
    OPS_STATUS_PATH: env.GELD_OPS_STATUS ?? `${dataDir}/ops/status.json`,
  } as NodeJS.ProcessEnv);
}

type Hb = { app: FastifyInstance; ctx: AppContext };
const g = globalThis as unknown as { __hb?: Promise<Hb>; __hbDb?: DB };

/** De database van de geldmodule (schema hb in de Postgres van Marc OS). */
export function hbDb(): DB {
  if (!g.__hbDb) {
    const url = process.env.DATABASE_URL ?? '';
    g.__hbDb = makeDb(postgresDriver(url, { local: process.env.DATABASE_LOCAL === '1', max: Number(process.env.DATABASE_POOL ?? 4) }));
  }
  return g.__hbDb;
}

async function build(): Promise<Hb> {
  const config = hbConfig();
  const db = hbDb();
  await migrate(db);
  const ff = new FireflyClient({ baseUrl: config.FIREFLY_URL, token: config.FIREFLY_III_ACCESS_TOKEN });
  const ctx: AppContext = { config, db, ff, now: () => new Date() };
  const app = await buildApp(ctx, { logger: process.env.NODE_ENV === 'production' });
  await app.ready();
  return { app, ctx };
}

/** De ene Fastify-app van dit proces (bij de eerste aanroep gebouwd, met migraties). */
export function hb(): Promise<Hb> {
  if (!g.__hb) {
    g.__hb = build();
    g.__hb.catch(() => {
      g.__hb = undefined;
    });
  }
  return g.__hb;
}

let started = false;

/** Achtergrondwerk bij het starten van de server: webhook in Firefly, meldingen elk uur. */
export async function startHbBackground(): Promise<void> {
  if (started) return;
  started = true;
  const { app, ctx } = await hb();
  const log = (msg: string, err?: unknown) => app.log.error({ err: String(err) }, msg);
  if (ctx.config.FIREFLY_III_ACCESS_TOKEN) {
    const register = async (attempt = 1): Promise<void> => {
      try {
        await ensureWebhook(ctx.ff, ctx.db, ctx.config.WEBHOOK_URL);
      } catch (err) {
        const delay = Math.min(300, 15 * attempt);
        setTimeout(() => void register(attempt + 1), delay * 1000).unref();
        if (attempt === 1) log('Firefly-webhook nog niet geregistreerd', err);
      }
    };
    void register();
  }
  const { sendPush } = await import('@/lib/push');
  setAlertNotifier((a) => sendPush({ title: a.title, body: a.body ?? '', url: `/geld/prive${a.link && a.link !== '/' ? a.link : ''}`, tag: `geld-${a.kind}` }, 'geld'));
  scheduleAlerts(ctx, log);
}
