import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AangifteTile } from '../components/AangifteTile';
import { Icon } from '../components/Icons';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get } from '../lib/api';
import { capitalize, monthName, shortDate, useIsPhone, useMeta } from '../lib/hooks';
import { areAmountsHidden, formatCents, formatEuro } from '../lib/money';
import type { BudgetView } from './Budgetten';
import type { AlertItem } from './Meldingen';
import { when } from './Meldingen';
import { AccountBalances } from './Rekeningen';
import { PhoneOverzicht } from './Telefoon';

interface Overview {
  month: string;
  day: number;
  days: number;
  netWorth: { cents: number; accounts: number; liabilitiesCents: number };
  income: { cents: number; topSource: { name: string; cents: number } | null };
  spent: { cents: number };
  categories: { category: string | null; cents: number }[];
  balances: { id: string; name: string; role: string | null; points: { date: string; cents: number }[] }[];
  months: { month: string; incomeCents: number; spentCents: number }[];
  budgets: BudgetView[];
}

interface JobStatus {
  last_success: string | null;
  last_error: string | null;
  last_message?: string | null;
  last_try?: string | null;
}
interface StatusResponse {
  firefly: { ok: boolean; version?: string; error?: string };
  webhook: { configured: boolean; id: string | null; lastEvent: { received_at: string; trigger: string; error: string | null } | null };
  ops: ({ updated: string } & Record<string, JobStatus | string>) | null;
}

const today = () => capitalize(new Date().toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
const day = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }) : '—');

function months(meta: { ledgerStart: string; today: string } | undefined): string[] {
  if (!meta) return [];
  const out: string[] = [];
  let ym = meta.today.slice(0, 7);
  while (ym >= meta.ledgerStart.slice(0, 7)) {
    out.push(ym);
    const [y, m] = ym.split('-').map(Number) as [number, number];
    ym = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  }
  return out;
}

export function Overzicht() {
  return useIsPhone() ? <PhoneOverzicht /> : <DesktopOverzicht />;
}

function DesktopOverzicht() {
  const meta = useMeta();
  const [month, setMonth] = useState<string | null>(null);
  const opts = months(meta.data);
  const ym = month ?? opts[0] ?? '';
  const ov = useQuery({ queryKey: ['overview', ym], queryFn: () => get<Overview>(`/api/hb/reports/overview?month=${ym}`), enabled: Boolean(ym) });
  const review = useQuery({ queryKey: ['review-count'], queryFn: () => get<{ open: number }>('/api/hb/review/count') });
  const alerts = useQuery({ queryKey: ['alerts', 'all'], queryFn: () => get<{ items: AlertItem[]; unread: number }>('/api/hb/alerts?filter=all') });
  const status = useQuery({ queryKey: ['status'], queryFn: () => get<StatusResponse>('/api/hb/status'), refetchInterval: 60_000 });
  const d = ov.data;
  const imp = status.data?.ops?.import as JobStatus | undefined;
  const mLabel = ym ? monthName(ym) : '';

  return (
    <>
      <PageHead kicker={today()} title="Overzicht">
        <label className="label" htmlFor="maand">
          Periode
        </label>
        <select id="maand" className="ctl strong" value={ym} onChange={(e) => setMonth(e.target.value)}>
          {opts.map((o) => (
            <option key={o} value={o}>
              {capitalize(monthName(o))}
            </option>
          ))}
        </select>
      </PageHead>

      {ov.isError && <Notice kind="bad">{errorText(ov.error)}</Notice>}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }} aria-label="Kerncijfers">
        <Link className="card dark" to="/rekeningen" style={{ gap: 8, textDecoration: 'none' }}>
          <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Vermogen (rekeningen)</span>
          <span className="num" style={{ fontSize: 34, fontWeight: 700, lineHeight: 1 }}>
            {d ? formatCents(d.netWorth.cents) : '…'}
          </span>
          <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>{d ? `${d.netWorth.accounts} rekeningen${d.netWorth.liabilitiesCents ? ' min schulden' : ''} · stand nu` : ''}</span>
        </Link>
        <div className="card" style={{ gap: 8 }}>
          <span className="label">Inkomsten {mLabel}</span>
          <span className="num bignum" style={{ fontSize: 34, lineHeight: 1 }}>
            {d ? formatCents(d.income.cents) : '…'}
          </span>
          <span className="label">{d?.income.topSource && d.income.topSource.cents < d.income.cents ? `waarvan ${formatCents(d.income.topSource.cents)} van ${d.income.topSource.name}` : d?.income.topSource ? `van ${d.income.topSource.name}` : ''}</span>
        </div>
        <div className="card" style={{ gap: 8 }}>
          <span className="label">Uitgaven {mLabel}</span>
          <span className="num bignum" style={{ fontSize: 34, lineHeight: 1 }}>
            {d ? formatCents(d.spent.cents) : '…'}
          </span>
          <span className="label">{d && d.day < d.days ? `t/m vandaag · ${d.day} van ${d.days} dagen` : 'hele maand'}</span>
        </div>
        <Link className="card outlined" to="/beoordelen" style={{ gap: 8, textDecoration: 'none' }}>
          <span className="label">Te beoordelen</span>
          <span className="num bignum" style={{ fontSize: 34, lineHeight: 1 }}>
            {review.data?.open ?? '…'}
          </span>
          <span style={{ fontSize: 13, color: 'var(--nacht)', fontWeight: 700 }}>Naar de wachtrij →</span>
        </Link>
      </section>

      <AangifteTile />

      <section className="row">
        <div className="card" style={{ flex: '2 1 320px' }}>
          <div className="card-head">
            <h2>Saldo per rekening</h2>
            <Link to="/rekeningen" style={{ fontSize: 14 }}>
              Rekeningen
            </Link>
          </div>
          <AccountBalances />
        </div>
        <div className="card" style={{ flex: '3 1 460px' }}>
          <h2>Saldoverloop rekeningen</h2>
          {d && <BalanceChart series={d.balances} />}
        </div>
      </section>

      <section className="row">
        <div className="card" style={{ flex: '3 1 460px' }}>
          <div className="card-head">
            <h2>Uitgaven per categorie</h2>
            <Link to="/transacties" style={{ fontSize: 14 }}>
              Alle transacties
            </Link>
          </div>
          {d && d.categories.length === 0 && <p className="empty">Nog geen uitgaven deze maand.</p>}
          {d && d.categories.length > 0 && <CategoryBars rows={d.categories} />}
        </div>
        <div className="card" style={{ flex: '2 1 320px' }}>
          <div className="card-head">
            <h2>Budget versus werkelijk</h2>
            <Link to="/budgetten" style={{ fontSize: 14 }}>
              Budgetten
            </Link>
          </div>
          {d && d.budgets.length === 0 && <p className="empty">Nog geen budgetten met een limiet.</p>}
          <div className="stack" style={{ gap: 18 }}>
            {d?.budgets.map((b) => {
              const warn = (b.pct ?? 0) >= 80 && !b.fixed;
              return (
                <div key={b.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{b.name}</span>
                    <span className={`num ${warn ? 'warn' : ''}`} style={{ fontWeight: warn ? 700 : 400 }}>
                      {b.pct}%
                    </span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${Math.min(100, b.pct ?? 0)}%`, background: warn ? 'var(--warn)' : undefined }} />
                  </div>
                  <span className="label num">
                    {formatCents(b.spentCents)} van {formatCents(b.limitCents ?? 0)}
                    {!b.fixed && b.forecastCents > (b.limitCents ?? 0) ? ` · prognose ${formatEuro(Math.round(b.forecastCents / 100))}` : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="row">
        <div className="card" style={{ flex: '2 1 320px' }}>
          <div className="card-head">
            <h2>Meldingen</h2>
            <Link to="/meldingen" style={{ fontSize: 14 }}>
              Alle meldingen
            </Link>
          </div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
            {alerts.data?.items.filter((a) => !a.resolved_at).slice(0, 3).map((a) => (
              <li key={a.id} style={{ display: 'flex', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--parel)' }}>
                <i style={{ width: 8, height: 8, borderRadius: 4, background: a.level === 'info' ? 'var(--nacht)' : a.level === 'bad' ? 'var(--bad)' : 'var(--warn)', marginTop: 7, flex: 'none' }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b>{a.title}</b>
                  <span className="label">{when(a.created_at)}</span>
                </div>
              </li>
            ))}
            {alerts.data && alerts.data.items.filter((a) => !a.resolved_at).length === 0 && <li className="empty">Geen openstaande meldingen.</li>}
          </ul>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', background: 'var(--parel)', borderRadius: 6, fontSize: 14 }}>
            <Icon name={imp?.last_error && (!imp.last_success || imp.last_success < imp.last_error.slice(0, 10)) ? 'alert' : 'check'} size={18} strokeWidth={2} />
            <span>
              {!imp
                ? 'Nog geen status van de dagelijkse import.'
                : imp.last_error && (!imp.last_success || imp.last_success < imp.last_error.slice(0, 10))
                  ? `Import mislukt: ${imp.last_error}`
                  : `Import ${day(imp.last_try ?? imp.last_success)}${imp.last_message ? ` · ${imp.last_message.replace(/^new transactions: (-?\d+).*/, '$1 nieuwe transacties')}` : ''}`}
            </span>
          </div>
        </div>
        {d && (
        <section className="card" style={{ flex: '3 1 560px', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 24 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 260px' }}>
            <h2>Inkomsten en uitgaven per maand</h2>
            <span className="label">{d.months.length < 2 ? 'Het huishoudboekje loopt vanaf 1 oktober 2026. Vergelijkingen per maand verschijnen vanaf november.' : `De laatste ${d.months.length} maanden.`}</span>
          </div>
          <MonthBars months={d.months} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <i style={{ width: 12, height: 12, background: 'var(--nacht)', display: 'inline-block' }} />
              Inkomsten <b className="num">{formatEuro(Math.round(d.income.cents / 100))}</b>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <i style={{ width: 12, height: 12, background: 'var(--steen)', display: 'inline-block' }} />
              Uitgaven <b className="num">{formatEuro(Math.round(d.spent.cents / 100))}</b>
            </span>
            <span className="label">
              Over: <b className="num" style={{ color: 'var(--nacht)' }}>{formatEuro(Math.round((d.income.cents - d.spent.cents) / 100))}</b>
            </span>
          </div>
        </section>
        )}
      </section>

      <SystemStatus s={status.data} />
    </>
  );
}

function CategoryBars({ rows }: { rows: { category: string | null; cents: number }[] }) {
  const max = Math.max(...rows.map((r) => r.cents));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 160px) minmax(0, 1fr) 96px', gap: '12px 14px', alignItems: 'center' }}>
      {rows.map((r) => (
        <CatRow key={r.category ?? '_'} r={r} pct={(r.cents / max) * 100} />
      ))}
    </div>
  );
}

function CatRow({ r, pct }: { r: { category: string | null; cents: number }; pct: number }) {
  const none = r.category === null;
  return (
    <>
      {none ? (
        <Link to="/beoordelen" style={{ fontWeight: 700 }}>
          Zonder categorie
        </Link>
      ) : (
        <Link to={`/transacties?categorie=${encodeURIComponent(r.category!)}`} style={{ color: 'inherit', textDecoration: 'none' }}>
          {r.category}
        </Link>
      )}
      <div className="bar">
        <i style={{ width: `${Math.max(1, pct)}%`, background: none ? 'repeating-linear-gradient(135deg, var(--steen) 0 4px, var(--lijn) 4px 8px)' : undefined }} />
      </div>
      <span className="num" style={{ textAlign: 'right' }}>
        {formatCents(r.cents)}
      </span>
    </>
  );
}

/** Balance per own account through the month (solid, dashed, dotted lines; no colour needed to tell them apart). */
/** Width of an element in CSS pixels, so charts draw at real size (text stays 12px on wide screens). */
function useWidth(fallback: number): [(el: HTMLDivElement | null) => void, number] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

export function BalanceChart({ series }: { series: Overview['balances'] }) {
  const [box, measured] = useWidth(640);
  const W = measured;
  const H = 240;
  const L = 44;
  const R = 20;
  const T = 20;
  const B = 30;
  const all = series.flatMap((s) => s.points.map((p) => p.cents));
  if (!all.length) return <p className="empty">Nog geen saldi.</p>;
  const n = series[0]!.points.length;
  const maxV = Math.max(0, ...all);
  const minV = Math.min(0, ...all);
  const step = niceStep((maxV - minV) / 4 / 100) * 100;
  const top = Math.ceil(maxV / step) * step || step;
  const bottom = Math.floor(minV / step) * step;
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + ((top - v) / (top - bottom || 1)) * (H - T - B);
  const ticks: number[] = [];
  for (let v = bottom; v <= top + 1; v += step) ticks.push(v);
  const dashes = ['', '6 4', '2 4', '10 3 2 3'];
  const greys = ['var(--nacht)', 'var(--label)', 'var(--nacht)', 'var(--label)'];
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(4, Math.floor(W / 140))));
  const desc = series.map((s) => `${s.name}: van ${formatEuro(Math.round(s.points[0]!.cents / 100))} naar ${formatEuro(Math.round(s.points.at(-1)!.cents / 100))}`).join('; ');
  return (
    <>
      <div style={{ display: 'flex', gap: 16, fontSize: 13, flexWrap: 'wrap' }}>
        {series.map((s, i) => (
          <span key={s.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <svg width="22" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="22" y2="3" stroke={greys[i % 4]} strokeWidth="3" strokeDasharray={dashes[i % 4]} />
            </svg>
            {s.name}
          </span>
        ))}
      </div>
      <div ref={box} style={{ width: '100%' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block', maxWidth: '100%', height: 'auto' }} role="img" aria-label={`Saldoverloop. ${desc}`}>
        <g stroke="var(--lijn)" strokeWidth="1">
          {ticks.map((v) => (
            <line key={v} x1={L} y1={y(v)} x2={W - R} y2={y(v)} />
          ))}
        </g>
        <line x1={L} y1={y(0)} x2={W - R} y2={y(0)} stroke="var(--grafiet)" strokeWidth="1" />
        <g fill="var(--label)" fontSize="12" fontFamily="Calibri, Carlito, sans-serif">
          {ticks.map((v) => (
            <text key={v} x={L - 8} y={y(v) + 4} textAnchor="end">
              {areAmountsHidden() ? '•••' : Math.abs(v) >= 100000 ? `${Math.round(v / 100000)}k` : Math.round(v / 100)}
            </text>
          ))}
          {series[0]!.points.map((p, i) =>
            i % labelEvery === 0 || i === n - 1 ? (
              <text key={p.date} x={x(i)} y={H - 10} textAnchor="middle">
                {shortDate(p.date)}
              </text>
            ) : null,
          )}
        </g>
        {series.map((s, si) => (
          <polyline key={s.id} fill="none" stroke={greys[si % 4]} strokeWidth="2.5" strokeLinejoin="round" strokeDasharray={dashes[si % 4]} points={s.points.map((p, i) => `${x(i).toFixed(1)},${y(p.cents).toFixed(1)}`).join(' ')} />
        ))}
      </svg>
      </div>
    </>
  );
}

function niceStep(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

function MonthBars({ months }: { months: Overview['months'] }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.incomeCents, m.spentCents]));
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: 110 }} role="img" aria-label={months.map((m) => `${monthName(m.month)}: inkomsten ${formatEuro(Math.round(m.incomeCents / 100))}, uitgaven ${formatEuro(Math.round(m.spentCents / 100))}`).join('; ')}>
      {months.map((m) => (
        <div key={m.month} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 88 }}>
            <div style={{ width: 22, height: Math.max(2, (m.incomeCents / max) * 88), background: 'var(--nacht)', borderRadius: '3px 3px 0 0' }} />
            <div style={{ width: 22, height: Math.max(2, (m.spentCents / max) * 88), background: 'var(--steen)', borderRadius: '3px 3px 0 0' }} />
          </div>
          <span className="label">{monthName(m.month).slice(0, 3)}</span>
        </div>
      ))}
    </div>
  );
}

const JOBS: [string, string][] = [
  ['import', 'Bankimport'],
  ['backup', 'Back-up'],
  ['offsite', 'Back-up buiten de Mac'],
  ['firefly-cron', 'Firefly-cron'],
  ['restore-test', 'Hersteltest'],
];

function SystemStatus({ s }: { s: StatusResponse | undefined }) {
  if (!s) return null;
  return (
    <details className="card">
      <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--nacht)', fontSize: 18 }}>Systeem</summary>
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table className="data" style={{ minWidth: 480 }}>
          <thead>
            <tr>
              <th scope="col">Onderdeel</th>
              <th scope="col">Laatst gelukt</th>
              <th scope="col">Laatste fout</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <b style={{ color: 'var(--nacht)' }}>Firefly III</b>
              </td>
              <td>{s.firefly.ok ? `Bereikbaar · ${s.firefly.version}` : '—'}</td>
              <td className={s.firefly.ok ? '' : 'bad'}>{s.firefly.ok ? '—' : 'Niet bereikbaar'}</td>
            </tr>
            <tr>
              <td>
                <b style={{ color: 'var(--nacht)' }}>Webhook</b>
              </td>
              <td>{s.webhook.lastEvent ? `${when(s.webhook.lastEvent.received_at)} · ${s.webhook.lastEvent.trigger}` : s.webhook.configured ? 'Geregistreerd' : '—'}</td>
              <td className={s.webhook.lastEvent?.error ? 'bad' : ''}>{s.webhook.lastEvent?.error ?? (s.webhook.configured ? '—' : 'Niet geregistreerd')}</td>
            </tr>
            {JOBS.map(([key, label]) => {
              const j = s.ops?.[key] as JobStatus | undefined;
              return (
                <tr key={key}>
                  <td>
                    <b style={{ color: 'var(--nacht)' }}>{label}</b>
                  </td>
                  <td>{day(j?.last_success)}</td>
                  <td className={j?.last_error ? 'bad' : ''}>{j?.last_error ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!s.ops && <span className="label">Geen status van de planner gevonden.</span>}
    </details>
  );
}
