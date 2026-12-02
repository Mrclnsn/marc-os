import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EuroField } from '../components/EuroInput';
import { Notice, PageHead } from '../components/Shell';
import { del, errorText, get, post } from '../lib/api';
import { shortDate, useMeta } from '../lib/hooks';
import { formatCents } from '../lib/money';
import { BalanceChart } from './Overzicht';

interface Line {
  naam: string;
  soort: string;
  cents: number;
  bron: 'rekening' | 'waardering' | 'handmatig';
  datum?: string;
  id?: number | string;
}
interface Vermogen {
  datum: string;
  bezittingen: Line[];
  schulden: Line[];
  bezittingenCents: number;
  schuldenCents: number;
  nettoCents: number;
  reeks: { datum: string; bezittingenCents: number; schuldenCents: number; nettoCents: number }[];
}

/** Vermogen: bezittingen en schulden (bouwplan 5.4), with the net worth over time. */
export function Vermogen() {
  const qc = useQueryClient();
  const meta = useMeta();
  const q = useQuery({ queryKey: ['vermogen'], queryFn: () => get<Vermogen>('/api/hb/vermogen?months=12') });
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | 'bezitting' | 'schuld'>(null);
  const d = q.data;
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['vermogen'] });
      setAdding(null);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <PageHead kicker={d ? `Stand ${shortDate(d.datum)}` : ''} title="Vermogen">
        <button className="btn ghost" type="button" onClick={() => setAdding(adding === 'bezitting' ? null : 'bezitting')} aria-expanded={adding === 'bezitting'}>
          Bezitting toevoegen
        </button>
        <button className="btn" type="button" onClick={() => setAdding(adding === 'schuld' ? null : 'schuld')} aria-expanded={adding === 'schuld'}>
          Schuld toevoegen
        </button>
      </PageHead>
      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}
      {adding && <ExtraForm soort={adding} today={meta.data?.today ?? ''} onSave={(body, firefly) => act(() => post(firefly ? '/api/hb/vermogen/schulden' : '/api/hb/vermogen/extra', body))} />}

      {d && (
        <section className="card" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 32 }}>
          <div className="zi-veld">
            <span className="label">Bezittingen</span>
            <span className="bignum">{formatCents(d.bezittingenCents)}</span>
          </div>
          <div className="zi-veld">
            <span className="label">Schulden</span>
            <span className="bignum">{formatCents(d.schuldenCents)}</span>
          </div>
          <div className="zi-veld">
            <span className="label">Nettovermogen</span>
            <span className={`bignum ${d.nettoCents < 0 ? 'bad' : ''}`}>{formatCents(d.nettoCents)}</span>
          </div>
        </section>
      )}
      {d && d.reeks.length > 1 && (
        <section className="card">
          <h2>Nettovermogen per maand</h2>
          <BalanceChart series={[{ id: 'netto', name: 'Nettovermogen', role: null, points: d.reeks.map((r) => ({ date: r.datum, cents: r.nettoCents })) }]} />
        </section>
      )}
      <Notice>
        Nettovermogen = saldi van de rekeningen + laatste waardering van bezittingen − schulden. Een beleggingsrekening telt één keer: het geldsaldo plus de waarde van de beleggingen (Rekeningen → waarde op een datum).
      </Notice>
      {d &&
        ([
          ['Bezittingen', d.bezittingen],
          ['Schulden', d.schulden],
        ] as const).map(([title, list]) => (
          <section className="card" key={title} style={{ padding: 0, gap: 0 }}>
            <h2 style={{ padding: '18px 20px 10px' }}>{title}</h2>
            {list.length === 0 ? (
              <p className="empty" style={{ padding: '0 20px 18px' }}>
                Geen.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Naam</th>
                      <th>Soort</th>
                      <th>Bron</th>
                      <th className="r">Bedrag</th>
                      <th>
                        <span className="sr-only">Actie</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((l, i) => (
                      <tr key={`${l.naam}-${i}`}>
                        <td>{l.naam}</td>
                        <td>{l.soort}</td>
                        <td>
                          {l.bron === 'rekening' ? 'rekening' : l.bron === 'waardering' ? `waardering ${l.datum ? shortDate(l.datum) : ''}` : `handmatig ${l.datum ? shortDate(l.datum) : ''}`}
                        </td>
                        <td className="r num">{formatCents(l.cents)}</td>
                        <td>
                          {l.bron === 'handmatig' && (
                            <button className="btn danger" type="button" onClick={() => act(() => del(`/api/hb/vermogen/extra/${l.id}`))}>
                              Verwijderen
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))}
    </>
  );
}

function ExtraForm({ soort, today, onSave }: { soort: 'bezitting' | 'schuld'; today: string; onSave: (body: unknown, firefly: boolean) => void }) {
  const [naam, setNaam] = useState('');
  const [kind, setKind] = useState(soort === 'bezitting' ? 'woning' : 'mortgage');
  const [bedrag, setBedrag] = useState<number | null>(null);
  const [datum, setDatum] = useState(today);
  const [rente, setRente] = useState('');
  const firefly = soort === 'schuld' && kind !== 'handmatig';
  return (
    <form
      className="card inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (soort === 'bezitting') onSave({ naam, soort: kind, bedrag: bedrag ?? 0, datum }, false);
        else if (firefly) onSave({ naam, soort: kind, saldo: bedrag, rente: rente ? Number(rente.replace(',', '.')) : null, datum }, true);
        else onSave({ naam, soort: 'schuld', bedrag: bedrag ?? 0, datum, rente: rente ? Number(rente.replace(',', '.')) : null }, false);
      }}
    >
      <div className="field">
        <label htmlFor="x-naam">Naam</label>
        <input id="x-naam" className="ctl" value={naam} onChange={(e) => setNaam(e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="x-soort">Soort</label>
        <select id="x-soort" className="ctl" value={kind} onChange={(e) => setKind(e.target.value)}>
          {soort === 'bezitting' ? (
            <>
              <option value="woning">Woning (WOZ- of marktwaarde)</option>
              <option value="bezitting">Andere bezitting (auto, kunst, …)</option>
            </>
          ) : (
            <>
              <option value="mortgage">Hypotheek (rekening in het huishoudboekje)</option>
              <option value="loan">Lening (rekening in het huishoudboekje)</option>
              <option value="debt">Andere schuld (rekening in het huishoudboekje)</option>
              <option value="handmatig">Alleen een stand (studieschuld, lening bij familie)</option>
            </>
          )}
        </select>
      </div>
      <EuroField label={soort === 'bezitting' ? 'Waarde' : 'Openstaand'} value={bedrag} onChange={setBedrag} nullable />
      <div className="field">
        <label htmlFor="x-datum">Op datum</label>
        <input id="x-datum" type="date" className="ctl" value={datum} onChange={(e) => setDatum(e.target.value)} required />
      </div>
      {soort === 'schuld' && (
        <div className="field">
          <label htmlFor="x-rente">Rente % per jaar</label>
          <input id="x-rente" className="ctl" inputMode="decimal" value={rente} onChange={(e) => setRente(e.target.value)} />
        </div>
      )}
      <button className="btn" type="submit" disabled={!naam || !bedrag}>
        Opslaan
      </button>
      {firefly && (
        <span className="label" style={{ flexBasis: '100%' }}>
          Een hypotheek of lening komt als schuldrekening in het huishoudboekje; aflossingen boek je als overboeking naar die rekening.
        </span>
      )}
    </form>
  );
}
