import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, put } from '../lib/api';
import { shortDate, useMeta } from '../lib/hooks';
import { formatCents } from '../lib/money';

export interface Recurring {
  key: string;
  name: string;
  interval: 'maand' | 'kwartaal' | 'jaar';
  amountCents: number;
  day: number | null;
  category: string | null;
  status: 'voorstel' | 'bevestigd' | 'afgewezen';
  lastDate: string | null;
  nextDate: string | null;
  count: number;
}

const PER: Record<Recurring['interval'], string> = { maand: 'per maand', kwartaal: 'per kwartaal', jaar: 'per jaar' };

/** Vaste lasten en abonnementen (bouwplan 5.2): found in the ledger, counted after you confirm them. */
export function VasteLasten() {
  const qc = useQueryClient();
  const meta = useMeta();
  const q = useQuery({ queryKey: ['recurring'], queryFn: () => get<{ items: Recurring[]; monthlyCents: number }>('/api/hb/recurring') });
  const [error, setError] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  const groups: [string, Recurring[]][] = [
    ['Om te bevestigen', items.filter((r) => r.status === 'voorstel')],
    ['Vaste lasten', items.filter((r) => r.status === 'bevestigd')],
    ['Geen vaste last', items.filter((r) => r.status === 'afgewezen')],
  ];
  const set = async (r: Recurring, change: Partial<Pick<Recurring, 'status' | 'category'>>) => {
    setError(null);
    try {
      await put(`/api/hb/recurring/${encodeURIComponent(r.key)}`, change);
      await qc.invalidateQueries({ queryKey: ['recurring'] });
      await qc.invalidateQueries({ queryKey: ['budgets'] });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <PageHead kicker="Terugkerende betalingen uit je transacties" title="Vaste lasten" />
      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}
      <section className="card dark" style={{ gap: 6 }}>
        <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Bevestigde vaste lasten, omgerekend per maand</span>
        <span className="num" style={{ fontSize: 34, fontWeight: 700, lineHeight: 1 }}>{q.data ? formatCents(q.data.monthlyCents) : '…'}</span>
      </section>
      <Notice>
        Een betaling aan dezelfde partij met een vergelijkbaar bedrag, drie keer of vaker met een vast ritme (maand, kwartaal, jaar), staat hier als voorstel. Pas als je hem bevestigt, telt hij mee in de prognose van het budget met dezelfde naam als de categorie.
      </Notice>
      {q.isPending && <div className="spinner">Laden…</div>}
      {q.data && items.length === 0 && (
        <section className="card">
          <p className="empty">Nog geen terugkerende betalingen gevonden. Dat kan pas als een betaling minstens drie keer in het huishoudboekje staat.</p>
        </section>
      )}
      {groups.map(([title, list]) =>
        list.length ? (
          <section className="card" key={title} style={{ padding: 0, gap: 0 }}>
            <h2 style={{ padding: '18px 20px 10px' }}>{title}</h2>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Partij</th>
                    <th className="r">Bedrag</th>
                    <th>Ritme</th>
                    <th>Volgende</th>
                    <th>Categorie</th>
                    <th>
                      <span className="sr-only">Acties</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <b>{r.name}</b>
                        <div className="label">
                          {r.count}× gezien{r.lastDate ? `, laatst ${shortDate(r.lastDate)}` : ''}
                        </div>
                      </td>
                      <td className="r num">{formatCents(r.amountCents)}</td>
                      <td>{PER[r.interval]}</td>
                      <td className="num">{r.nextDate ? shortDate(r.nextDate) : '—'}</td>
                      <td>
                        <select className="ctl" aria-label={`Categorie ${r.name}`} value={r.category ?? ''} onChange={(e) => set(r, { category: e.target.value || null })}>
                          <option value="">Geen</option>
                          {(meta.data?.categories ?? []).map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="row-actions">
                          {r.status !== 'bevestigd' && (
                            <button type="button" className="btn" onClick={() => set(r, { status: 'bevestigd' })}>
                              Vaste last
                            </button>
                          )}
                          {r.status !== 'afgewezen' && (
                            <button type="button" className="btn ghost" onClick={() => set(r, { status: 'afgewezen' })}>
                              Geen vaste last
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null,
      )}
    </>
  );
}
