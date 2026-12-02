import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EuroField, EuroInput } from '../components/EuroInput';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, post, put } from '../lib/api';
import { capitalize, monthName, shortDate, useMeta } from '../lib/hooks';
import { formatCents } from '../lib/money';

export interface BudgetView {
  id: string;
  name: string;
  limitCents: number | null;
  limitId: string | null;
  spentCents: number;
  remainingCents: number | null;
  forecastCents: number;
  pct: number | null;
  fixed: boolean;
  auto: boolean;
  expected?: { name: string; date: string; cents: number }[];
}
interface BudgetYearView {
  id: string;
  name: string;
  amountCents: number | null;
  spentCents: number;
  forecastCents: number;
  pct: number | null;
}
export interface BudgetMonth {
  month: string;
  day: number;
  days: number;
  budgets: BudgetView[];
  totals: { limitCents: number; spentCents: number; remainingCents: number };
}

function shiftMonth(ym: string, d: number): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7);
}

export function Budgetten() {
  const qc = useQueryClient();
  const meta = useMeta();
  const thisMonth = meta.data?.today.slice(0, 7);
  const [month, setMonth] = useState<string | null>(null);
  const [view, setView] = useState<'maand' | 'jaar'>('maand');
  const ym = month ?? thisMonth ?? '';
  const q = useQuery({ queryKey: ['budgets', ym], queryFn: () => get<BudgetMonth>(`/api/hb/budgets?month=${ym}`), enabled: Boolean(ym) });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = q.data;
  const first = meta.data?.ledgerStart.slice(0, 7);
  const refresh = () => qc.invalidateQueries({ queryKey: ['budgets'] });
  const elapsedPct = d ? Math.round((d.day / d.days) * 100) : 0;

  return (
    <>
      <PageHead kicker={view === 'maand' ? 'Limieten per maand · beheerd in Firefly' : 'Bedrag per jaar naast de maandlimieten'} title="Budgetten">
        <div className="seg" role="group" aria-label="Periode">
          <button type="button" className={view === 'maand' ? 'on' : ''} aria-pressed={view === 'maand'} onClick={() => setView('maand')}>
            Maand
          </button>
          <button type="button" className={view === 'jaar' ? 'on' : ''} aria-pressed={view === 'jaar'} onClick={() => setView('jaar')}>
            Jaar
          </button>
        </div>
        {view === 'maand' && (<>
        <button className="icon" type="button" aria-label="Vorige maand" disabled={!ym || (first !== undefined && ym <= first)} onClick={() => setMonth(shiftMonth(ym, -1))}>
          ‹
        </button>
        <span style={{ minWidth: 150, textAlign: 'center', fontWeight: 700, color: 'var(--nacht)', fontSize: 18 }} aria-live="polite">
          {ym ? capitalize(monthName(ym)) : ''}
        </span>
        <button className="icon" type="button" aria-label="Volgende maand" disabled={!ym || ym >= (thisMonth ?? '')} onClick={() => setMonth(shiftMonth(ym, 1))}>
          ›
        </button>
        </>)}
        <button className="btn" type="button" style={{ marginLeft: 8 }} onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          Budget toevoegen
        </button>
      </PageHead>
      {view === 'jaar' && <YearBudgets year={Number((meta.data?.today ?? '').slice(0, 4)) || new Date().getFullYear()} />}

      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}
      {adding && <BudgetForm onDone={async () => { setAdding(false); await refresh(); }} onError={setError} categories={meta.data?.categories ?? []} />}

      {view === 'maand' && d && (
        <section className="card" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 32, alignItems: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="label">Totaal budget</span>
            <span className="bignum">{formatCents(d.totals.limitCents)}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="label">Besteed</span>
            <span className="bignum">{formatCents(d.totals.spentCents)}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="label">Resterend</span>
            <span className={`bignum ${d.totals.remainingCents < 0 ? 'bad' : ''}`}>{formatCents(d.totals.remainingCents)}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '1 1 260px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="label">Maand verstreken</span>
              <span className="label num">
                dag {d.day} van {d.days}
              </span>
            </div>
            <div className="track" role="img" aria-label={`${elapsedPct}% van de maand verstreken`}>
              <i style={{ width: `${elapsedPct}%`, background: 'var(--steen)' }} />
            </div>
          </div>
        </section>
      )}

      {view === 'maand' && <><div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, fontSize: 13, color: 'var(--label)', alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <i style={{ width: 2, height: 16, background: 'var(--grafiet)', display: 'inline-block' }} />
          Waar je nu zou moeten zitten{d ? ` (dag ${d.day})` : ''}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <i style={{ width: 16, height: 10, borderRadius: 5, background: 'var(--warn)', display: 'inline-block' }} />
          80% of meer besteed
        </span>
        <span>Prognose = gewone uitgaven doorgetrokken naar het einde van de maand, plus de bevestigde vaste lasten (al betaald en nog te komen). Besteed telt transacties met dit budget, of zonder budget in de categorie met dezelfde naam.</span>
      </div>

      {q.isPending && <div className="spinner">Laden…</div>}
      {d && d.budgets.length === 0 && (
        <section className="card">
          <p>Nog geen budgetten in Firefly. Voeg er een toe; de naam van een categorie gebruiken (bijvoorbeeld Boodschappen) is het handigst.</p>
        </section>
      )}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }} aria-label="Budgetten">
        {d?.budgets.map((b) => (
          <BudgetCard key={b.id} b={b} day={d.day} days={d.days} month={d.month} editing={editing === b.id} onEdit={() => setEditing(editing === b.id ? null : b.id)} onSaved={async () => { setEditing(null); await refresh(); }} onError={setError} />
        ))}
      </section></>}
    </>
  );
}

function BudgetCard({ b, day, days, month, editing, onEdit, onSaved, onError }: { b: BudgetView; day: number; days: number; month: string; editing: boolean; onEdit: () => void; onSaved: () => void; onError: (e: string) => void }) {
  const pct = b.pct ?? 0;
  const warn = b.limitCents !== null && pct >= 80 && !b.fixed;
  const over = b.limitCents !== null && b.forecastCents > b.limitCents;
  const st = b.limitCents === null ? 'Geen limiet' : b.fixed ? `Vaste lasten · ${pct}%` : pct >= 100 ? 'Op' : `${pct}%`;
  const stCls = b.limitCents === null ? 'st ok' : b.fixed ? 'st v' : pct >= 100 ? 'st b' : warn ? 'st w' : 'st ok';
  const [amount, setAmount] = useState<number | null>(b.limitCents !== null ? b.limitCents / 100 : null);
  const [fixed, setFixed] = useState(b.fixed);
  const save = async () => {
    try {
      await put(`/api/hb/budgets/${b.id}`, { ...(amount ? { amount } : {}), fixed, month });
      onSaved();
    } catch (err) {
      onError(errorText(err));
    }
  };
  return (
    <article className="card" style={{ gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <h2>{b.name}</h2>
        <span className={stCls}>{st}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span className="num" style={{ fontSize: 26, fontWeight: 700, color: 'var(--nacht)' }}>
          {formatCents(b.spentCents)}
        </span>
        <span className="label num">{b.limitCents !== null ? `van ${formatCents(b.limitCents)}` : 'zonder limiet'}</span>
      </div>
      <div className="track" role="img" aria-label={`${pct}% besteed, ${Math.round((day / days) * 100)}% van de maand verstreken`}>
        <i className={pct >= 100 && !b.fixed ? 'b' : warn ? 'w' : ''} style={{ width: `${Math.min(100, pct)}%` }} />
        <b style={{ left: `${Math.round((day / days) * 100)}%` }} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, paddingTop: 10, borderTop: '1px solid var(--parel)' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="label">Resterend</span>
          <span className={`num ${b.remainingCents !== null && b.remainingCents < 0 ? 'bad' : ''}`} style={{ fontWeight: 700 }}>
            {b.remainingCents !== null ? formatCents(b.remainingCents) : '—'}
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="label">Prognose</span>
          <span className={`num ${over ? 'warn' : ''}`} style={{ fontWeight: 700 }}>
            {over ? '≈ ' : ''}
            {formatCents(b.forecastCents)}
            {over && b.limitCents !== null ? ` (+${formatCents(b.forecastCents - b.limitCents)})` : ''}
          </span>
        </div>
      </div>
      {b.expected && b.expected.length > 0 && (
        <span className="label">
          Nog te komen: {b.expected.map((x) => `${x.name} ${formatCents(x.cents)} (${shortDate(x.date)})`).join(', ')}
        </span>
      )}
      <button className="btn link sm" type="button" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={onEdit} aria-expanded={editing}>
        {editing ? 'Sluiten' : 'Aanpassen'}
      </button>
      {editing && (
        <div className="stack" style={{ gap: 10 }}>
          <EuroField label="Bedrag per maand" nullable value={amount} onChange={setAmount} hint="Geldt vanaf deze maand (Firefly-autobudget)." />
          <label className="check">
            <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
            Vaste lasten (prognose = wat al betaald is)
          </label>
          <button className="btn sm" type="button" onClick={save} style={{ alignSelf: 'flex-start' }}>
            Opslaan
          </button>
        </div>
      )}
    </article>
  );
}

function BudgetForm({ onDone, onError, categories }: { onDone: () => void; onError: (e: string) => void; categories: string[] }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [fixed, setFixed] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !amount) return onError('Geef een naam en een bedrag per maand.');
    try {
      await post('/api/hb/budgets', { name: name.trim(), amount, fixed });
      onDone();
    } catch (err) {
      onError(errorText(err));
    }
  };
  return (
    <form className="card" onSubmit={submit} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 16 }}>
      <div className="field" style={{ flex: '1 1 220px' }}>
        <label htmlFor="bn">Naam</label>
        <input id="bn" className="ctl" list="bcats" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Bijvoorbeeld Boodschappen" />
        <datalist id="bcats">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </div>
      <div style={{ flex: '1 1 180px' }}>
        <EuroField label="Bedrag per maand" nullable value={amount} onChange={setAmount} />
      </div>
      <label className="check">
        <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
        Vaste lasten
      </label>
      <button className="btn" type="submit">
        Toevoegen
      </button>
    </form>
  );
}

function YearBudgets({ year }: { year: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['budgets-year', year], queryFn: () => get<{ year: number; dayOfYear: number; daysInYear: number; budgets: BudgetYearView[] }>(`/api/hb/budgets/year?year=${year}`) });
  const [error, setError] = useState<string | null>(null);
  const save = async (id: string, amount: number | null) => {
    setError(null);
    try {
      await put(`/api/hb/budgets/${id}/year`, { year, amount });
      await qc.invalidateQueries({ queryKey: ['budgets-year'] });
    } catch (err) {
      setError(errorText(err));
    }
  };
  const d = q.data;
  return (
    <>
      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}
      {d && (
        <p className="label">
          {year}: dag {d.dayOfYear} van {d.daysInYear}. Prognose = besteed tot nu, doorgetrokken naar 31 december (over de dagen die het huishoudboekje dekt). Handig voor uitgaven die niet elke maand gelijk zijn: kleding, cadeaus, vakantie.
        </p>
      )}
      {q.isPending && <div className="spinner">Laden…</div>}
      {d && (
        <section className="card" style={{ padding: 0, gap: 0 }}>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Budget</th>
                  <th className="r">Per jaar</th>
                  <th className="r">Besteed</th>
                  <th className="r">Prognose</th>
                  <th className="r">%</th>
                </tr>
              </thead>
              <tbody>
                {d.budgets.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td className="r" style={{ width: 180 }}>
                      <EuroInput aria-label={`Jaarbudget ${b.name}`} nullable value={b.amountCents !== null ? b.amountCents / 100 : null} onChange={() => undefined} onBlurValue={(v) => save(b.id, v || null)} />
                    </td>
                    <td className="r num">{formatCents(b.spentCents)}</td>
                    <td className={`r num ${b.amountCents !== null && b.forecastCents > b.amountCents ? 'warn' : ''}`}>{formatCents(b.forecastCents)}</td>
                    <td className="r num">{b.pct !== null ? `${b.pct}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
