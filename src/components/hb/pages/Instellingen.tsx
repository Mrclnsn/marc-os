import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Notice, PageHead, useLevel } from '../components/Shell';
import { errorText, get, post, put, uploadFile } from '../lib/api';
import { useMeta } from '../lib/hooks';
import type { LlmStatus } from '../lib/types';
import { when } from './Meldingen';
import { ibLabel } from '../lib/ib';

interface LlmResponse {
  status: LlmStatus;
  log: { at: string; cp_key: string; model: string; purpose: string; result: string; error: string | null }[];
  perDay: { day: string; n: number }[];
  acceptance: { taken: number | null; overruled: number | null; total: number };
}
const isoDay = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });

export function Instellingen() {
  const qc = useQueryClient();
  const meta = useMeta();
  const llm = useQuery({ queryKey: ['settings-llm'], queryFn: () => get<LlmResponse>('/api/hb/settings/llm') });
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [newCat, setNewCat] = useState('');
  const level = useLevel();

  const act = async (fn: () => Promise<unknown>, done?: string, keys: string[][] = []) => {
    setError(null);
    setMsg(null);
    try {
      await fn();
      if (done) setMsg(done);
      await Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: k })));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const s = llm.data?.status;
  const acc = llm.data?.acceptance;
  return (
    <>
      <PageHead kicker="Eén gebruiker · wijzigingen gelden direct" title="Instellingen" />
      {error && <Notice kind="bad">{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}

      <section className="card">
        <h2>Gebruiksniveau</h2>
        <p className="label">Overzicht toont de dagelijkse schermen, budgetten, vaste lasten, spaardoelen en tegoeden. Volledig beheer voegt regels, terug te vragen bedragen, vermogen en de aangifte toe. Er gaat niets verloren als je wisselt.</p>
        <div className="seg" role="group" aria-label="Gebruiksniveau">
          {(['overzicht', 'volledig'] as const).map((l) => (
            <button key={l} type="button" className={level.data?.level === l ? 'on' : ''} aria-pressed={level.data?.level === l} onClick={() => act(() => put('/api/hb/settings/level', { level: l }), l === 'overzicht' ? 'Niveau: Overzicht.' : 'Niveau: Volledig beheer.', [['level']])}>
              {l === 'overzicht' ? 'Overzicht' : 'Volledig beheer'}
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <h2>Taalmodel voor voorstellen</h2>
            <span className="label">Categorievoorstellen voor tegenpartijen zonder historie, en de beslissing of een transactie een post voor de aangifte is (gift, zorgkosten…). Een aangiftepost telt pas als jij hem bevestigt. Uit = regels, historie, startlijst en de vaste aangifteregels werken gewoon door.</span>
          </div>
          {s && (
            <button type="button" className={`sw ${s.enabled ? 'on' : ''}`} role="switch" aria-checked={s.enabled} aria-label="Taalmodel aan of uit" onClick={() => act(() => put('/api/hb/settings/llm', { enabled: !s.enabled }), undefined, [['settings-llm'], ['review-queue']])}>
              <i />
            </button>
          )}
        </div>
        {s && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16 }}>
              <div className="kv">
                <span>Model</span>
                <b style={{ color: 'var(--nacht)' }}>{s.model}</b>
              </div>
              <div className="kv">
                <span>Daglimiet</span>
                <b className="num" style={{ color: 'var(--nacht)' }}>
                  {s.limit} vragen
                </b>
              </div>
              <div className="kv">
                <span>Vandaag gebruikt</span>
                <b className="num" style={{ color: 'var(--nacht)' }}>
                  {s.usedToday} van {s.limit}
                </b>
                <div className="bar" style={{ marginTop: 4 }}>
                  <i style={{ width: `${Math.min(100, Math.round((s.usedToday / Math.max(1, s.limit)) * 100))}%` }} />
                </div>
              </div>
              <div className="kv">
                <span>API-sleutel</span>
                <b style={{ color: s.keyPresent ? 'var(--nacht)' : 'var(--warn)' }}>{s.keyPresent ? 'Aanwezig' : 'Ontbreekt (ANTHROPIC_API_KEY in .env)'}</b>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', paddingTop: 14, borderTop: '1px solid var(--parel)', fontSize: 14 }}>
              <span>Gedeeld per vraag: naam tegenpartij, omschrijving met gemaskeerde nummers, afgerond bedrag, soort. Nooit IBAN's, rekeningnamen of saldi.</span>
              <button className="btn link sm" type="button" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog}>
                {showLog ? 'Log verbergen' : 'Log bekijken'}
              </button>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', paddingTop: 14, borderTop: '1px solid var(--parel)' }}>
              <span style={{ fontSize: 14 }}>Tegenpartijen die op een persoon lijken niet naar het taalmodel sturen</span>
              <button type="button" className={`sw ${s.skipPersons ? 'on' : ''}`} role="switch" aria-checked={s.skipPersons} aria-label="Personen overslaan" onClick={() => act(() => put('/api/hb/settings/llm', { skipPersons: !s.skipPersons }), undefined, [['settings-llm']])}>
                <i />
              </button>
            </div>
            {acc && acc.total > 0 && (
              <span className="label">
                Voorstellen van het taalmodel: {acc.taken ?? 0} overgenomen, {acc.overruled ?? 0} aangepast, {acc.total} tegenpartijen in totaal.
              </span>
            )}
            {showLog && (
              <div className="table-wrap" id="log">
                <table className="data" style={{ minWidth: 560 }}>
                  <thead>
                    <tr>
                      <th scope="col">Tijd</th>
                      <th scope="col">Tegenpartij (sleutel)</th>
                      <th scope="col">Waarvoor</th>
                      <th scope="col">Resultaat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {llm.data!.log.length === 0 && (
                      <tr>
                        <td colSpan={4} className="empty">
                          Nog niets gevraagd.
                        </td>
                      </tr>
                    )}
                    {llm.data!.log.map((l, i) => (
                      <tr key={i}>
                        <td className="label">{when(l.at)}</td>
                        <td>{l.cp_key}</td>
                        <td>{l.purpose === 'startlijst' ? 'Startlijst' : 'Beoordelen'}</td>
                        <td className={l.result === 'fout' ? 'bad' : ''}>{l.result === 'ok' ? 'Voorstel' : l.result === 'geen' ? 'Geen voorstel' : `Fout: ${l.error ?? ''}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <span className="label">Alleen de sleutel van de tegenpartij en het resultaat worden bewaard, niet de vraag of het antwoord.</span>
              </div>
            )}
          </>
        )}
      </section>

      <section className="card">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2>Categorieën en aangifteposten</h2>
          <span className="label">Het taalmodel kiest uit de vaste huishoudcategorieën en beslist of een transactie een IB-post is (gift, zorgkosten, lijfrente…); de vaste regels en registers gaan als feiten mee en beslissen alleen als het taalmodel uit staat. Een IB-post telt pas als jij hem bevestigt. Hernoemen of samenvoegen doe je in Firefly.</span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {meta.data?.categories.map((c) => (
            <span key={c} className="pill ok" style={{ height: 30, fontSize: 14, fontWeight: 400 }}>
              {c}
            </span>
          ))}
        </div>
        {meta.data?.missingCategories.length ? (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="warn" style={{ fontSize: 14 }}>
              Ontbreekt in Firefly: {meta.data.missingCategories.join(', ')}
            </span>
            <button className="btn ghost sm" type="button" onClick={() => act(() => post('/api/hb/settings/categories', { missing: true }), 'Categorieën aangemaakt in Firefly.', [['meta']])}>
              Aanmaken in Firefly
            </button>
          </div>
        ) : null}
        <form
          style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (newCat.trim()) void act(() => post('/api/hb/settings/categories', { name: newCat.trim() }), `Categorie “${newCat.trim()}” aangemaakt.`, [['meta']]).then(() => setNewCat(''));
          }}
        >
          <div className="field" style={{ flex: '0 1 280px' }}>
            <label htmlFor="nc" className="label" style={{ fontWeight: 400 }}>
              Extra categorie (niet voor het taalmodel)
            </label>
            <input id="nc" className="ctl sm" value={newCat} maxLength={100} onChange={(e) => setNewCat(e.target.value)} />
          </div>
          <button className="btn ghost sm" type="submit" disabled={!newCat.trim()}>
            + Categorie
          </button>
        </form>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {meta.data?.ibTags.map((t) => (
            <span key={t} className="tag" title={`Tag in Firefly: ${t}`}>
              {ibLabel(t)}
            </span>
          ))}
        </div>
      </section>

      <AnbiCard />

      <section className="card">
        <h2>Beveiliging</h2>
        <p className="label">Inloggen, de authenticator-app en uitloggen regel je in Marc OS zelf, onder Instellingen. De geldmodule gebruikt dezelfde sessie.</p>
      </section>
    </>
  );
}

/** The ANBI register: read in the open data file of the Belastingdienst (once a year). */
function AnbiCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['anbi'], queryFn: () => get<{ status: { count: number; at: string | null; filename: string | null } }>('/api/hb/anbi') });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const st = q.data?.status;
  const read = async (f: File) => {
    setBusy(true);
    setError(null);
    try {
      await uploadFile('/api/hb/anbi/import', f, { filename: f.name });
      await qc.invalidateQueries({ queryKey: ['anbi'] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const old = st?.at ? Date.now() - Date.parse(st.at) > 365 * 86_400_000 : false;
  return (
    <section className="card">
      <div className="card-head">
        <h2>ANBI-register</h2>
        <span className={`pill ${st?.count ? (old ? 'warn' : 'ok') : 'warn'}`}>{st?.count ? `${st.count.toLocaleString('nl-NL')} instellingen` : 'Nog niet ingelezen'}</span>
      </div>
      <span className="label">
        Voor de aangifte: giften aan een instelling uit het register herkent de app als gift, en een gift aan een instelling die er niet in staat krijgt een waarschuwing (alleen giften aan
        een ANBI zijn aftrekbaar). Download het open-databestand bij de Belastingdienst ("Open data ANBI", CSV of Excel) en lees het hier in; eens per jaar is genoeg. De app zoekt niets online op
        per transactie.
      </span>
      {st?.at && (
        <span className="label">
          Ingelezen op {isoDay(st.at)} uit {st.filename}
          {old ? ' — ouder dan een jaar, lees het opnieuw in.' : '.'}
        </span>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="btn sm" style={{ cursor: 'pointer' }}>
          {busy ? 'Inlezen…' : st?.count ? 'Opnieuw inlezen' : 'Bestand inlezen'}
          <input
            type="file"
            className="sr-only"
            accept=".csv,.txt,.xlsx"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void read(f);
            }}
          />
        </label>
        <a className="btn link sm" href="https://belastingdienst.nl/wps/wcm/connect/bldcontentnl/themaoverstijgend/brochures_en_publicaties/open_data_anbi" target="_blank" rel="noopener noreferrer">
          Naar de open data van de Belastingdienst
        </a>
      </div>
      {error && <span className="bad">{error}</span>}
    </section>
  );
}
