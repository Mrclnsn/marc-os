import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Icon } from '../components/Icons';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, post, put } from '../lib/api';

export interface AlertItem {
  id: number;
  kind: string;
  level: 'info' | 'warn' | 'bad';
  title: string;
  body: string | null;
  link: string | null;
  created_at: string;
  read_at: string | null;
  resolved_at: string | null;
}
interface AlertRule {
  kind: string;
  label: string;
  help: string;
  threshold: number | null;
  unit: string | null;
  enabled: boolean;
}

export const when = (sqlite: string) =>
  new Date(`${sqlite.replace(' ', 'T')}Z`).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const CTA: Record<string, string> = { '/budgetten': 'Naar Budgetten', '/bankkoppelingen': 'Naar Bankkoppelingen', '/beoordelen': 'Naar Beoordelen' };

export function Meldingen() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['alerts', filter], queryFn: () => get<{ items: AlertItem[]; unread: number; rules: AlertRule[] }>(`/api/hb/alerts?filter=${filter}`) });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['alerts'] }), qc.invalidateQueries({ queryKey: ['alert-count'] })]);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <PageHead kicker="Na elke import en elke nieuwe transactie gecontroleerd" title="Meldingen">
        <div className="seg" role="group" aria-label="Filter">
          <button type="button" className={filter === 'all' ? 'on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            Alle
          </button>
          <button type="button" className={filter === 'unread' ? 'on' : ''} aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>
            Ongelezen · {q.data?.unread ?? 0}
          </button>
        </div>
        <button className="btn ghost" type="button" onClick={() => act(() => post('/api/hb/alerts/check'))}>
          Nu controleren
        </button>
        <button className="btn ghost" type="button" onClick={() => act(() => post('/api/hb/alerts/read-all'))} disabled={!q.data?.unread}>
          Alles gelezen
        </button>
      </PageHead>

      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}

      <section className="card" style={{ padding: 0, gap: 0 }} aria-label="Meldingen">
        {q.isPending && <div className="spinner" style={{ padding: 20 }}>Laden…</div>}
        {q.data?.items.length === 0 && <div className="empty" style={{ padding: 20 }}>{filter === 'unread' ? 'Geen ongelezen meldingen.' : 'Nog geen meldingen. Alles in orde.'}</div>}
        {q.data?.items.map((a) => {
          const unread = !a.read_at && !a.resolved_at;
          return (
            <article key={a.id} className={`al ${unread ? 'unread' : ''} ${a.resolved_at ? 'resolved' : ''}`}>
              <span className={`ic ${a.resolved_at ? 'ok' : a.level}`} aria-hidden="true">
                <Icon name={a.resolved_at ? 'check' : a.link === '/budgetten' ? 'budgetten' : a.link === '/bankkoppelingen' ? 'bank' : a.link === '/beoordelen' ? 'beoordelen' : 'meldingen'} />
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <b style={{ color: 'var(--nacht)', fontSize: 16 }}>{a.title}</b>
                  {unread && <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--nacht)' }}>● Nieuw</span>}
                  {a.resolved_at && <span className="label">Opgelost</span>}
                </div>
                {a.body && <span style={{ fontSize: 14 }}>{a.body}</span>}
                <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                  {a.link && !a.resolved_at && (
                    <Link to={a.link} style={{ fontSize: 14, fontWeight: 700 }} onClick={() => unread && void post(`/api/hb/alerts/${a.id}/read`).then(refresh)}>
                      {CTA[a.link] ?? 'Bekijken'}
                    </Link>
                  )}
                  <span className="label">{when(a.created_at)}</span>
                </div>
              </div>
              {unread ? (
                <button className="btn ghost sm" type="button" onClick={() => act(() => post(`/api/hb/alerts/${a.id}/read`))}>
                  Gelezen
                </button>
              ) : (
                <span />
              )}
            </article>
          );
        })}
      </section>

      <section className="card">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2>Instellingen per soort melding</h2>
          <span className="label">E-mail en push volgen in fase 4; die berichten bevatten nooit bedragen of namen van tegenpartijen.</span>
        </div>
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 680 }}>
            <thead>
              <tr>
                <th scope="col">Soort</th>
                <th scope="col">Drempel</th>
                <th scope="col">Aan</th>
                <th scope="col">In de app</th>
                <th scope="col">E-mail</th>
                <th scope="col">Push</th>
              </tr>
            </thead>
            <tbody>
              {q.data?.rules.map((r) => (
                <tr key={r.kind}>
                  <td>
                    <b style={{ color: 'var(--nacht)' }}>{r.label}</b>
                    <br />
                    <span className="label">{r.help}</span>
                  </td>
                  <td>
                    {r.threshold === null ? (
                      <span className="label">—</span>
                    ) : (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <input
                          className="ctl sm num"
                          type="number"
                          min={1}
                          max={365}
                          defaultValue={r.threshold}
                          style={{ width: 80 }}
                          aria-label={`Drempel ${r.label}`}
                          onBlur={(e) => {
                            const v = Number(e.target.value);
                            if (v >= 1 && v !== r.threshold) void act(() => put(`/api/hb/alerts/rules/${r.kind}`, { threshold: v }));
                          }}
                        />
                        <span className="label">{r.unit}</span>
                      </label>
                    )}
                  </td>
                  <td>
                    <label className="check" style={{ minHeight: 0 }}>
                      <input type="checkbox" checked={r.enabled} aria-label={`${r.label} aan`} onChange={(e) => act(() => put(`/api/hb/alerts/rules/${r.kind}`, { enabled: e.target.checked }))} />
                    </label>
                  </td>
                  <td>
                    <input type="checkbox" checked disabled aria-label="In de app" style={{ width: 20, height: 20 }} />
                  </td>
                  <td>
                    <input type="checkbox" disabled aria-label="E-mail (fase 4)" style={{ width: 20, height: 20 }} />
                  </td>
                  <td>
                    <input type="checkbox" disabled aria-label="Push (fase 4)" style={{ width: 20, height: 20 }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
