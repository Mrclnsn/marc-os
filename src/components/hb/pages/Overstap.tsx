import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, put } from '../lib/api';

interface OverstapStatus {
  migration: { at: string; source: string } | null;
  parts: { key: string; label: string; before: number | null; now: number; status: 'gelijk' | 'actie' | 'open' }[];
  firefly: { ok: boolean; version?: string; error?: string };
  backup: { name: string; at: string } | null;
  import: { lastSuccess: string | null; lastError: string | null } | null;
  steps: { key: string; title: string; sub: string; doneAt: string | null }[];
}

const nl = (n: number) => n.toLocaleString('nl-NL');
const day = (iso: string) => new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });

/** Overstap (ontwerp 20:42): eerst naast elkaar draaien, dan vergelijken, dan pas het oude uitzetten. */
export function Overstap() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['overstap'], queryFn: () => get<OverstapStatus>('/api/hb/overstap') });
  const [error, setError] = useState<string | null>(null);
  const d = q.data;
  const equal = d?.parts.filter((p) => p.status === 'gelijk').length ?? 0;
  const stepsDone = d?.steps.filter((s) => s.doneAt).length ?? 0;

  const toggle = async (key: string, done: boolean) => {
    setError(null);
    try {
      await put(`/api/hb/overstap/steps/${key}`, { done });
      await qc.invalidateQueries({ queryKey: ['overstap'] });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <PageHead title="Overstap" kicker="Eerst naast elkaar draaien, dan vergelijken, dan pas uitzetten." />
      {q.isError && <Notice kind="bad">{errorText(q.error)}</Notice>}
      {error && <Notice kind="bad">{error}</Notice>}
      {d && (
        <>
          <div className="kpis">
            <div className="kpi">
              <span className="eyebrow-hb">Onderdelen gelijk</span>
              <b>{d.migration ? `${equal} van ${d.parts.length}` : 'Nog niet'}</b>
              <span className="label">{d.migration ? `Overgezet op ${day(d.migration.at)}` : 'Eerst de gegevens overzetten'}</span>
            </div>
            <div className="kpi">
              <span className="eyebrow-hb">Firefly</span>
              <b className={d.firefly.ok ? 'ok' : 'bad'}>{d.firefly.ok ? 'Bereikbaar' : 'Niet bereikbaar'}</b>
              <span className="label">{d.firefly.ok ? `Versie ${d.firefly.version}` : d.firefly.error}</span>
            </div>
            <div className="kpi">
              <span className="eyebrow-hb">Afbouwstappen</span>
              <b>
                {stepsDone} van {d.steps.length}
              </b>
              <span className="label">{stepsDone === d.steps.length ? 'Klaar' : 'Vink af wat gedaan is'}</span>
            </div>
            <div className="kpi">
              <span className="eyebrow-hb">Back-up en import</span>
              <b className={d.backup ? 'ok' : undefined}>{d.backup ? day(d.backup.at) : 'Nog geen'}</b>
              <span className="label">{d.import?.lastError ? `Import: ${d.import.lastError}` : d.import?.lastSuccess ? `Bankimport ${day(d.import.lastSuccess)}` : 'Bankimport nog niet gedraaid'}</span>
            </div>
          </div>

          <div className="cols">
            <section className="card flush">
              <div className="card-head pad">
                <span className="eyebrow-hb">Huishoudboekje naast Marc OS</span>
                <button type="button" className="btn link sm" onClick={() => q.refetch()}>
                  Opnieuw vergelijken
                </button>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Onderdeel</th>
                      <th className="r">Huishoudboekje</th>
                      <th className="r">Marc OS</th>
                      <th className="r">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.parts.map((p) => (
                      <tr key={p.key}>
                        <td>
                          <b>{p.label}</b>
                        </td>
                        <td className="r num">{p.before == null ? '…' : nl(p.before)}</td>
                        <td className="r num">{nl(p.now)}</td>
                        <td className="r">
                          <span className={`pill ${p.status === 'gelijk' ? 'ok' : p.status === 'actie' ? 'bad' : 'open'}`}>{p.status === 'gelijk' ? 'Gelijk' : p.status === 'actie' ? 'Actie' : 'Open'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="label pad">Aantallen regels per onderdeel. Na het overzetten mag er bijkomen, maar niets verdwijnen. Rekeningen, boekingen, categorieën en regels staan in Firefly en verhuizen in één keer mee.</p>
            </section>

            <aside className="stack">
              <section className="card">
                <span className="eyebrow-hb">Afbouwstappen</span>
                <ol className="afbouw">
                  {d.steps.map((s, i) => (
                    <li key={s.key}>
                      <button type="button" className={`ck ${s.doneAt ? 'done' : 'todo'}`} aria-pressed={Boolean(s.doneAt)} aria-label={`${s.title}: ${s.doneAt ? 'gedaan' : 'nog doen'}`} onClick={() => toggle(s.key, !s.doneAt)}>
                        {s.doneAt ? '✓' : i + 1}
                      </button>
                      <div>
                        <b>{s.title}</b>
                        <span className="label">{s.doneAt ? `Gedaan op ${day(s.doneAt)}` : s.sub}</span>
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="label">Terugdraaien kan 30 dagen: de Mac-installatie en de laatste back-up blijven bewaard.</p>
              </section>
              <section className="card">
                <span className="eyebrow-hb">Daarna</span>
                <ul className="plain">
                  <li>Eén plek voor geld: Marc OS</li>
                  <li>Firefly alleen op de VPS, niet publiek</li>
                  <li>Werkplan en projectcontext bijgewerkt</li>
                </ul>
              </section>
            </aside>
          </div>
        </>
      )}
    </>
  );
}
