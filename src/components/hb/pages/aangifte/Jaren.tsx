import { Link } from 'react-router';
import { Notice, PageHead } from '../../components/Shell';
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
    <Link to={to} className="card outlined year-card" aria-label={`Aangifte ${y.year}`}>
      <div className="card-head">
        <h2>{y.year}</h2>
        {pill}
      </div>
      <span>{line}</span>
      <span className="label">
        {y.started ? `${y.documents} ${y.documents === 1 ? 'document' : 'documenten'}${y.lastReportId ? ' · rapport gemaakt' : ''}` : 'Nog niet begonnen'}
      </span>
    </Link>
  );
}
