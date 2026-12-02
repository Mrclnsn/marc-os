import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EuroField } from '../components/EuroInput';
import { Notice, PageHead } from '../components/Shell';
import { del, errorText, get, post, put } from '../lib/api';
import { shortDate } from '../lib/hooks';
import { formatCents } from '../lib/money';

interface Goal {
  id: number;
  name: string;
  accountId: string;
  accountName: string | null;
  targetCents: number;
  reservedCents: number;
  endDate: string | null;
  pct: number;
  perMonthCents: number | null;
  monthsLeft: number | null;
  reached: boolean;
  closedAt: string | null;
}
interface GoalAccount {
  id: string;
  name: string;
  balanceCents: number;
  reservedCents: number;
  freeCents: number;
}

/** Spaardoelen (bouwplan 5.2): a goal reserves part of one savings account, never more than is free. */
export function Spaardoelen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['goals'], queryFn: () => get<{ goals: Goal[]; accounts: GoalAccount[] }>('/api/hb/goals') });
  const assets = useQuery({ queryKey: ['meta'], queryFn: () => get<{ accounts: { id: string; name: string; role: string | null }[] }>('/api/hb/meta') });
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['goals'] });
  const goals = q.data?.goals ?? [];
  const open = goals.filter((g) => !g.closedAt);

  return (
    <>
      <PageHead kicker="Een deel van je spaarrekening opzij gezet" title="Spaardoelen">
        <button className="btn" type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          Spaardoel toevoegen
        </button>
      </PageHead>
      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}

      {adding && (
        <GoalForm
          accounts={(assets.data?.accounts ?? []).map((a) => ({ ...a, free: q.data?.accounts.find((x) => x.id === a.id)?.freeCents ?? null }))}
          onDone={async () => {
            setAdding(false);
            await refresh();
          }}
          onError={setError}
        />
      )}

      {q.data && q.data.accounts.length > 0 && (
        <section className="grid2" aria-label="Spaarrekeningen">
          {q.data.accounts.map((a) => (
            <article className="card" key={a.id} style={{ gap: 8 }}>
              <span className="label">{a.name}</span>
              <span className="bignum">{formatCents(a.balanceCents)}</span>
              <span className="label">
                Gereserveerd {formatCents(a.reservedCents)} · vrij <b className={a.freeCents < 0 ? 'bad' : ''}>{formatCents(a.freeCents)}</b>
              </span>
            </article>
          ))}
        </section>
      )}

      {q.isPending && <div className="spinner">Laden…</div>}
      {q.data && open.length === 0 && !adding && (
        <section className="card">
          <p className="empty">Nog geen spaardoelen. Een doel reserveert een deel van het saldo van één spaarrekening, bijvoorbeeld Vakantie of Buffer.</p>
        </section>
      )}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }} aria-label="Spaardoelen">
        {goals.map((g) => (
          <GoalCard key={g.id} g={g} onChanged={refresh} onError={setError} />
        ))}
      </section>
    </>
  );
}

function GoalForm({ accounts, onDone, onError }: { accounts: { id: string; name: string; role: string | null; free: number | null }[]; onDone: () => void; onError: (e: string) => void }) {
  const savings = [...accounts].sort((a, b) => Number(b.role === 'savingAsset') - Number(a.role === 'savingAsset'));
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState(savings[0]?.id ?? '');
  const [target, setTarget] = useState<number | null>(null);
  const [reserved, setReserved] = useState<number | null>(0);
  const [endDate, setEndDate] = useState('');
  const free = accounts.find((a) => a.id === accountId)?.free;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await post('/api/hb/goals', { name, accountId, target, reserved: reserved ?? 0, endDate: endDate || null });
      onDone();
    } catch (err) {
      onError(errorText(err));
    }
  };
  return (
    <form className="card inline-form" onSubmit={save}>
      <div className="field">
        <label htmlFor="g-name">Naam</label>
        <input id="g-name" className="ctl" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Vakantie" />
      </div>
      <div className="field">
        <label htmlFor="g-acc">Spaarrekening</label>
        <select id="g-acc" className="ctl" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {savings.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <EuroField label="Streefbedrag" value={target} onChange={setTarget} nullable />
      <EuroField label="Nu reserveren" value={reserved} onChange={setReserved} hint={free !== null && free !== undefined ? `Vrij op deze rekening: ${formatCents(free)}` : undefined} />
      <div className="field">
        <label htmlFor="g-end">Einddatum (optioneel)</label>
        <input id="g-end" type="date" className="ctl" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </div>
      <button className="btn" type="submit" disabled={!name || !accountId || !target}>
        Opslaan
      </button>
    </form>
  );
}

function GoalCard({ g, onChanged, onError }: { g: Goal; onChanged: () => void; onError: (e: string) => void }) {
  const [reserved, setReserved] = useState<number | null>(g.reservedCents / 100);
  const [editing, setEditing] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onChanged();
      setEditing(false);
    } catch (err) {
      onError(errorText(err));
    }
  };
  return (
    <article className="card" style={{ gap: 12, opacity: g.closedAt ? 0.6 : 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
        <h2>{g.name}</h2>
        <span className={`st ${g.reached ? 'ok' : 'v'}`}>{g.closedAt ? 'Afgesloten' : g.reached ? 'Bereikt' : `${g.pct}%`}</span>
      </div>
      <div className="progress">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span className="num" style={{ fontSize: 26, fontWeight: 700, color: 'var(--nacht)' }}>{formatCents(g.reservedCents)}</span>
          <span className="label">van {formatCents(g.targetCents)}</span>
        </div>
        <div className="track" role="img" aria-label={`${g.pct}% van het doel`}>
          <i style={{ width: `${g.pct}%` }} />
        </div>
      </div>
      <span className="label">
        {g.accountName ?? 'Rekening'}
        {g.endDate ? ` · klaar op ${shortDate(g.endDate)}` : ''}
        {g.perMonthCents !== null ? ` · nodig ${formatCents(g.perMonthCents)} per maand` : ''}
      </span>
      {editing ? (
        <div className="inline-form">
          <EuroField label="Gereserveerd" value={reserved} onChange={setReserved} />
          <button className="btn" type="button" onClick={() => act(() => put(`/api/hb/goals/${g.id}`, { reserved: reserved ?? 0 }))}>
            Opslaan
          </button>
        </div>
      ) : (
        <div className="row-actions">
          {!g.closedAt && (
            <button className="btn ghost sm" type="button" onClick={() => setEditing(true)}>
              Reservering wijzigen
            </button>
          )}
          <button className="btn link" type="button" onClick={() => act(() => put(`/api/hb/goals/${g.id}`, { closed: !g.closedAt }))}>
            {g.closedAt ? 'Heropenen' : 'Afsluiten'}
          </button>
          <button className="btn danger" type="button" onClick={() => act(() => del(`/api/hb/goals/${g.id}`))}>
            Verwijderen
          </button>
        </div>
      )}
    </article>
  );
}
