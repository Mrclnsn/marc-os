import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Notice, PageHead } from '../components/Shell';
import { del, errorText, get, post, put } from '../lib/api';
import { shortDate } from '../lib/hooks';
import { formatCents } from '../lib/money';

interface Claim {
  id: number;
  journalId: number;
  groupId: number;
  date: string;
  description: string;
  party: string;
  amountCents: number;
  receivedCents: number;
  openCents: number;
  note: string | null;
  closed: boolean;
  payments: { journalId: number; date: string; cents: number }[];
  candidates: { groupId: number; journalId: number; date: string; counterparty: string | null; cents: number }[];
}

/** Terug te vragen bedragen (bouwplan 5.3). New ones start from a transaction (Transacties → detail). */
export function TerugTeVragen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['claims'], queryFn: () => get<{ claims: Claim[]; openCents: number }>('/api/hb/claims') });
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['claims'] });
    } catch (err) {
      setError(errorText(err));
    }
  };
  const claims = q.data?.claims ?? [];
  const open = claims.filter((c) => !c.closed);
  const done = claims.filter((c) => c.closed);

  return (
    <>
      <PageHead kicker="Werkgever, verzekeraar, vrienden" title="Terug te vragen" />
      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}
      <section className="card dark" style={{ gap: 6 }}>
        <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Nog terug te krijgen</span>
        <span className="num" style={{ fontSize: 34, fontWeight: 700, lineHeight: 1 }}>{q.data ? formatCents(q.data.openCents) : '…'}</span>
      </section>
      <Notice>
        Markeer een uitgave bij <Link to="/transacties">Transacties</Link> (open de transactie → “Terug te vragen”). De uitgave blijft volledig in je budget; koppel je de terugbetaling, dan krijgt die dezelfde categorie en staat er per saldo alleen jouw deel.
      </Notice>
      {q.isPending && <div className="spinner">Laden…</div>}
      {q.data && claims.length === 0 && (
        <section className="card">
          <p className="empty">Niets terug te vragen.</p>
        </section>
      )}
      {open.map((c) => (
        <article className="card" key={c.id} style={{ gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div className="zi-veld">
              <b>{c.description}</b>
              <span className="label">
                {shortDate(c.date)} · terugvragen bij {c.party}
                {c.note ? ` · ${c.note}` : ''}
              </span>
            </div>
            <div style={{ textAlign: 'right' }}>
              <span className="num" style={{ fontSize: 22, fontWeight: 700, color: 'var(--nacht)' }}>
                {formatCents(c.openCents)}
              </span>
              <div className="label">open van {formatCents(c.amountCents)}</div>
            </div>
          </div>
          {c.payments.length > 0 && (
            <ul className="lines">
              {c.payments.map((p) => (
                <li key={p.journalId} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>
                    Ontvangen {shortDate(p.date)} <span className="num">{formatCents(p.cents)}</span>
                  </span>
                  <button className="btn link" type="button" onClick={() => act(() => del(`/api/hb/claims/${c.id}/payments/${p.journalId}`))}>
                    Ontkoppelen
                  </button>
                </li>
              ))}
            </ul>
          )}
          {c.candidates.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="label">Mogelijk de terugbetaling:</span>
              {c.candidates.map((d) => (
                <div key={d.journalId} className="row-actions">
                  <span>
                    {shortDate(d.date)} · {d.counterparty ?? 'Onbekend'} · <span className="num">{formatCents(d.cents)}</span>
                  </span>
                  <button className="btn sm" type="button" onClick={() => act(() => post(`/api/hb/claims/${c.id}/payments`, { groupId: d.groupId, journalId: d.journalId }))}>
                    Koppelen
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="row-actions">
            <button className="btn ghost sm" type="button" onClick={() => act(() => put(`/api/hb/claims/${c.id}`, { closed: true }))}>
              Afsluiten zonder terugbetaling
            </button>
            <button className="btn danger" type="button" onClick={() => act(() => del(`/api/hb/claims/${c.id}`))}>
              Verwijderen
            </button>
          </div>
        </article>
      ))}
      {done.length > 0 && (
        <section className="card" style={{ padding: 0, gap: 0 }}>
          <h2 style={{ padding: '18px 20px 10px' }}>Afgehandeld</h2>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Omschrijving</th>
                  <th>Bij</th>
                  <th className="r">Gevraagd</th>
                  <th className="r">Ontvangen</th>
                  <th>
                    <span className="sr-only">Acties</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {done.map((c) => (
                  <tr key={c.id}>
                    <td className="num">{shortDate(c.date)}</td>
                    <td>{c.description}</td>
                    <td>{c.party}</td>
                    <td className="r num">{formatCents(c.amountCents)}</td>
                    <td className="r num">{formatCents(c.receivedCents)}</td>
                    <td>
                      {c.openCents > 0 && (
                        <button className="btn link" type="button" onClick={() => act(() => put(`/api/hb/claims/${c.id}`, { closed: false }))}>
                          Heropenen
                        </button>
                      )}
                    </td>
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
