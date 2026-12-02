import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Notice } from '../../components/Shell';
import { errorText, get } from '../../lib/api';
import { formatEuro } from '../../lib/money';
import { AangifteHead, useYear } from './common';

type Herkomst = 'vooraf' | 'zelf' | 'vraag';
interface Item {
  veld: string;
  euro: number | null;
  antwoord: string | null;
  herkomst: Herkomst;
  bron: string;
  status: 'klaar' | 'ontbreekt' | 'controleren';
  link?: string;
}
interface Onderdeel {
  key: string;
  titel: string;
  uitleg?: string;
  items: Item[];
}
interface ZelfInvullen {
  year: number;
  onderdelen: Onderdeel[];
  telling: { zelf: number; vooraf: number; ontbreekt: number };
}

export const HERKOMST_LABEL: Record<Herkomst, string> = { vooraf: 'Vooraf ingevuld — ter controle', zelf: 'Zelf invullen', vraag: 'Vraag beantwoorden' };

/**
 * "Wat vul je zelf in": everything to fill in in the online aangifte, in its order, with the amount
 * or answer from the app and per field whether the Belastingdienst already fills it in.
 */
export function ZelfInvullen() {
  const year = useYear();
  const q = useQuery({ queryKey: ['zelf-invullen', year], queryFn: () => get<ZelfInvullen>(`/api/hb/ib/${year}/zelf-invullen`) });
  const [onlyZelf, setOnlyZelf] = useState(false);
  const d = q.data;
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => undefined);

  return (
    <>
      <AangifteHead year={year} tab="zelf-invullen" />
      {q.isError && <Notice kind="bad">{errorText(q.error)}</Notice>}
      <Notice>
        Leg dit overzicht naast het aangifteprogramma. Per onderdeel staat wat je zelf invult, met het bedrag uit de app en waar het vandaan komt. Wat de Belastingdienst vooraf invult, staat er alleen ter controle bij.
      </Notice>
      {d && (
        <section className="card" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 32, alignItems: 'center' }}>
          <div className="zi-veld">
            <span className="label">Zelf invullen of beantwoorden</span>
            <span className="bignum">{d.telling.zelf}</span>
          </div>
          <div className="zi-veld">
            <span className="label">Vooraf ingevuld (controleren)</span>
            <span className="bignum">{d.telling.vooraf}</span>
          </div>
          <div className="zi-veld">
            <span className="label">Ontbreekt nog</span>
            <span className={`bignum ${d.telling.ontbreekt ? 'bad' : ''}`}>{d.telling.ontbreekt}</span>
          </div>
          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', marginLeft: 'auto' }}>
            <input type="checkbox" checked={onlyZelf} onChange={(e) => setOnlyZelf(e.target.checked)} />
            Alleen wat ik zelf invul
          </label>
        </section>
      )}
      {q.isPending && <div className="spinner">Laden…</div>}
      {d?.onderdelen
        .map((o) => ({ ...o, items: onlyZelf ? o.items.filter((x) => x.herkomst !== 'vooraf') : o.items }))
        .filter((o) => o.items.length)
        .map((o, i) => {
        const items = o.items;
        return (
          <section className="card" key={o.key} style={{ padding: 0, gap: 0 }} id={o.key}>
            <div style={{ padding: '18px 20px 10px' }}>
              <h2>
                {i + 1}. {o.titel}
              </h2>
              {o.uitleg && <p className="label">{o.uitleg}</p>}
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Veld in de aangifte</th>
                    <th className="r">Bedrag of antwoord</th>
                    <th>Herkomst</th>
                    <th>Bron</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, j) => {
                    const value = it.euro !== null ? formatEuro(it.euro) : (it.antwoord ?? '—');
                    return (
                      <tr key={j}>
                        <td>
                          <div className="zi-veld">
                            <span>{it.veld}</span>
                            {it.status !== 'klaar' && <span className={`pill ${it.status === 'ontbreekt' ? 'bad' : 'open'}`}>{it.status === 'ontbreekt' ? 'Ontbreekt' : 'Controleren'}</span>}
                          </div>
                        </td>
                        <td className="r num">
                          <button type="button" className="btn link" title="Kopiëren" onClick={() => copy(it.euro !== null ? String(it.euro) : (it.antwoord ?? ''))}>
                            {value}
                          </button>
                        </td>
                        <td>
                          <span className={`pill ${it.herkomst}`}>{HERKOMST_LABEL[it.herkomst]}</span>
                        </td>
                        <td>{it.link ? <Link to={it.link}>{it.bron}</Link> : it.bron}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
