import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Notice } from '../../components/Shell';
import { errorText, get, post, put } from '../../lib/api';
import { formatEuro } from '../../lib/money';
import type { BdBalansSide, BdHow, BdWvField, OndernemingAangifte } from '../../lib/types';
import { AangifteHead, useYear } from './common';

/**
 * All fields of the Belastingdienst return for the ondernemer, in the order of the screens of the
 * aangifteprogramma: winst-en-verliesrekening, balans, KIA, privé, niet-aftrekbare kosten,
 * toelaatbare reserves, and the winst after ondernemersaftrek and MKB-winstvrijstelling.
 * Whole euros, filled from Moneybird; per field the ledger accounts it holds.
 */
export function Onderneming() {
  const year = useYear();
  return <OndernemingYear key={year} year={year} />;
}

const e0 = (euro: number) => formatEuro(euro, { cents: false });
const c0 = (cents: number) => formatEuro(Math.round(cents / 100), { cents: false });

const HOW_TITLE: Record<BdHow, string> = {
  'eigen keuze': 'Door jou gekozen',
  RGS: 'Op de RGS-code in Moneybird',
  'soort en naam': 'Geen RGS-code: op soort en naam geplaatst, controleer',
};

function OndernemingYear({ year }: { year: number }) {
  const qc = useQueryClient();
  const key = ['ib-onderneming', year];
  const q = useQuery({ queryKey: key, queryFn: () => get<OndernemingAangifte>(`/api/hb/ib/${year}/onderneming/aangifte`) });
  const status = useQuery({ queryKey: ['moneybird-status'], queryFn: () => get<{ configured: boolean }>('/api/hb/ib/moneybird/status'), staleTime: 300_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refetch = async () => {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/hb/ib/${year}/moneybird/import`);
      await Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: ['ib-inputs', year] }), qc.invalidateQueries({ queryKey: ['ib-prefill', year] }), qc.invalidateQueries({ queryKey: ['ib-years'] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const remap = async (ledgerId: string, field: string | null) => {
    setError(null);
    try {
      qc.setQueryData(key, await put<OndernemingAangifte>(`/api/hb/ib/${year}/onderneming/mapping`, { ledgerId, field }));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const r = q.data;
  if (q.isError) {
    return (
      <>
        <AangifteHead year={year} tab="onderneming" />
        <Notice kind="bad">{errorText(q.error)}</Notice>
      </>
    );
  }
  if (!r) {
    return (
      <>
        <AangifteHead year={year} tab="onderneming" />
        <div className="spinner">Laden…</div>
      </>
    );
  }
  if (!r.available || !r.wv) {
    return (
      <>
        <AangifteHead year={year} tab="onderneming" />
        <Notice>
          {r.reason} <Link to={`/aangifte/${year}/voorinvullen`}>Naar Voorinvullen</Link>
        </Notice>
      </>
    );
  }

  const bad = (r.checks ?? []).filter((c) => !c.ok);
  return (
    <>
      <AangifteHead year={year} tab="onderneming" />

      <Gegevens fallbackName={r.administration ?? ''} />

      <section className="row">
        <div className="card dark" style={{ flex: '2 1 420px', gap: 10 }}>
          <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Winst uit onderneming {year} · {r.administration}</span>
          <span className="num" style={{ fontSize: 40, fontWeight: 700, lineHeight: 1 }}>
            {r.winst ? c0(r.winst.belastbareWinst) : e0(r.wv.saldo)}
          </span>
          <span style={{ fontSize: 14, color: 'rgba(255,255,255,.85)' }}>
            {r.winst ? 'belastbare winst na ondernemersaftrek en MKB-winstvrijstelling' : 'saldo winst-en-verliesrekening (vul de correcties in op Aanvullen voor de belastbare winst)'}
          </span>
        </div>
        <div className="card" style={{ flex: '1 1 280px', gap: 10 }}>
          <span className="label">
            Opgehaald uit Moneybird op {r.fetchedAt ? new Date(r.fetchedAt).toLocaleDateString('nl-NL') : '?'}. Alle velden in hele euro’s, in de volgorde van het aangifteprogramma.
          </span>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {status.data?.configured && (
              <button className="btn" type="button" onClick={refetch} disabled={busy}>
                {busy ? 'Ophalen…' : 'Opnieuw ophalen uit Moneybird'}
              </button>
            )}
            <Link className="btn ghost" to={`/aangifte/${year}/invoer#inkomen`}>
              Correcties op Aanvullen
            </Link>
          </div>
        </div>
      </section>

      {error && <Notice kind="bad">{error}</Notice>}

      <section className="card" style={{ gap: 8 }}>
        <h2>Controles</h2>
        {(r.checks ?? []).map((c, i) => (
          <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14 }}>
            <span className={`pill ${c.ok ? 'ok' : 'dif'}`}>{c.ok ? 'klopt' : 'let op'}</span>
            <span>{c.tekst}</span>
          </div>
        ))}
        {bad.length === 0 && <span className="label">Alles sluit aan. Neem de bedragen hieronder over in de aangifte.</span>}
      </section>

      <nav className="tabs" aria-label="Onderdelen" style={{ flexWrap: 'wrap' }}>
        {[
          ['wv', 'Winst-en-verliesrekening'],
          ['balans', 'Balans'],
          ['kia', 'Investeringsaftrek'],
          ['prive', 'Privé'],
          ['niet-aftrekbaar', 'Niet-aftrekbare kosten'],
          ['reserves', 'Toelaatbare reserves'],
          ['winst', 'Winstberekening'],
          ['grootboek', 'Grootboekrekeningen'],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`}>
            {label}
          </a>
        ))}
      </nav>

      <h2 id="wv" style={{ marginTop: 8 }}>
        Winst-en-verliesrekening
      </h2>
      {r.wv.sections.map((s) => (
        <section key={s.key} className="card" style={{ padding: 0, gap: 0 }}>
          <div className="card-head" style={{ padding: '16px 20px' }}>
            <h3 style={{ margin: 0 }}>{s.title}</h3>
          </div>
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 0 }}>
              <tbody>
                {s.fields.map((f) => (
                  <WvRow key={f.key} f={f} />
                ))}
                <tr className="sub">
                  <td>Totaal {s.title.toLowerCase()}</td>
                  <td className="r num" style={{ whiteSpace: 'nowrap' }}>{e0(s.totaal)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <section className="card" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <b style={{ color: 'var(--nacht)' }}>Saldo winst-en-verliesrekening</b>
        <b className="num" style={{ fontSize: 20, color: 'var(--nacht)' }}>
          {e0(r.wv.saldo)}
        </b>
        <span className="label" style={{ flexBasis: '100%' }}>
          Nettowinst in Moneybird: {e0(r.wv.moneybird)}. Kosten vul je positief in; het programma trekt ze af.
        </span>
      </section>

      <h2 id="balans" style={{ marginTop: 8 }}>
        Balans
      </h2>
      {r.balans ? (
        <>
          <BalansCard title="Activa" side={r.balans.activa} year={year} />
          <BalansCard title="Passiva" side={r.balans.passiva} year={year} />
        </>
      ) : (
        <Notice kind="warn">Geen balans uit Moneybird. Haal de cijfers opnieuw op; geeft het token geen toegang tot de balans, neem de balans dan over uit de jaarrekening.</Notice>
      )}

      <section className="row">
        <div className="card" id="kia" style={{ flex: '1 1 340px', gap: 8 }}>
          <h2>Kleinschaligheidsinvesteringsaftrek</h2>
          <KV label="Investeringen in bedrijfsmiddelen (≥ € 450 per stuk)" value={e0(r.kia!.investeringen)} />
          <KV label={r.kia!.bron === 'handmatig' ? 'Investeringsaftrek (zelf ingevuld)' : 'Kleinschaligheidsinvesteringsaftrek'} value={e0(r.kia!.aftrek)} strong />
          {r.kia!.items.length > 0 && <span className="label">Uit Moneybird: {r.kia!.items.map((i) => `${i.name} (${i.date}, ${e0(i.euro)})`).join(', ')}.</span>}
          {r.kia!.teKlein.length > 0 && <span className="label">Telt niet mee (minder dan € 450): {r.kia!.teKlein.map((i) => i.name).join(', ')}.</span>}
        </div>
        <div className="card" id="prive" style={{ flex: '1 1 340px', gap: 8 }}>
          <h2>Privéonttrekkingen en -stortingen</h2>
          {r.prive ? (
            <>
              <KV label={`Ondernemingsvermogen 1 januari ${year}`} value={e0(r.prive.vermogenBegin)} />
              <KV label="+ Winst volgens de boekhouding" value={e0(r.prive.winst)} />
              <KV label={`− Ondernemingsvermogen 31 december ${year}`} value={e0(r.prive.vermogenEind)} />
              <KV label={r.prive.saldo >= 0 ? 'Privéonttrekkingen min privéstortingen' : 'Privéstortingen min privéonttrekkingen'} value={e0(Math.abs(r.prive.saldo))} strong />
              <KV label="Privéonttrekkingen in geld" value={e0(r.prive.onttrekkingen)} />
              <KV label="Overige privéstortingen" value={e0(r.prive.stortingen)} />
              {r.prive.splitsing === 'moneybird' ? (
                <span className="label">
                  Uit de privérekeningen in Moneybird:{' '}
                  {r.prive.priveRekeningen
                    .map((p) => `${p.name} ${[p.onttrekking ? `${e0(p.onttrekking)} eruit` : '', p.storting ? `${e0(p.storting)} erin` : ''].filter(Boolean).join(', ') || e0(0)}`)
                    .join('; ')}
                  .{r.prive.verschil !== 0 && ` Ze verklaren het saldo niet: verschil ${e0(r.prive.verschil)}, zie de controles.`}
                </span>
              ) : (
                <span className="label">Alleen het saldo is bekend; het staat aan de kant waar het uitkomt. Zie de controles bovenaan.</span>
              )}
              {r.prive.bijtellingAuto > 0 && <span className="label">Privégebruik auto van de zaak ({e0(r.prive.bijtellingAuto)}) telt als onttrekking in natura en staat bij de winstcorrecties.</span>}
            </>
          ) : (
            <span className="empty">Volgt uit de balans; die ontbreekt nog.</span>
          )}
        </div>
      </section>

      <section className="row">
        <div className="card" id="niet-aftrekbaar" style={{ flex: '1 1 340px', gap: 8 }}>
          <h2>Niet-aftrekbare kosten en lasten</h2>
          {!r.nietAftrekbaar!.ingevuld ? (
            <span className="empty">
              Nog niet ingevuld. <Link to={`/aangifte/${year}/invoer#inkomen`}>Vul de correcties in op Aanvullen</Link>.
            </span>
          ) : r.nietAftrekbaar!.regels.length === 0 ? (
            <span className="empty">Geen.</span>
          ) : (
            <>
              {r.nietAftrekbaar!.regels.map((l, i) => (
                <KV key={i} label={l.omschrijving} value={e0(l.euro)} />
              ))}
              <KV label="Totaal niet-aftrekbaar" value={e0(r.nietAftrekbaar!.totaal)} strong />
            </>
          )}
        </div>
        <div className="card" id="reserves" style={{ flex: '1 1 340px', gap: 8 }}>
          <h2>Wijzigingen in toelaatbare reserves</h2>
          {r.reserves!.regels.length === 0 ? (
            <span className="empty">Geen herinvesterings- of kostenegalisatiereserve op de balans: niets in te vullen.</span>
          ) : (
            r.reserves!.regels.map((l) => <KV key={l.label} label={`${l.label}: ${e0(l.begin)} → ${e0(l.end)}`} value={`${l.mutatie >= 0 ? 'toevoeging' : 'vrijval'} ${e0(Math.abs(l.mutatie))}`} />)
          )}
        </div>
      </section>

      <section className="card" id="winst" style={{ gap: 8 }}>
        <h2>Winstberekening</h2>
        {r.winst ? (
          <>
            {r.winst.correcties && (
              <>
                <KV label="Saldo winst-en-verliesrekening" value={c0(r.winst.correcties.commercieleWinst)} />
                {r.winst.correcties.gemengdBijtelling > 0 && <KV label="+ Niet-aftrekbaar deel gemengde kosten" value={c0(r.winst.correcties.gemengdBijtelling)} />}
                {r.winst.correcties.bijtellingAuto > 0 && <KV label="+ Privégebruik auto" value={c0(r.winst.correcties.bijtellingAuto)} />}
                {r.winst.correcties.overigeTotaal !== 0 && <KV label="+ Overige correcties" value={c0(r.winst.correcties.overigeTotaal)} />}
                {r.winst.correcties.investeringsaftrek > 0 && <KV label="− Investeringsaftrek" value={c0(r.winst.correcties.investeringsaftrek)} />}
              </>
            )}
            <KV label="Fiscale winst" value={c0(r.winst.winst)} strong />
            <KV label={`− Zelfstandigenaftrek${r.winst.urencriterium ? '' : ' (geen urencriterium)'}`} value={c0(r.winst.zelfstandigenaftrek)} />
            {r.winst.startersaftrek > 0 && <KV label="− Startersaftrek" value={c0(r.winst.startersaftrek)} />}
            <KV label="− MKB-winstvrijstelling" value={c0(r.winst.mkbWinstvrijstelling)} />
            <KV label="Belastbare winst uit onderneming" value={c0(r.winst.belastbareWinst)} strong />
          </>
        ) : (
          <span className="empty">
            Vul de winst of de correcties in op <Link to={`/aangifte/${year}/invoer#inkomen`}>Aanvullen</Link>.
          </span>
        )}
      </section>

      <section className="card" id="grootboek" style={{ padding: 0, gap: 0 }}>
        <div className="card-head" style={{ padding: '16px 20px', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
          <h2>Grootboekrekeningen</h2>
          <span className="label">Welk veld elke rekening vult. Staat er een verkeerd, kies het goede veld; die keuze blijft bewaard voor volgende jaren.</span>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Grootboekrekening</th>
                <th scope="col">Hoe</th>
                <th scope="col" className="r">
                  Bedrag
                </th>
                <th scope="col">Veld bij de Belastingdienst</th>
              </tr>
            </thead>
            <tbody>
              {(r.ledgers ?? []).map((l, i) => {
                const opts = l.where === 'wv' ? r.fields!.wv.map((f) => ({ key: f.key, label: f.label, group: f.section })) : r.fields!.balans;
                const groups = [...new Set(opts.map((o) => o.group))];
                return (
                  <tr key={`${l.where}-${l.id ?? i}`}>
                    <td>
                      {l.name}
                      {l.rgs && <span className="label"> · {l.rgs}</span>}
                    </td>
                    <td>
                      <span className={`pill ${l.how === 'soort en naam' ? 'dif' : l.how === 'eigen keuze' ? 'ok' : 'open'}`} title={HOW_TITLE[l.how]}>
                        {l.how}
                      </span>
                    </td>
                    <td className="r num" style={{ whiteSpace: 'nowrap' }}>{e0(l.euro)}</td>
                    <td>
                      <select className="ctl" aria-label={`Veld voor ${l.name}`} value={l.field} disabled={!l.id} onChange={(e) => l.id && remap(l.id, e.target.value)}>
                        {groups.map((g) => (
                          <optgroup key={g} label={g}>
                            {opts
                              .filter((o) => o.group === g)
                              .map((o) => (
                                <option key={o.key} value={o.key}>
                                  {o.label}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                      {l.how === 'eigen keuze' && l.id && (
                        <button className="btn sm ghost" type="button" style={{ marginLeft: 8 }} onClick={() => remap(l.id!, null)}>
                          Automatisch
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function KV({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, fontSize: 14, fontWeight: strong ? 700 : 400, color: strong ? 'var(--nacht)' : undefined, borderTop: strong ? '1px solid var(--parel)' : undefined, paddingTop: strong ? 6 : 0 }}>
      <span>{label}</span>
      <span className="num" style={{ whiteSpace: 'nowrap' }}>
        {value}
      </span>
    </div>
  );
}

function WvRow({ f }: { f: BdWvField }) {
  return (
    <tr>
      <td style={{ whiteSpace: 'normal', minWidth: 180 }}>
        {f.sources.length ? (
          <details>
            <summary style={{ cursor: 'pointer' }}>{f.label}</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {f.sources.map((s, i) => (
                <li key={i} title={HOW_TITLE[s.how]}>
                  {s.name}: {c0(s.cents)} {s.how === 'soort en naam' && <span className="warn">(controleer)</span>}
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <span style={{ color: 'var(--label)' }}>{f.label}</span>
        )}
      </td>
      <td className="r num" style={{ verticalAlign: 'top', whiteSpace: 'nowrap', color: f.euro ? undefined : 'var(--label)' }}>
        {e0(f.euro)}
      </td>
    </tr>
  );
}

function BalansCard({ title, side, year }: { title: string; side: BdBalansSide; year: number }) {
  return (
    <section className="card" style={{ padding: 0, gap: 0 }}>
      <div className="card-head" style={{ padding: '16px 20px' }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
      </div>
      <div className="table-wrap">
        <table className="data" style={{ minWidth: 0 }}>
          <thead>
            <tr>
              <th scope="col">Post</th>
              <th scope="col" className="r">
                1-1-{year}
              </th>
              <th scope="col" className="r">
                31-12-{year}
              </th>
            </tr>
          </thead>
          <tbody>
            {side.groups.map((g) => (
              <BalansGroup key={g.group} g={g} />
            ))}
            <tr className="sub">
              <td>Totaal {title.toLowerCase()}</td>
              <td className="r num" style={{ whiteSpace: 'nowrap' }}>{e0(side.begin)}</td>
              <td className="r num" style={{ whiteSpace: 'nowrap' }}>{e0(side.end)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function BalansGroup({ g }: { g: BdBalansSide['groups'][number] }) {
  return (
    <>
      <tr>
        <td colSpan={3} className="label" style={{ paddingTop: 12 }}>
          {g.group}
        </td>
      </tr>
      {g.fields.map((f) => (
        <tr key={f.key}>
          <td style={{ whiteSpace: 'normal', minWidth: 160 }}>
            {f.sources.length ? (
              <details>
                <summary style={{ cursor: 'pointer' }}>{f.label}</summary>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {f.sources.map((s) => (
                    <li key={s.ledgerId} title={HOW_TITLE[s.how]}>
                      {s.name}: {c0(s.begin)} → {c0(s.end)} {s.how === 'soort en naam' && <span className="warn">(controleer)</span>}
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <span style={{ color: 'var(--label)' }}>{f.label}</span>
            )}
          </td>
          <td className="r num" style={{ verticalAlign: 'top', whiteSpace: 'nowrap', color: f.begin ? undefined : 'var(--label)' }}>
            {e0(f.begin)}
          </td>
          <td className="r num" style={{ verticalAlign: 'top', whiteSpace: 'nowrap', color: f.end ? undefined : 'var(--label)' }}>
            {e0(f.end)}
          </td>
        </tr>
      ))}
    </>
  );
}

interface Gegevens {
  naam: string;
  kvk: string;
  adres: string;
  rechtsvorm: 'eenmanszaak' | 'vof' | 'maatschap' | 'cv' | 'anders';
  branche: string;
  begindatum: string;
  kalenderjaar: boolean;
}

/** Algemene gegevens onderneming: entered once, used every year (Gegevens onderneming in the return). */
function Gegevens({ fallbackName }: { fallbackName: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['onderneming-gegevens'], queryFn: () => get<{ gegevens: Gegevens }>('/api/hb/ib/onderneming/gegevens') });
  const [draft, setDraft] = useState<Gegevens | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const g = draft ?? q.data?.gegevens;
  if (!g) return null;
  const empty = !q.data?.gegevens.kvk;
  const set = (p: Partial<Gegevens>) => setDraft({ ...g, ...p });
  const save = async () => {
    setMsg(null);
    try {
      await put('/api/hb/ib/onderneming/gegevens', { ...g, naam: g.naam || fallbackName });
      setDraft(null);
      setMsg('Opgeslagen; geldt voor elk jaar.');
      await qc.invalidateQueries({ queryKey: ['onderneming-gegevens'] });
    } catch (err) {
      setMsg(errorText(err));
    }
  };
  return (
    <section className="card" id="gegevens" style={{ gap: 12 }}>
      <div className="card-head">
        <h2>Algemene gegevens onderneming</h2>
        <span className="pill zelf">Zelf invullen</span>
        <button type="button" className="btn link sm" onClick={() => setOpen((o) => !o)} aria-expanded={open || empty}>
          {open || empty ? 'Sluiten' : 'Aanpassen'}
        </button>
      </div>
      {!(open || empty) ? (
        <span className="label">
          {g.naam || fallbackName} · KvK {g.kvk || '—'} · {g.rechtsvorm}
          {g.begindatum ? ` · sinds ${new Date(`${g.begindatum}T12:00:00`).toLocaleDateString('nl-NL')}` : ''}
        </span>
      ) : (
        <div className="grid2">
          <div className="field">
            <label htmlFor="og-naam">Naam</label>
            <input id="og-naam" className="ctl" value={g.naam} placeholder={fallbackName} onChange={(e) => set({ naam: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="og-kvk">KvK-nummer</label>
            <input id="og-kvk" className="ctl" inputMode="numeric" maxLength={8} value={g.kvk} onChange={(e) => set({ kvk: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div className="field">
            <label htmlFor="og-adres">Vestigingsadres</label>
            <input id="og-adres" className="ctl" value={g.adres} onChange={(e) => set({ adres: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="og-rv">Rechtsvorm</label>
            <select id="og-rv" className="ctl" value={g.rechtsvorm} onChange={(e) => set({ rechtsvorm: e.target.value as Gegevens['rechtsvorm'] })}>
              <option value="eenmanszaak">Eenmanszaak</option>
              <option value="vof">Vof</option>
              <option value="maatschap">Maatschap</option>
              <option value="cv">Cv</option>
              <option value="anders">Anders</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="og-br">Branche</label>
            <input id="og-br" className="ctl" value={g.branche} onChange={(e) => set({ branche: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="og-bd">Begonnen op</label>
            <input id="og-bd" type="date" className="ctl" value={g.begindatum} onChange={(e) => set({ begindatum: e.target.value })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={g.kalenderjaar} onChange={(e) => set({ kalenderjaar: e.target.checked })} />
            Boekjaar is het kalenderjaar
          </label>
          <div className="row-actions">
            <button type="button" className="btn" onClick={save}>
              Opslaan
            </button>
            {msg && <span className="label">{msg}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
