import type { AppContext } from '../context';
import { type OpsJob, readOpsStatus } from '../bank/ops';
import { listConnections, refreshConsents } from '../bank/service';
import { budgetMonth } from '../budgets/service';
import { listCredits } from '../geld/credits';
import { refreshRecurring } from '../geld/recurring';

/**
 * Alert engine (architecture, data flow 8). Runs after webhooks (debounced) and every hour.
 * Each situation has a dedupe key, so an alert appears once; when the situation is over it is resolved.
 * Phase 3: in the app only. External channels (e-mail, push) follow in phase 4.
 */

export type AlertKind = 'import_failed' | 'backup_failed' | 'consent_expiring' | 'manual_stale' | 'budget' | 'review_old' | 'tegoed' | 'vaste_last';

export const ALERT_KINDS: { kind: AlertKind; label: string; help: string; threshold: number | null; unit: string | null }[] = [
  { kind: 'import_failed', label: 'Import mislukt', help: 'Na de dagelijkse import', threshold: null, unit: null },
  { kind: 'backup_failed', label: 'Back-up mislukt of verouderd', help: 'Melding van de planner als een back-up mislukt (de back-up van Marc OS meldt zichzelf)', threshold: 3, unit: 'dagen zonder geslaagde back-up' },
  { kind: 'consent_expiring', label: 'Bankkoppeling verloopt', help: 'Toestemming PSD2 loopt af', threshold: 21, unit: 'dagen vooraf' },
  { kind: 'manual_stale', label: 'Handmatige bank niet bijgewerkt', help: 'Bank zonder koppeling (NN) zonder recente upload', threshold: 30, unit: 'dagen' },
  { kind: 'budget', label: 'Budget bereikt', help: 'Per budget, één keer per drempel per maand', threshold: 80, unit: '% (en 100%)' },
  { kind: 'review_old', label: 'Wachtrij blijft liggen', help: 'Oudste item in Beoordelen', threshold: 14, unit: 'dagen' },
  { kind: 'tegoed', label: 'Tegoed verloopt', help: 'Cadeaukaart of tegoed met saldo', threshold: 30, unit: 'dagen vooraf' },
  { kind: 'vaste_last', label: 'Nieuwe vaste last gevonden', help: 'Terugkerende betaling om te bevestigen', threshold: null, unit: null },
];

export interface AlertRuleView {
  kind: AlertKind;
  enabled: boolean;
  threshold: number | null;
}

export async function alertRules(ctx: AppContext): Promise<Record<AlertKind, AlertRuleView>> {
  const rows = await ctx.db.prepare('SELECT kind, enabled, threshold FROM alert_rule').all() as { kind: AlertKind; enabled: number; threshold: number | null }[];
  const out = {} as Record<AlertKind, AlertRuleView>;
  for (const k of ALERT_KINDS) {
    const r = rows.find((x) => x.kind === k.kind);
    out[k.kind] = { kind: k.kind, enabled: r ? r.enabled === 1 : true, threshold: r?.threshold ?? k.threshold };
  }
  return out;
}

interface Found {
  kind: AlertKind;
  key: string;
  level: 'info' | 'warn' | 'bad';
  title: string;
  body: string;
  link: string;
}

const eur = (c: number) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(c / 100);
const nlDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Checks every rule and returns the situations that should have an alert right now. */
export async function detect(ctx: AppContext): Promise<{ found: Found[]; checked: Set<AlertKind> }> {
  const rules = await alertRules(ctx);
  const found: Found[] = [];
  const checked = new Set<AlertKind>();
  const now = ctx.now();

  // 1. Import failed (from the ops scheduler's status file).
  if (rules.import_failed.enabled) {
    const job = readOpsStatus(ctx)?.import as OpsJob | undefined;
    if (job !== undefined) checked.add('import_failed');
    if (job?.last_error) {
      const errDate = job.last_error.slice(0, 10);
      const okAfter = job.last_success && job.last_success >= errDate;
      if (!okAfter) {
        const consent = /consent expired|link the bank again/i.test(job.last_error);
        found.push({
          kind: 'import_failed',
          key: `import:${job.last_error.slice(0, 19)}`,
          level: 'bad',
          title: consent ? 'Import mislukt: bankkoppeling verlopen' : 'Import mislukt',
          body: consent ? 'De toestemming bij een bank is verlopen. Vernieuw de koppeling.' : `De dagelijkse import gaf een fout (${job.last_error.slice(0, 160)}). De planner probeert het elk uur opnieuw.`,
          link: '/bankkoppelingen',
        });
      }
    }
  }

  // 1b. Backups: local backup, the copy outside the Mac, and the restore test.
  if (rules.backup_failed.enabled) {
    const status = readOpsStatus(ctx);
    if (status) checked.add('backup_failed');
    const today = now.toISOString().slice(0, 10);
    const daysSince = (d: string | null) => (d ? Math.floor((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d.slice(0, 10)}T12:00:00Z`)) / 86_400_000) : Infinity);
    const maxDays = rules.backup_failed.threshold ?? 3;
    const jobs: [string, string][] = [
      ['backup', 'Back-up'],
      ['offsite', 'Back-up buiten de Mac'],
      ['restore-test', 'Hersteltest'],
    ];
    for (const [name, label] of jobs) {
      const job = status?.[name] as OpsJob | undefined;
      if (!job) continue;
      if (job.last_error && !(job.last_success && job.last_success >= job.last_error.slice(0, 10))) {
        found.push({ kind: 'backup_failed', key: `${name}:${job.last_error.slice(0, 19)}`, level: 'bad', title: `${label} mislukt`, body: `${job.last_error.slice(0, 160)}. De planner probeert het elk uur opnieuw.`, link: '/' });
      } else if (name === 'offsite' && /not configured/i.test(job.last_message ?? '')) {
        found.push({ kind: 'backup_failed', key: 'offsite:not-configured', level: 'warn', title: 'Back-up buiten de Mac niet ingesteld', body: 'De back-up staat alleen op de Mac. Zet de cloud-opslag aan volgens het runbook (fase 3, deel 5).', link: '/' });
      } else if (name !== 'restore-test' && job.last_success && daysSince(job.last_success) > maxDays) {
        found.push({ kind: 'backup_failed', key: `${name}:stale:${job.last_success}`, level: 'warn', title: `${label} al ${daysSince(job.last_success)} dagen niet gelukt`, body: `Laatst gelukt op ${nlDate(job.last_success)}. Staat de Mac lang uit, of draait de ops-container niet?`, link: '/' });
      }
    }
  }

  // 2 + 3. Bank links: consent ending, manual banks not updated.
  if (rules.consent_expiring.enabled || rules.manual_stale.enabled) {
    await refreshConsents(ctx).catch(() => undefined);
    const conns = await listConnections(ctx);
    if (rules.consent_expiring.enabled) {
      checked.add('consent_expiring');
      for (const c of conns.filter((x) => x.method === 'psd2' && x.daysLeft !== null)) {
        if (c.daysLeft! <= (rules.consent_expiring.threshold ?? 21)) {
          found.push({
            kind: 'consent_expiring',
            key: `consent:${c.configFile}:${c.validUntil}`,
            level: c.daysLeft! <= 3 ? 'bad' : 'warn',
            title: c.daysLeft! < 0 ? `Koppeling ${c.bank} is verlopen` : `Koppeling ${c.bank} verloopt over ${c.daysLeft} ${c.daysLeft === 1 ? 'dag' : 'dagen'}`,
            body: `De toestemming loopt tot ${nlDate(c.validUntil!)}. Vernieuwen duurt een minuut: inloggen bij de bank en terug.`,
            link: '/bankkoppelingen',
          });
        }
      }
    }
    if (rules.manual_stale.enabled) {
      checked.add('manual_stale');
      const days = rules.manual_stale.threshold ?? 30;
      for (const c of conns.filter((x) => x.method === 'handmatig')) {
        const last = [c.lastUpload?.slice(0, 10), c.lastTransaction].filter(Boolean).sort().at(-1) ?? null;
        const age = last ? Math.floor((now.getTime() - new Date(`${last}T12:00:00Z`).getTime()) / 86_400_000) : Infinity;
        if (age > days) {
          found.push({
            kind: 'manual_stale',
            key: `manual:${c.configFile}:${last ?? 'nooit'}`,
            level: 'info',
            title: `${c.bank} nog niet bijgewerkt`,
            body: last ? `De laatste gegevens zijn van ${nlDate(last)}. Download een export (CAMT.053 of CSV) en upload hem.` : 'Er is nog geen export geüpload. Download een CAMT.053- of CSV-bestand en upload het.',
            link: '/bankkoppelingen',
          });
        }
      }
    }
  }

  // 4. Budgets at 80% and 100% (once per threshold per month).
  if (rules.budget.enabled) {
    checked.add('budget');
    const m = await budgetMonth(ctx);
    const warnAt = rules.budget.threshold ?? 80;
    for (const b of m.budgets) {
      if (!b.limitCents || b.pct === null) continue;
      const left = m.days - m.day;
      if (b.pct >= 100 && b.spentCents > b.limitCents) {
        found.push({
          kind: 'budget',
          key: `budget100:${b.id}:${m.month}`,
          level: 'warn',
          title: `Budget ${b.name} op`,
          body: `${eur(b.spentCents)} van ${eur(b.limitCents)} besteed${left > 0 ? `, nog ${left} dagen te gaan` : ''}.`,
          link: '/budgetten',
        });
      } else if (b.pct >= warnAt && !b.fixed) {
        found.push({
          kind: 'budget',
          key: `budget${warnAt}:${b.id}:${m.month}`,
          level: 'warn',
          title: `Budget ${b.name} op ${warnAt}%`,
          body: `${eur(b.spentCents)} van ${eur(b.limitCents)} besteed${left > 0 ? `, nog ${left} dagen te gaan` : ''}.${b.forecastCents > b.limitCents ? ` Bij dit tempo kom je rond ${eur(b.forecastCents)} uit.` : ''}`,
          link: '/budgetten',
        });
      }
    }
  }

  // 5. Review queue: items older than N days.
  if (rules.review_old.enabled) {
    checked.add('review_old');
    const days = rules.review_old.threshold ?? 14;
    const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
    const old = await ctx.db
      .prepare(`SELECT MIN(id) AS first, COUNT(DISTINCT journal_id) AS n FROM review_item WHERE status = 'open' AND created_at < ?`)
      .get(cutoff) as { first: number | null; n: number };
    if (old.n > 0) {
      found.push({
        kind: 'review_old',
        key: `review:${old.first}`,
        level: 'info',
        title: `Beoordeelwachtrij: ${old.n} ${old.n === 1 ? 'transactie' : 'transacties'} ouder dan ${days} dagen`,
        body: 'Deze wachten nog op een categorie of een besluit voor de aangifte.',
        link: '/beoordelen',
      });
    }
  }
  // 6. Credits that expire soon with money on them.
  if (rules.tegoed?.enabled) {
    checked.add('tegoed');
    const within = rules.tegoed.threshold ?? 30;
    for (const c of await listCredits(ctx)) {
      if (c.closed || c.balanceCents <= 0 || c.daysLeft === null || c.daysLeft > within || c.daysLeft < 0) continue;
      found.push({ kind: 'tegoed', key: `tegoed:${c.accountId}:${c.expires}`, level: 'warn', title: `Tegoed ${c.issuer} verloopt over ${c.daysLeft} ${c.daysLeft === 1 ? 'dag' : 'dagen'}`, body: `Er staat nog ${eur(c.balanceCents)} op.`, link: '/tegoeden' });
    }
  }

  // 7. New fixed charges to confirm.
  if (rules.vaste_last?.enabled) {
    checked.add('vaste_last');
    const open = (await refreshRecurring(ctx)).filter((r) => r.status === 'voorstel');
    if (open.length) found.push({ kind: 'vaste_last', key: `vaste_last:${open.map((r) => r.key).sort().join(',').length}:${open.length}`, level: 'info', title: `${open.length} mogelijke vaste ${open.length === 1 ? 'last' : 'lasten'} om te bevestigen`, body: 'Bevestigde vaste lasten tellen mee in de prognose van je budgetten.', link: '/vaste-lasten' });
  }
  return { found, checked };
}

/** Marc OS: nieuwe meldingen ook als pushmelding (gezet door src/lib/hb/server.ts). */
type Notifier = (a: { kind: string; level: string; title: string; body: string | null; link: string | null }) => Promise<unknown>;
let notifier: Notifier | null = null;
export function setAlertNotifier(fn: Notifier | null): void {
  notifier = fn;
}

/** Stores new alerts and resolves the ones whose situation is over. Returns the number of new alerts. */
export async function runAlerts(ctx: AppContext): Promise<{ created: number; resolved: number }> {
  const { found, checked } = await detect(ctx);
  let created = 0;
  for (const f of found) {
    const r = await ctx.db
      .prepare(`INSERT INTO alert (kind, dedupe_key, level, title, body, link) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(dedupe_key) DO NOTHING`)
      .run(f.kind, f.key, f.level, f.title, f.body, f.link);
    created += Number(r.changes);
    // Elke nieuwe melding ook als push (aan/uit per soort hier, en voor heel Geld privé op Instellingen, Pushmeldingen)
    if (r.changes && notifier) await notifier({ kind: f.kind, level: f.level, title: f.title, body: f.body ?? null, link: f.link ?? null }).catch(() => undefined);
  }
  const keys = new Set(found.map((f) => f.key));
  let resolved = 0;
  const open = await ctx.db.prepare(`SELECT id, kind, dedupe_key FROM alert WHERE resolved_at IS NULL`).all() as { id: number; kind: AlertKind; dedupe_key: string }[];
  for (const a of open) {
    // Only resolve kinds that were actually checked this round (a failing check is no all-clear).
    if (checked.has(a.kind) && !keys.has(a.dedupe_key)) {
      await ctx.db.prepare(`UPDATE alert SET resolved_at = datetime('now') WHERE id = ?`).run(a.id);
      resolved++;
    }
  }
  return { created, resolved };
}

// --- scheduling -------------------------------------------------------------------------

let timer: NodeJS.Timeout | null = null;
let running: Promise<unknown> | null = null;

function runSafely(ctx: AppContext, log: (msg: string, err: unknown) => void) {
  if (running) return running;
  running = runAlerts(ctx)
    .catch((err) => log('alert check failed', err))
    .finally(() => {
      running = null;
    });
  return running;
}

/** After a webhook: check once things have settled (an import brings many webhooks at once). */
export function alertsSoon(ctx: AppContext, log: (msg: string, err: unknown) => void, delayMs = 60_000) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runSafely(ctx, log);
  }, delayMs);
  timer.unref();
}

export function scheduleAlerts(ctx: AppContext, log: (msg: string, err: unknown) => void) {
  setTimeout(() => void runSafely(ctx, log), 30_000).unref();
  setInterval(() => void runSafely(ctx, log), 60 * 60_000).unref();
}
