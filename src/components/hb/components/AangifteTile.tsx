import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { get } from '../lib/api';
import type { YearsResponse } from '../lib/types';

const nl = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

/** The oldest tax year that is ready to file and not filed yet, for the overview. Nothing when none. */
export function useOpenTaxYear() {
  const q = useQuery({ queryKey: ['ib-years'], queryFn: () => get<YearsResponse>('/api/hb/ib/years'), staleTime: 300_000 });
  const y = (q.data?.overview ?? []).filter((o) => o.state === 'klaar').sort((a, b) => a.year - b.year)[0] ?? null;
  return { y, today: new Date().toISOString().slice(0, 10) };
}

export function AangifteTile({ phone }: { phone?: boolean }) {
  const { y, today } = useOpenTaxYear();
  if (!y) return null;
  const late = today > y.deadline;
  const line = late ? `Termijn was ${nl(y.deadline)}` : `Uiterlijk ${nl(y.deadline)}`;
  const to = `/aangifte/${y.year}/voorinvullen`;
  if (phone) {
    return (
      <Link to={to} className="pcard" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, textDecoration: 'none' }}>
        <b className="num" style={{ fontSize: 20, color: 'var(--nacht)' }}>{y.year}</b>
        <span style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <b style={{ color: 'var(--nacht)' }}>Aangifte te doen</b>
          <span className={late ? 'label warn' : 'label'}>{line}</span>
        </span>
        <span aria-hidden="true" style={{ color: 'var(--nacht)', fontSize: 20 }}>
          ›
        </span>
      </Link>
    );
  }
  return (
    <Link className="card outlined" to={to} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: '8px 20px', padding: '16px 24px', textDecoration: 'none' }}>
      <b style={{ color: 'var(--nacht)', fontSize: 17 }}>Aangifte {y.year} te doen</b>
      <span className={late ? 'warn' : 'label'} style={{ fontSize: 14 }}>
        {line}
        {late ? ' (met uitstel later)' : ''}
      </span>
      <span style={{ marginLeft: 'auto', fontSize: 14, color: 'var(--nacht)', fontWeight: 700 }}>{y.started ? 'Verder met de aangifte' : 'Beginnen'} →</span>
    </Link>
  );
}
