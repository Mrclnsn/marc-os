import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Notice, PageHead } from '../../components/Shell';
import { errorText, put } from '../../lib/api';
import type { YearOverview } from '../../lib/types';
import { useYears } from './common';

const date = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

const GROUPS: { state: YearOverview['state']; title: string; empty?: string }[] = [
  { state: 'klaar', title: 'Klaar om te doen', empty: 'Geen open jaren: alles is ingediend.' },
  { state: 'loopt', title: 'Loopt nog' },
  { state: 'ingediend', title: 'Ingediend' },
];

/** /aangifte: which belastingjaar is ready, which is still running and which is filed. Click a year to go on. */
export function Jaren() {
  const years = useYears();
  if (years.isPending) return <div className="spinner">Laden…</div>;
  if (years.isError) return <Notice kind="bad">Kon de belastingjaren niet laden.</Notice>;
  const all = years.data.overview;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="stack">
      <PageHead kicker="Inkomstenbelasting" title="Aangifte" />
      {GROUPS.map((g) => {
        const rows = all.filter((y) => y.state === g.state);
        if (!rows.length && !g.empty) return null;
        return (
          <section key={g.state} className="stack" style={{ gap: 10 }}>
            <h2 className="flabel">{g.title}</h2>
            {!rows.length && <span className="label">{g.empty}</span>}
            <div className="grid2">
              {rows.map((y) => (
                <YearCard key={y.year} y={y} today={today} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function YearCard({ y, today }: { y: YearOverview; today: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Snel markeren zonder het rapport: ook voor een aangifte die buiten Marc OS om is gedaan. */
  const setStatus = async (status: 'open' | 'ingediend') => {
    setBusy(true);
    setError(null);
    try {
      await put(`/api/hb/ib/${y.year}/status`, { status });
      await Promise.all([qc.invalidateQueries({ queryKey: ['ib-years'] }), qc.invalidateQueries({ queryKey: ['ib-inputs', y.year] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const to = y.state === 'ingediend' ? `/aangifte/${y.year}/rapport` : `/aangifte/${y.year}/voorinvullen`;
  const late = y.state === 'klaar' && today > y.deadline;
  let pill: React.ReactNode;
  let line: string;
  if (y.state === 'ingediend') {
    pill = <span className="pill ok">Ingediend</span>;
    line = y.updatedAt ? `Gemarkeerd op ${date(y.updatedAt)}` : 'Ingediend';
  } else if (y.state === 'klaar') {
    pill = <span className="pill warn">Te doen</span>;
    line = late ? `Termijn was ${date(y.deadline)}; met uitstel later.` : `Uiterlijk ${date(y.deadline)}`;
  } else {
    pill = <span className="pill open">Loopt nog</span>;
    line = `Aangifte kan vanaf ${date(y.opensOn)}; voorbereiden kan al.`;
  }
  return (
    <div className="card outlined year-card">
      <Link to={to} aria-label={`Aangifte ${y.year}`} style={{ color: 'inherit', textDecoration: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="card-head">
          <h2>{y.year}</h2>
          {pill}
        </div>
        <span>{line}</span>
        <span className="label">
          {y.started ? `${y.documents} ${y.documents === 1 ? 'document' : 'documenten'}${y.lastReportId ? ' · rapport gemaakt' : ''}` : 'Nog niet begonnen'}
        </span>
      </Link>
      {y.state === 'klaar' && (
        <div className="row-actions">
          <button className="btn sm ghost" type="button" disabled={busy} onClick={() => setStatus('ingediend')} title="Al gedaan buiten Marc OS om; telt niet meer als te doen">
            Elders ingediend
          </button>
        </div>
      )}
      {y.state === 'ingediend' && (
        <div className="row-actions">
          <button className="btn sm ghost" type="button" disabled={busy} onClick={() => setStatus('open')}>
            Weer op open zetten
          </button>
        </div>
      )}
      {error && <Notice kind="bad">{error}</Notice>}
    </div>
  );
}
