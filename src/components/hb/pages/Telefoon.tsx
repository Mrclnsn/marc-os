import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, post } from '../lib/api';
import { monthName, shortDate, useMeta } from '../lib/hooks';
import { formatCents, formatEuro, formatSigned } from '../lib/money';
import type { QueueResponse, TransactionsResponse } from '../lib/types';
import type { BudgetMonth } from './Budgetten';
import { AccountBalances } from './Rekeningen';
import { ibLabel } from '../lib/ib';
import { AangifteTile } from '../components/AangifteTile';

/** Phone versions of Overzicht and Beoordelen (design: "Telefoon — overzicht/beoordelen"). */

export function PhoneOverzicht() {
  const meta = useMeta();
  const ym = meta.data?.today.slice(0, 7);
  const ov = useQuery({
    queryKey: ['overview', ym],
    queryFn: () => get<{ netWorth: { cents: number }; income: { cents: number }; spent: { cents: number } }>(`/api/hb/reports/overview?month=${ym}`),
    enabled: Boolean(ym),
  });
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => get<QueueResponse>('/api/hb/review/queue') });
  const budgets = useQuery({ queryKey: ['budgets', ym], queryFn: () => get<BudgetMonth>(`/api/hb/budgets?month=${ym}`), enabled: Boolean(ym) });
  const latest = useQuery({ queryKey: ['transactions', 'latest'], queryFn: () => get<TransactionsResponse>('/api/hb/transactions?start=' + (meta.data?.ledgerStart ?? '') + '&end=' + (meta.data?.today ?? '')), enabled: Boolean(meta.data) });
  const m = ym ? monthName(ym).slice(0, 3) : '';
  const open = queue.data?.items.length ?? 0;
  const withSug = queue.data?.items.filter((i) => i.suggestion.category).length ?? 0;

  return (
    <div className="stack" style={{ gap: 12 }}>
      <PageHead title="Overzicht" />
      <div className="card dark" style={{ padding: 18, gap: 4 }}>
        <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Vermogen · {meta.data ? shortDate(meta.data.today) : ''}</span>
        <span className="num" style={{ fontSize: 32, fontWeight: 700, lineHeight: 1.1 }}>
          {ov.data ? formatCents(ov.data.netWorth.cents) : '…'}
        </span>
      </div>
      <div className="pcard" style={{ gap: 4, paddingTop: 6, paddingBottom: 6 }}>
        <AccountBalances compact />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
        <div className="pcard" style={{ gap: 2 }}>
          <span className="label">Inkomsten {m}</span>
          <b className="num" style={{ fontSize: 20, color: 'var(--nacht)' }}>
            {ov.data ? formatEuro(Math.round(ov.data.income.cents / 100)) : '…'}
          </b>
        </div>
        <div className="pcard" style={{ gap: 2 }}>
          <span className="label">Uitgaven {m}</span>
          <b className="num" style={{ fontSize: 20, color: 'var(--nacht)' }}>
            {ov.data ? formatEuro(Math.round(ov.data.spent.cents / 100)) : '…'}
          </b>
        </div>
      </div>
      <Link to="/beoordelen" className="pcard" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, border: '1.5px solid var(--nacht)', textDecoration: 'none', minHeight: 44 }}>
        <b className="num" style={{ fontSize: 26, color: 'var(--nacht)' }}>
          {queue.data ? open : '…'}
        </b>
        <span style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <b style={{ color: 'var(--nacht)' }}>Te beoordelen</b>
          <span className="label">{withSug} met een voorstel klaar</span>
        </span>
        <span aria-hidden="true" style={{ color: 'var(--nacht)', fontSize: 20 }}>
          ›
        </span>
      </Link>
      <AangifteTile phone />
      <div className="pcard" style={{ gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <h2 style={{ fontSize: 17 }}>Budgetten</h2>
          <Link to="/budgetten" style={{ fontSize: 13 }}>
            Alle
          </Link>
        </div>
        {budgets.data?.budgets.filter((b) => b.limitCents).slice(0, 3).map((b) => {
          const warn = (b.pct ?? 0) >= 80 && !b.fixed;
          return (
            <div key={b.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                <span>{b.name}</span>
                <b className={warn ? 'warn' : ''} style={{ fontWeight: warn ? 700 : 400 }}>
                  {b.pct}%
                </b>
              </div>
              <div className="bar" style={{ height: 8 }}>
                <i style={{ width: `${Math.min(100, b.pct ?? 0)}%`, background: warn ? 'var(--warn)' : undefined }} />
              </div>
            </div>
          );
        })}
        {budgets.data && !budgets.data.budgets.some((b) => b.limitCents) && <span className="label">Nog geen budgetten.</span>}
      </div>
      <div className="pcard">
        <h2 style={{ fontSize: 17 }}>Laatste transacties</h2>
        {latest.data?.items.slice(0, 5).map((t) => (
          <div key={t.journalId} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, padding: '6px 0', borderBottom: '1px solid var(--parel)' }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.counterparty ?? t.description}</span>
            <span className="num" style={{ whiteSpace: 'nowrap' }}>
              {formatSigned(t.cents, t.type)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const QUICK = ['Boodschappen', 'Vrije tijd', 'Wonen', 'Zorg', 'Kinderen/gezin'];

export function PhoneBeoordelen() {
  const qc = useQueryClient();
  const meta = useMeta();
  const queue = useQuery({
    queryKey: ['review-queue'],
    queryFn: () => get<QueueResponse>('/api/hb/review/queue'),
    refetchInterval: (q) => (q.state.data?.items.some((i) => i.suggestion.pending) ? 3000 : false),
  });
  const [skipped, setSkipped] = useState<number[]>([]);
  const [cat, setCat] = useState<string | null>(null);
  const [always, setAlways] = useState(false);
  const [all, setAll] = useState(false);
  const [ibOff, setIbOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(0);
  const items = (queue.data?.items ?? []).filter((i) => !skipped.includes(i.id));
  const it = items[0] ?? null;
  const total = (queue.data?.items.length ?? 0) + done;
  const chosen = cat ?? it?.suggestion.category ?? null;
  const reset = () => {
    setCat(null);
    setAlways(false);
    setAll(false);
    setIbOff(false);
    setError(null);
  };

  const accept = async () => {
    if (!it) return;
    const onlyIb = !it.reasons.includes('uncategorized');
    if (onlyIb && ibOff) return dismissIb();
    if (!chosen) return setError('Kies een categorie.');
    setBusy(true);
    setError(null);
    try {
      await post(`/api/hb/review/${it.id}/resolve`, {
        category: chosen,
        ...(it.suggestion.ibTag && !ibOff ? { addTags: [it.suggestion.ibTag] } : {}),
        ...(always ? { always: true, basis: 'naam' } : {}),
        suggested: { source: it.suggestion.source, category: it.suggestion.category },
      });
      setDone((d) => d + 1);
      reset();
      await Promise.all([qc.invalidateQueries({ queryKey: ['review-queue'] }), qc.invalidateQueries({ queryKey: ['review-count'] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const dismissIb = async () => {
    if (!it) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/api/hb/review/${it.id}/dismiss`);
      setDone((d) => d + 1);
      reset();
      await Promise.all([qc.invalidateQueries({ queryKey: ['review-queue'] }), qc.invalidateQueries({ queryKey: ['review-count'] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const options = all ? meta.data?.categories ?? [] : [...new Set([...(it?.suggestion.category ? [it.suggestion.category] : []), ...QUICK])].slice(0, 5);
  const srcLabel = it ? (!it.reasons.includes('uncategorized') ? 'al ingedeeld' : { historie: 'historie', startlijst: 'startlijst', llm: 'taalmodel', geen: 'geen voorstel' }[it.suggestion.source]) : '';

  return (
    <div className="stack" style={{ gap: 14 }}>
      <PageHead title="Beoordelen">
        {it && (
          <span className="label num" style={{ fontSize: 14 }}>
            {done + 1} van {total}
          </span>
        )}
      </PageHead>
      {queue.isError && <Notice kind="bad">{errorText(queue.error)}</Notice>}
      {queue.data && !it && (
        <div style={{ padding: '48px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <b style={{ fontSize: 22, color: 'var(--nacht)' }}>Klaar voor nu.</b>
          <span className="label">{skipped.length ? 'De overgeslagen transacties staan in Beoordelen op de computer.' : 'Nieuwe transacties verschijnen hier na de import van morgen.'}</span>
        </div>
      )}
      {it && (
        <>
          <div className="pcard" style={{ padding: 18, gap: 6 }}>
            <span className="label">
              {shortDate(it.tx.date, true)} · {it.tx.account}
            </span>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
              <h2 style={{ fontSize: 22, overflowWrap: 'anywhere' }}>{it.tx.counterparty ?? '—'}</h2>
              <b className="num" style={{ fontSize: 20, color: 'var(--nacht)', whiteSpace: 'nowrap' }}>
                {formatSigned(it.tx.cents, it.tx.type)}
              </b>
            </div>
            <span style={{ fontSize: 14, overflowWrap: 'anywhere' }}>{it.tx.description}</span>
          </div>
          <div className="pcard" style={{ padding: 18, gap: 10, border: '1.5px solid var(--nacht)' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '.06em' }}>
              Voorstel · {it.suggestion.pending ? 'taalmodel…' : srcLabel}
            </span>
            <b style={{ fontSize: 24, color: 'var(--nacht)' }}>{chosen ?? 'Kies hieronder'}</b>
            <span style={{ fontSize: 14 }}>
              {it.suggestion.reason}
            </span>
          </div>
          {it.suggestion.ibTag && (
            <div className="pcard" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                <b style={{ color: 'var(--nacht)' }}>Voor de aangifte: {ibLabel(it.suggestion.ibTag)}</b>
                <span className="label">{it.suggestion.ibNote ?? 'Uit als dit geen post voor de aangifte is.'}</span>
              </span>
              <button type="button" className={`sw ${ibOff ? '' : 'on'}`} role="switch" aria-checked={!ibOff} aria-label="Telt voor de aangifte" onClick={() => setIbOff((v) => !v)}>
                <i />
              </button>
            </div>
          )}
          <div className="cats" role="radiogroup" aria-label="Andere categorie">
            {options.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={c === chosen} className={`cat ${c === chosen ? 'on' : ''}`} onClick={() => setCat(c)}>
                {c}
              </button>
            ))}
            {!all && (
              <button type="button" className="cat" onClick={() => setAll(true)}>
                Meer…
              </button>
            )}
          </div>
          {(it.tx.type === 'withdrawal' || it.tx.type === 'deposit') && it.tx.counterparty && (
            <div className="pcard" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                <b style={{ color: 'var(--nacht)' }}>Altijd zo</b>
                <span className="label">Regel op naam van de tegenpartij</span>
              </span>
              <button type="button" className={`sw ${always ? 'on' : ''}`} role="switch" aria-checked={always} aria-label="Altijd zo" onClick={() => setAlways((a) => !a)}>
                <i />
              </button>
            </div>
          )}
          {error && <Notice kind="bad">{error}</Notice>}
          <div className="stack" style={{ gap: 10 }}>
            <button className="btn big" type="button" onClick={accept} disabled={busy}>
              {busy ? 'Bezig…' : ibOff && !it.reasons.includes('uncategorized') ? 'Telt niet voor de aangifte' : always ? 'Boeken en regel maken' : cat ? `Boeken als ${cat}` : 'Voorstel overnemen'}
            </button>
            <button
              className="btn ghost big"
              type="button"
              onClick={() => {
                setSkipped((s) => [...s, it.id]);
                reset();
              }}
            >
              Later
            </button>
          </div>
        </>
      )}
    </div>
  );
}
