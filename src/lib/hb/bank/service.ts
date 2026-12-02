import { chmodSync, chownSync, copyFileSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';
import { getWholeLedger, isoDate } from '../ledger/cache';
import { ibanKey } from '../suggest/keys';
import { EnableBanking, type EbSession } from './enablebanking';

/**
 * Bank links (architecture, data flows 1, 1b and 4). The Data Importer's JSON configurations in
 * data/importer are the source: one file per PSD2 link (Enable Banking), and manual/*.json for banks
 * without a link (NN: file upload). The app keeps a row per configuration with the consent date.
 */

export interface ImporterConfig {
  flow?: string;
  content_type?: string;
  camt_type?: string;
  default_account?: number;
  accounts?: Record<string, number>;
  enable_banking_bank?: string;
  enable_banking_country?: string;
  enable_banking_sessions?: string[];
  [k: string]: unknown;
}

export interface ConnectionRow {
  id: number;
  bank: string;
  account_ids: string;
  method: 'psd2' | 'handmatig';
  valid_until: string | null;
  last_import: string | null;
  config_file: string;
  note: string | null;
  aspsp_country: string | null;
  status: string | null;
  checked_at: string | null;
}

export function enableBanking(ctx: AppContext): EnableBanking | null {
  const appId = ctx.config.ENABLE_BANKING_APP_ID;
  if (!appId || !existsSync(ctx.config.ENABLE_BANKING_KEY_FILE)) return null;
  return new EnableBanking({ appId, keyFile: ctx.config.ENABLE_BANKING_KEY_FILE, baseUrl: ctx.config.ENABLE_BANKING_API });
}

export function readConfig(ctx: AppContext, file: string): ImporterConfig {
  return JSON.parse(readFileSync(join(ctx.config.IMPORTER_CONFIG_DIR, file), 'utf8')) as ImporterConfig;
}

/**
 * Writes a configuration atomically and keeps the previous version as <file>.bak.
 * The importer runs as another user and reads it through its group (IMPORTER_GID); others get nothing.
 */
export function writeConfig(ctx: AppContext, file: string, cfg: ImporterConfig) {
  const full = join(ctx.config.IMPORTER_CONFIG_DIR, file);
  if (existsSync(full)) copyFileSync(full, `${full}.bak`);
  writeFileSync(`${full}.tmp`, JSON.stringify(cfg, null, 4) + '\n');
  if (ctx.config.IMPORTER_GID) chownSync(`${full}.tmp`, -1, ctx.config.IMPORTER_GID);
  chmodSync(`${full}.tmp`, 0o640);
  renameSync(`${full}.tmp`, full);
}

function configFiles(ctx: AppContext): { file: string; method: 'psd2' | 'handmatig' }[] {
  const dir = ctx.config.IMPORTER_CONFIG_DIR;
  if (!existsSync(dir)) return [];
  const out: { file: string; method: 'psd2' | 'handmatig' }[] = [];
  for (const f of readdirSync(dir)) if (f.endsWith('.json')) out.push({ file: f, method: 'psd2' });
  if (existsSync(join(dir, 'manual'))) for (const f of readdirSync(join(dir, 'manual'))) if (f.endsWith('.json')) out.push({ file: `manual/${f}`, method: 'handmatig' });
  return out;
}

/** "nn" → "NN", "triodos" → "Triodos". */
const bankName = (s: string) => (s.length <= 3 ? s.toUpperCase() : s.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));

/** Brings bank_connection in line with the configuration files (added, changed, removed). */
/**
 * Days the daily import looks back: 30, or fewer when a link started at a recent "vanaf", so that
 * nothing from before that day (already in the opening balance) comes in.
 */
export function importDays(vanaf: string | null, today: string): number {
  if (!vanaf) return 30;
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${vanaf}T12:00:00Z`)) / 86_400_000);
  return Math.max(0, Math.min(30, days));
}

const IMPORT_FROM = 'import_from:';

/** Keeps the import window of a link with a recent start in step with the date (once it is 30 days, the setting goes). */
async function settleImportWindow(ctx: AppContext, file: string, cfg: ImporterConfig): Promise<void> {
  const vanaf = await getSetting(ctx.db, IMPORT_FROM + file);
  if (!vanaf) return;
  const days = importDays(vanaf, isoDate(ctx.now()));
  if (cfg.date_range !== 'partial' || cfg.date_range_number !== days || cfg.date_range_unit !== 'd') {
    writeConfig(ctx, file, { ...cfg, date_range: 'partial', date_range_number: days, date_range_unit: 'd' });
  }
  if (days >= 30) await ctx.db.prepare('DELETE FROM setting WHERE key = ?').run(IMPORT_FROM + file);
}

export async function syncConnections(ctx: AppContext): Promise<ConnectionRow[]> {
  const files = configFiles(ctx);
  const seen = new Set<string>();
  for (const { file, method } of files) {
    let cfg: ImporterConfig;
    try {
      cfg = readConfig(ctx, file);
    } catch {
      continue; // half-written or not JSON: skip, try again next time
    }
    if (method === 'psd2') {
      try {
        await settleImportWindow(ctx, file, cfg);
      } catch {
        /* not writable now: next time */
      }
    }
    const isPsd2 = method === 'psd2' && cfg.flow === 'eb';
    const bank = cfg.enable_banking_bank || bankName(file.replace(/^manual\//, '').replace(/\.json$/, '').split(/[-_]/)[0]!);
    const accountIds = [...new Set([...(cfg.accounts ? Object.values(cfg.accounts) : []), ...(cfg.default_account ? [cfg.default_account] : [])].map(String))];
    await ctx.db
      .prepare(
        `INSERT INTO bank_connection (bank, account_ids, method, config_file, aspsp_country) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(config_file) DO UPDATE SET bank=excluded.bank, account_ids=excluded.account_ids, method=excluded.method, aspsp_country=excluded.aspsp_country`,
      )
      .run(bank, JSON.stringify(accountIds), isPsd2 ? 'psd2' : 'handmatig', file, cfg.enable_banking_country ?? null);
    seen.add(file);
  }
  const rows = await ctx.db.prepare('SELECT * FROM bank_connection ORDER BY method DESC, bank').all() as unknown as ConnectionRow[];
  for (const r of rows) if (!seen.has(r.config_file)) await ctx.db.prepare('DELETE FROM bank_connection WHERE id = ?').run(r.id);
  return rows.filter((r) => seen.has(r.config_file));
}

/** Asks Enable Banking for the consent end date of each PSD2 link (at most every 12 hours unless forced). */
export async function refreshConsents(ctx: AppContext, force = false): Promise<void> {
  const eb = enableBanking(ctx);
  if (!eb) return;
  const rows = (await syncConnections(ctx)).filter((r) => r.method === 'psd2');
  const now = ctx.now().getTime();
  for (const r of rows) {
    if (!force && r.checked_at && now - new Date(r.checked_at).getTime() < 12 * 3600_000) continue;
    let cfg: ImporterConfig;
    try {
      cfg = readConfig(ctx, r.config_file);
    } catch {
      continue;
    }
    const sid = cfg.enable_banking_sessions?.[0];
    if (!sid) continue;
    try {
      const s = await eb.getSession(sid);
      await ctx.db
        .prepare(`UPDATE bank_connection SET valid_until = ?, status = ?, checked_at = ? WHERE id = ?`)
        .run(s.access?.valid_until?.slice(0, 10) ?? r.valid_until, s.status ?? null, new Date(now).toISOString(), r.id);
    } catch (err) {
      await ctx.db.prepare(`UPDATE bank_connection SET status = ?, checked_at = ? WHERE id = ?`).run(`fout: ${String(err).slice(0, 120)}`, new Date(now).toISOString(), r.id);
    }
  }
}

export interface ConnectionView {
  id: number;
  bank: string;
  method: 'psd2' | 'handmatig';
  configFile: string;
  accounts: { id: string; name: string }[];
  validUntil: string | null;
  daysLeft: number | null;
  status: string | null;
  /** Date of the newest transaction on the linked accounts (what the book is up to date with). */
  lastTransaction: string | null;
  /** Last upload through the app (manual banks). */
  lastUpload: string | null;
  sessionAccountsExtra: boolean;
}

export async function listConnections(ctx: AppContext): Promise<ConnectionView[]> {
  const rows = await syncConnections(ctx);
  const assets = await ctx.ff.listAccounts('asset');
  const ledger = await getWholeLedger(ctx);
  const today = isoDate(ctx.now());
  return rows.map((r) => {
    const ids = JSON.parse(r.account_ids) as string[];
    const lastTx = ledger.filter((t) => ids.includes(t.accountId ?? '') || ids.includes(t.toAccountId ?? '')).reduce<string | null>((m, t) => (!m || t.date > m ? t.date : m), null);
    const daysLeft = r.valid_until ? Math.round((new Date(`${r.valid_until}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86_400_000) : null;
    return {
      id: r.id,
      bank: r.bank,
      method: r.method,
      configFile: r.config_file,
      accounts: ids.map((id) => ({ id, name: assets.find((a) => a.id === id)?.attributes.name ?? `rekening ${id}` })),
      validUntil: r.valid_until,
      daysLeft,
      status: r.status,
      lastTransaction: lastTx,
      lastUpload: r.last_import,
      sessionAccountsExtra: r.note === 'extra-rekeningen',
    };
  });
}

// --- linking / renewing (data flow 4) -------------------------------------------------------

const STATE_PREFIX = 'eb_state:';

export async function saveState(ctx: AppContext, state: string, v: { connectionId: number | null; aspsp: { name: string; country: string }; vanaf?: string | null }) {
  // Drop expired states (10 minutes).
  const cutoff = new Date(ctx.now().getTime() - 10 * 60_000).toISOString();
  for (const r of await ctx.db.prepare(`SELECT key, value FROM setting WHERE key LIKE '${STATE_PREFIX}%'`).all() as { key: string; value: string }[]) {
    if ((JSON.parse(r.value) as { at: string }).at < cutoff) await ctx.db.prepare('DELETE FROM setting WHERE key = ?').run(r.key);
  }
  await setSetting(ctx.db, STATE_PREFIX + state, JSON.stringify({ ...v, at: ctx.now().toISOString() }));
}

export async function takeState(ctx: AppContext, state: string): Promise<{ connectionId: number | null; aspsp: { name: string; country: string }; vanaf?: string | null } | null> {
  if (!/^hb[a-f0-9]{64}$/.test(state)) return null;
  const raw = await getSetting(ctx.db, STATE_PREFIX + state);
  await ctx.db.prepare('DELETE FROM setting WHERE key = ?').run(STATE_PREFIX + state);
  if (!raw) return null;
  const v = JSON.parse(raw) as { connectionId: number | null; aspsp: { name: string; country: string }; vanaf?: string | null; at: string };
  if (ctx.now().getTime() - new Date(v.at).getTime() > 10 * 60_000) return null;
  return v;
}

/**
 * After the bank login: puts the new session in the importer configuration. Accounts are matched to
 * Firefly asset accounts by IBAN; accounts that are not in Firefly (e.g. a business account) are left out.
 */
export interface LinkedAccount {
  uid: string;
  accountId: number;
  name: string;
  iban: string | null;
  /** Made by the app during this link (not in Firefly yet). */
  created: boolean;
}

export async function applySession(
  ctx: AppContext,
  connectionId: number | null,
  aspsp: { name: string; country: string },
  s: EbSession,
  opts: { add?: Set<string>; openingDate?: string; vanaf?: string | null } = {},
) {
  if (!s.session_id) throw new Error('Enable Banking gaf geen sessie terug.');
  const assets = await ctx.ff.listAccounts('asset');
  const byIban = new Map(assets.map((a) => [ibanKey(a.attributes.iban), { id: Number(a.id), name: a.attributes.name }] as const).filter(([k]) => k));
  const accounts: Record<string, number> = {};
  const linked: LinkedAccount[] = [];
  let extra = 0;
  for (const acc of s.accounts ?? []) {
    const iban = ibanKey(acc.account_id?.iban) || null;
    const hit = iban ? byIban.get(iban) : undefined;
    if (hit) {
      accounts[acc.uid] = hit.id;
      linked.push({ uid: acc.uid, accountId: hit.id, name: hit.name, iban, created: false });
    } else if (opts.add?.has(acc.uid) && iban) {
      // A new account from this bank: the app makes it; the opening balance follows from the bank's balance.
      const name = (acc.name?.trim() || `${aspsp.name} ${iban}`).slice(0, 100);
      const created = await ctx.ff.createAccount({ name, type: 'asset', account_role: 'defaultAsset', iban, opening_balance: '0', opening_balance_date: opts.openingDate, currency_code: 'EUR' });
      accounts[acc.uid] = Number(created.id);
      linked.push({ uid: acc.uid, accountId: Number(created.id), name, iban, created: true });
    } else extra++;
  }
  if (!Object.keys(accounts).length) throw new Error('Geen van de rekeningen uit deze koppeling staat in Firefly (op IBAN). Controleer de IBAN bij de rekening in Firefly.');

  const row = connectionId ? (await ctx.db.prepare('SELECT * FROM bank_connection WHERE id = ?').get(connectionId) as ConnectionRow | undefined) : undefined;
  let file = row?.config_file;
  let base: ImporterConfig;
  if (file) base = readConfig(ctx, file);
  else {
    // A new bank: start from another PSD2 configuration (same importer settings), else a minimal one.
    const template = configFiles(ctx).find((f) => f.method === 'psd2');
    base = template ? readConfig(ctx, template.file) : { version: 3, flow: 'eb', content_type: 'csv', rules: true, add_import_tag: false, duplicate_detection_method: 'cell', unique_column_type: 'external-id', date_range: 'partial', date_range_number: 30, date_range_unit: 'd' };
    file = `${aspsp.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.json`;
  }
  const cfg: ImporterConfig = {
    ...base,
    flow: 'eb',
    enable_banking_bank: aspsp.name,
    enable_banking_country: aspsp.country,
    enable_banking_sessions: [s.session_id],
    accounts,
    default_account: Object.values(accounts)[0],
    custom_tag: '',
    add_import_tag: false,
    new_accounts: {},
    date_range: 'partial',
    date_range_number: importDays(opts.vanaf ?? null, isoDate(ctx.now())),
    date_range_unit: 'd',
  };
  delete cfg.enable_banking_auth_id;
  writeConfig(ctx, file, cfg);
  // A recent "vanaf": the import starts there and grows to 30 days (settleImportWindow).
  if (cfg.date_range_number !== 30) await setSetting(ctx.db, IMPORT_FROM + file, opts.vanaf!);
  else await ctx.db.prepare('DELETE FROM setting WHERE key = ?').run(IMPORT_FROM + file);
  await syncConnections(ctx);
  await ctx.db
    .prepare(`UPDATE bank_connection SET valid_until = ?, status = ?, checked_at = ?, note = ? WHERE config_file = ?`)
    .run(s.access?.valid_until?.slice(0, 10) ?? null, s.status ?? 'AUTHORIZED', ctx.now().toISOString(), extra ? 'extra-rekeningen' : null, file);
  return { file, accounts: Object.keys(accounts).length, skipped: extra, linked };
}

// --- choosing accounts after the bank login ------------------------------------------------------

const PENDING = 'eb_pending:';
const SKIP = 'eb_skip_ibans';

export interface PendingLink {
  connectionId: number | null;
  aspsp: { name: string; country: string };
  vanaf: string | null;
  session: EbSession;
  /** Accounts in the session that are not in the household ledger yet. */
  unknown: { uid: string; iban: string; name: string | null }[];
  at: string;
}

/** IBANs Marc chose not to add (e.g. a business account): not asked again on the next renewal. */
export async function skippedIbans(ctx: AppContext): Promise<Set<string>> {
  return new Set(JSON.parse(await getSetting(ctx.db, SKIP) ?? '[]') as string[]);
}

export async function rememberSkipped(ctx: AppContext, ibans: string[]) {
  await setSetting(ctx.db, SKIP, JSON.stringify([...new Set([...await skippedIbans(ctx), ...ibans])]));
}

/** Session accounts that are neither in Firefly (by IBAN) nor skipped before. */
export async function unknownAccounts(ctx: AppContext, s: EbSession) {
  const known = new Set((await ctx.ff.listAccounts('asset')).map((a) => ibanKey(a.attributes.iban)).filter((x): x is string => x !== null));
  const skip = await skippedIbans(ctx);
  return (s.accounts ?? [])
    .map((a) => ({ uid: a.uid, iban: ibanKey(a.account_id?.iban), name: a.name ?? null }))
    .filter((a): a is { uid: string; iban: string; name: string | null } => a.iban !== null && !known.has(a.iban) && !skip.has(a.iban));
}

export async function savePending(ctx: AppContext, token: string, p: Omit<PendingLink, 'at'>) {
  await setSetting(ctx.db, PENDING + token, JSON.stringify({ ...p, at: ctx.now().toISOString() }));
}

/** A pending choice (30 minutes); `take` removes it. */
export async function getPending(ctx: AppContext, token: string, take = false): Promise<PendingLink | null> {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const raw = await getSetting(ctx.db, PENDING + token);
  if (take) await ctx.db.prepare('DELETE FROM setting WHERE key = ?').run(PENDING + token);
  if (!raw) return null;
  const p = JSON.parse(raw) as PendingLink;
  return ctx.now().getTime() - new Date(p.at).getTime() > 30 * 60_000 ? null : p;
}
