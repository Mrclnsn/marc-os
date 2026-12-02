import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { get } from '../lib/api';
import { useHideAmounts } from '../lib/privacy';
import { Icon } from './Icons';

/*
 * Geld privé binnen Marc OS (ontwerp 2 december). Het menu van Marc OS staat links (of onderaan op de
 * telefoon); deze schil voegt alleen de kop met de tabs van de geldmodule toe. Zeven vaste tabs, de rest
 * onder "Meer". Op de telefoon schuiven de tabs zijwaarts als pillen.
 */

type Tab = { to: string; label: string; count?: 'review' | 'alerts' };

export const TABS: Tab[] = [
  { to: '/', label: 'Overzicht' },
  { to: '/transacties', label: 'Boekingen' },
  { to: '/beoordelen', label: 'Beoordelen', count: 'review' },
  { to: '/budgetten', label: 'Budgetten' },
  { to: '/spaardoelen', label: 'Sparen' },
  { to: '/vermogen', label: 'Vermogen' },
  { to: '/regels', label: 'Regels' },
];

export const MORE: Tab[] = [
  { to: '/aangifte', label: 'Aangifte' },
  { to: '/rekeningen', label: 'Rekeningen' },
  { to: '/vaste-lasten', label: 'Vaste lasten' },
  { to: '/tegoeden', label: 'Tegoeden en kas' },
  { to: '/terug-te-vragen', label: 'Terug te vragen' },
  { to: '/meldingen', label: 'Meldingen', count: 'alerts' },
  { to: '/bankkoppelingen', label: 'Bank en import' },
  { to: '/instellingen', label: 'Instellingen' },
  { to: '/overstap', label: 'Overstap' },
];

export type Level = 'overzicht' | 'volledig';
export function useLevel() {
  return useQuery({ queryKey: ['level'], queryFn: () => get<{ level: Level }>('/api/hb/settings/level'), staleTime: 60_000 });
}

function useCounts() {
  const review = useQuery({ queryKey: ['review-count'], queryFn: () => get<{ open: number }>('/api/hb/review/count'), refetchInterval: 60_000 });
  const alerts = useQuery({ queryKey: ['alert-count'], queryFn: () => get<{ unread: number }>('/api/hb/alerts/count'), refetchInterval: 60_000 });
  return { review: review.data?.open ?? 0, alerts: alerts.data?.unread ?? 0 };
}

const isOn = (to: string, pathname: string) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`));

/** Tabs van de geldmodule: vaste tabs plus het menu Meer. */
function GeldTabs() {
  const counts = useCounts();
  const { pathname } = useLocation();
  const [hidden, toggleHidden] = useHideAmounts();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const moreActive = MORE.find((m) => isOn(m.to, pathname));
  const cnt = (t: Tab) => (t.count && counts[t.count] > 0 ? <span className="cnt">{counts[t.count]}</span> : null);

  return (
    <div className="gtabs-wrap">
      <nav className="gtabs" aria-label="Geld privé">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.to === '/'} className={() => (isOn(t.to, pathname) ? 'active' : '')}>
            {t.label}
            {cnt(t)}
          </NavLink>
        ))}
        <div className="gmore" ref={ref}>
          <button type="button" className={moreActive ? 'active' : ''} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
            {moreActive ? moreActive.label : 'Meer'}
            {counts.alerts > 0 && !moreActive && <span className="cnt">{counts.alerts}</span>}
            <span aria-hidden="true" className="caret">▾</span>
          </button>
          {open && (
            <div className="gmore-menu" role="menu">
              {MORE.map((m) => (
                <NavLink key={m.to} to={m.to} role="menuitem" onClick={() => setOpen(false)} className={() => (isOn(m.to, pathname) ? 'active' : '')}>
                  {m.label}
                  {cnt(m)}
                </NavLink>
              ))}
            </div>
          )}
        </div>
      </nav>
      <button type="button" className="geye" onClick={toggleHidden} aria-pressed={hidden} title={hidden ? 'Bedragen tonen' : 'Bedragen verbergen'} aria-label={hidden ? 'Bedragen tonen' : 'Bedragen verbergen'}>
        <Icon name={hidden ? 'oogdicht' : 'oog'} size={18} />
      </button>
    </div>
  );
}

export function Shell() {
  const [hidden] = useHideAmounts();
  return (
    <div className="hb-main" id="main">
      <Outlet key={hidden ? 'verborgen' : 'zichtbaar'} />
    </div>
  );
}

/** Paginakop zoals in het ontwerp: eyebrow, titel, toelichting, tabs rechts en de lijn eronder. */
export function PageHead({ kicker, title, children }: { kicker?: string; title: string; children?: React.ReactNode }) {
  return (
    <header className="head">
      <div className="head-row">
        <div className="head-title">
          <span className="eyebrow-hb">Privé · Geld</span>
          <h1>{title}</h1>
          {kicker && <p className="head-sub">{kicker}</p>}
        </div>
        <GeldTabs />
      </div>
      {children && <div className="head-tools">{children}</div>}
    </header>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'bad'; children: React.ReactNode }) {
  return (
    <div className={`notice ${kind === 'info' ? '' : kind}`} role={kind === 'bad' ? 'alert' : undefined}>
      <Icon name={kind === 'info' ? 'info' : 'alert'} strokeWidth={2} />
      <div>{children}</div>
    </div>
  );
}
