import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, post, put } from '../lib/api';
import { shortDate, useMeta } from '../lib/hooks';
import { formatCents } from '../lib/money';
import type { LlmStatus, StarterEntry } from '../lib/types';
import { BeoordelenTabs } from './Beoordelen';

interface StartlistResponse {
  items: StarterEntry[];
  counts: { total: number; done: number; suggested: number };
  llm: LlmStatus;
}

/**
 * The starter list from the old history (snapshot 44d8fe74): one line per counterparty.
 * Marc assigns a category once; from then on the review queue suggests it ("Startlijst").
 */
export function Startlijst() {
  const qc = useQueryClient();
  const meta = useMeta();
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['startlist', filter], queryFn: () => get<StartlistResponse>(`/api/hb/startlist?filter=${filter}`) });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['startlist'] }), qc.invalidateQueries({ queryKey: ['review-queue'] })]);

  const setCategory = async (e: StarterEntry, category: string | null) => {
    setError(null);
    try {
      await put(`/api/hb/startlist/${e.id}`, { category });
      await refresh();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const askBatch = async () => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const r = await post<{ asked: number; proposals: number; remaining: number }>('/api/hb/startlist/suggest', { max: 10 });
      setMsg(`${r.asked} gevraagd, ${r.proposals} voorstellen. Nog ${r.remaining} zonder voorstel.`);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const acceptAll = async () => {
    setBusy(true);
    try {
      const r = await post<{ accepted: number }>('/api/hb/startlist/accept-all');
      setMsg(`${r.accepted} voorstellen overgenomen.`);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const c = q.data?.counts;
  const llm = q.data?.llm;
  const room = llm ? Math.max(0, llm.limit - llm.usedToday) : 0;

  return (
    <>
      <PageHead kicker="Eenmalig: tegenpartijen uit de historie tot oktober 2026" title="Beoordelen">
        {c && c.total > 0 && (
          <div className="statline">
            <span>
              <b>{c.done}</b> van {c.total} ingedeeld
            </span>
            {c.suggested > 0 && (
              <span>
                <b>{c.suggested}</b> voorstellen klaar
              </span>
            )}
          </div>
        )}
      </PageHead>
      <BeoordelenTabs active="startlijst" starterOpen={c ? c.total - c.done : undefined} />

      {q.isError && <Notice kind="bad">{errorText(q.error)}</Notice>}
      {error && <Notice kind="bad">{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}

      {c && c.total === 0 ? (
        <section className="card">
          <h2>Nog geen startlijst</h2>
          <p>De startlijst maak je één keer uit de databasedump in de bewaarde back-up. Neem je de gegevens van het Huishoudboekje over, dan komt de startlijst vanzelf mee. Anders op de VPS:</p>
          <pre style={{ background: 'var(--parel)', padding: 14, borderRadius: 6, overflowX: 'auto', fontSize: 13 }}>
            {`# de oude dump in /data/geld zetten (op de VPS), daarna:
docker compose run --rm migrate npx tsx scripts/hb-cli.ts startlist-import /data/geld/historie.sql.gz`}
          </pre>
          <span className="label">Alleen namen, rekeningnummers en aantallen komen in de lijst; de oude transacties gaan niet terug in Firefly.</span>
        </section>
      ) : (
        <section className="card" style={{ padding: 0, gap: 0 }}>
          <div className="card-head" style={{ padding: '16px 20px', alignItems: 'center' }}>
            <div className="seg" role="group" aria-label="Filter">
              <button type="button" className={filter === 'open' ? 'on' : ''} aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>
                Nog in te delen
              </button>
              <button type="button" className={filter === 'all' ? 'on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                Alles
              </button>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              {llm?.enabled && llm.keyPresent && (
                <button className="btn ghost sm" type="button" onClick={askBatch} disabled={busy || room === 0}>
                  {busy ? 'Bezig…' : `Voorstellen vragen (${Math.min(10, room)})`}
                </button>
              )}
              {c && c.suggested > 0 && (
                <button className="btn sm" type="button" onClick={acceptAll} disabled={busy}>
                  Alle voorstellen overnemen
                </button>
              )}
            </div>
          </div>
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th scope="col">Tegenpartij</th>
                  <th scope="col" className="r">
                    Aantal
                  </th>
                  <th scope="col" className="r">
                    Totaal
                  </th>
                  <th scope="col">Laatst</th>
                  <th scope="col">Categorie</th>
                </tr>
              </thead>
              <tbody>
                {q.isPending && (
                  <tr>
                    <td colSpan={5} className="spinner">
                      Laden…
                    </td>
                  </tr>
                )}
                {q.data?.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty">
                      Alles op de startlijst is ingedeeld.
                    </td>
                  </tr>
                )}
                {q.data?.items.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <div className="party">
                        <b>{e.name}</b>
                        <span className="label">
                          {e.kind === 'inkomst' ? 'Inkomst' : 'Uitgave'}
                          {e.iban ? ` · ${e.iban}` : ''}
                          {e.person ? ' · lijkt een persoon' : ''}
                        </span>
                      </div>
                    </td>
                    <td className="r num">{e.count}×</td>
                    <td className="r num">{formatCents(e.total_cents)}</td>
                    <td className="label">{e.last_date ? shortDate(e.last_date) : '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <select
                          className={`catsel ${e.category ? '' : 'none'}`}
                          value={e.category ?? ''}
                          aria-label={`Categorie ${e.name}`}
                          onChange={(ev) => setCategory(e, ev.target.value || null)}
                        >
                          <option value="">{e.category ? '— geen —' : 'Kies categorie'}</option>
                          {(meta.data?.categories ?? []).map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                              {cat === e.suggested ? ' (voorstel)' : ''}
                            </option>
                          ))}
                        </select>
                        {!e.category && e.suggested && (
                          <button className="btn ghost sm" type="button" onClick={() => setCategory(e, e.suggested)} title={e.reason ?? undefined}>
                            {e.suggested} overnemen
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
      )}
    </>
  );
}
