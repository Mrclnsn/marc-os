import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Notice } from '../../components/Shell';
import { errorText, get, post, put, uploadFile } from '../../lib/api';
import { formatCents } from '../../lib/money';
import type { Found, PrefillItem, PrefillResponse, PrefillRubriek } from '../../lib/types';
import { AangifteHead, useYear } from './common';
import { SlotRow } from './SlotRow';

/**
 * Aangifte → Voorinvullen (step 1): everything the app can fill in from the bank link, the old
 * history and Moneybird, per part of the return, with the documents to upload for it. Unclear items
 * get a review ("telt mee" + toelichting). Only after this comes Aanvullen (manual input).
 */
/**
 * Per onderdeel: does the Belastingdienst fill it in beforehand (then the app's amount is only a
 * check) or does the user fill it in (then the app delivers the amount)? As seen in the portal 2025.
 */
const HERKOMST: Record<string, ['vooraf' | 'zelf', string]> = {
  onderneming: ['zelf', 'Winst-en-verliesrekening, balans en winstberekening vul je zelf in (tab Onderneming).'],
  loon: ['vooraf', 'Loon en loonheffing staan vooraf ingevuld; de jaaropgave is de controle.'],
  bank: ['vooraf', 'Nederlandse rekeningen staan vooraf ingevuld; buitenlandse rekeningen en ontbrekende rekeningen vul je zelf in.'],
  beleggingen: ['vooraf', 'De meeste Nederlandse beleggingsrekeningen staan vooraf ingevuld; buitenlandse brokers vul je zelf in.'],
  zorg: ['zelf', 'Specifieke zorgkosten vul je zelf in.'],
  lijfrente: ['zelf', 'Lijfrentepremie vul je zelf in (soms vooraf ingevuld door de verzekeraar).'],
  giften: ['zelf', 'Giften vul je zelf in.'],
  woning: ['vooraf', 'WOZ-waarde en hypotheekrente staan meestal vooraf ingevuld.'],
  schulden: ['vooraf', 'Schulden bij Nederlandse banken staan vooraf ingevuld; andere schulden vul je zelf in.'],
  belastingdienst: ['vooraf', 'Het overzicht vooraf ingevulde gegevens zelf.'],
};

export function Voorinvullen() {
  const year = useYear();
  return <VoorinvullenYear key={year} year={year} />;
}

function VoorinvullenYear({ year }: { year: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ib-prefill', year], queryFn: () => get<PrefillResponse & { situationKeys: { key: string; label: string }[] }>(`/api/hb/ib/${year}/prefill`) });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () =>
    Promise.all(
      ['ib-prefill', 'ib-required', 'ib-documents', 'ib-inputs', 'ib-assets', 'ib-preview', 'ib-report'].map((k) => qc.invalidateQueries({ queryKey: [k, year] })),
    );
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setMessage(null);
    try {
      const r = (await fn()) as { message?: string } | undefined;
      if (r?.message) setMessage(r.message);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const apply = (body: object) => run(() => post<{ message: string }>(`/api/hb/ib/${year}/prefill/apply`, body));

  if (q.isError) {
    return (
      <>
        <AangifteHead year={year} tab="voorinvullen" />
        <Notice kind="bad">{errorText(q.error)}</Notice>
      </>
    );
  }
  if (!q.data) {
    return (
      <>
        <AangifteHead year={year} tab="voorinvullen" />
        <div className="spinner">Gegevens verzamelen…</div>
      </>
    );
  }
  const p = q.data;
  const active = p.rubrieken.filter((r) => r.active);
  const inactive = p.rubrieken.filter((r) => !r.active);
  const openTotal = active.reduce((t, r) => t + r.open.slots + r.open.review + r.open.proposals, 0);
  const beforeLedger = `${year}-01-01` < p.ledgerStart;

  return (
    <>
      <AangifteHead year={year} tab="voorinvullen" />

      <section className="card dark" style={{ gap: 10 }}>
        <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Stap 1 van 3</span>
        <h2 style={{ color: 'var(--nacht)', margin: 0 }}>Eerst alles wat de app al weet</h2>
        <span style={{ color: 'rgba(255,255,255,.85)' }}>
          Uit de bankkoppeling{p.history ? ', de historie' : ''}
          {p.moneybird.configured ? ' en Moneybird' : ''}, plus de overzichten die je uploadt. Neem voorstellen over, licht onduidelijke posten toe, en ga daarna naar
          Aanvullen voor wat overblijft.
        </span>
        <span className={`pill ${openTotal ? 'warn' : 'ok'}`} style={{ alignSelf: 'flex-start' }}>
          {openTotal ? `${openTotal} ${openTotal === 1 ? 'punt' : 'punten'} open` : 'Alles voorgevuld wat kan'}
        </span>
      </section>

      <section className="card">
        <div className="field">
          <span className="flabel">Wat speelde er in {year}?</span>
          <div className="fieldchips">
            {p.situationKeys.map((k) => (
              <label key={k.key}>
                <input type="checkbox" checked={Boolean(p.situation.value[k.key])} onChange={(e) => run(() => put(`/api/hb/ib/${year}/situation`, { key: k.key, value: e.target.checked }))} />
                {k.label}
              </label>
            ))}
          </div>
        </div>
        {beforeLedger && !p.history && (
          <Notice>
            Het huishoudboekje begint op {nlDate(p.ledgerStart)}. Voor de maanden daarvóór kan de app de oude administratie inlezen (giften, zorgkosten, salaris, en vaak het saldo op 1
            januari). <Link to={`/aangifte/${year}/historie`}>Historie inlezen</Link>
          </Notice>
        )}
        {p.history && p.history.open > 0 && (
          <Notice kind="warn">
            In de historie staan nog {p.history.open} mogelijke posten om te bevestigen. <Link to={`/aangifte/${year}/historie`}>Naar Historie</Link>
          </Notice>
        )}
        {p.documenten.unread.length > 0 && (
          <Notice kind="warn">
            Niet (helemaal) uitgelezen:{' '}
            {p.documenten.unread.map((u, i) => (
              <span key={u.documentId}>
                {i > 0 && ' · '}
                <b>{u.filename}</b> — {u.error ?? u.warnings.join(' ')}
              </span>
            ))}{' '}
            <Link to={`/aangifte/${year}/documenten`}>Naar Documenten</Link>
          </Notice>
        )}
        {message && <Notice>{message}</Notice>}
        {error && <Notice kind="bad">{error}</Notice>}
      </section>

      {active.map((r) => (
        <RubriekCard key={r.key} r={r} p={p} year={year} apply={apply} run={run} refresh={refresh} />
      ))}

      {inactive.length > 0 && <p className="label">Niet van toepassing in {year}: {inactive.map((r) => r.title.toLowerCase()).join(', ')}. Zet ze aan bij "Wat speelde er?".</p>}

      <div className="savebar">
        <Link className="btn" to={`/aangifte/${year}/invoer`}>
          Verder naar stap 2: aanvullen →
        </Link>
        <Link className="btn ghost" to={`/aangifte/${year}/documenten`}>
          Alle documenten
        </Link>
      </div>
    </>
  );
}

function RubriekCard({
  r,
  p,
  year,
  apply,
  run,
  refresh,
}: {
  r: PrefillRubriek;
  p: PrefillResponse;
  year: number;
  apply: (body: object) => Promise<void>;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<unknown>;
}) {
  const open = r.open.slots + r.open.review + r.open.proposals;
  const parts = [r.open.proposals && `${r.open.proposals} over te nemen`, r.open.review && `${r.open.review} te beoordelen`, r.open.slots && `${r.open.slots} stuk${r.open.slots === 1 ? '' : 'ken'} nodig`].filter(Boolean);
  return (
    <section className="card" id={r.key}>
      <div className="card-head">
        <h2>{r.title}</h2>
        {HERKOMST[r.key] && <span className={`pill ${HERKOMST[r.key]![0]}`} title={HERKOMST[r.key]![1]}>{HERKOMST[r.key]![0] === 'vooraf' ? 'Vooraf ingevuld — ter controle' : 'Zelf invullen'}</span>}
        <span className={`pill ${open ? 'warn' : 'ok'}`}>{open ? parts.join(' · ') : 'Klaar'}</span>
      </div>
      <span className="label">{r.bron}</span>

      {r.key === 'onderneming' && <Onderneming p={p} year={year} apply={apply} refresh={refresh} />}
      {r.key === 'loon' && <Loon p={p} apply={apply} />}
      {r.key === 'bank' && <Banks p={p} year={year} apply={apply} />}
      {r.key === 'beleggingen' && <Beleggingen p={p} apply={apply} />}
      {r.key === 'zorg' && <Declaraties p={p} />}
      {r.items.length > 0 && <Items r={r} year={year} run={run} />}

      {r.slots.length > 0 && (
        <div className="stack" style={{ gap: 0 }}>
          <span className="flabel">Overzichten uploaden</span>
          {r.slots.map((s) => (
            <SlotRow key={s.key} year={year} slot={s} moneybird={p.moneybird.configured} onChanged={refresh} />
          ))}
        </div>
      )}
    </section>
  );
}

function Onderneming({ p, year, apply, refresh }: { p: PrefillResponse; year: number; apply: (body: object) => Promise<void>; refresh: () => Promise<unknown> }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const o = p.onderneming;
  const c = o.correcties;
  const mb = p.moneybird.year;
  const fetchIt = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const r = await post<{ message?: string }>(`/api/hb/ib/${year}/moneybird/import`, {});
      setDone(r.message ?? null);
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: ['ib-years'] }), qc.invalidateQueries({ queryKey: ['ib-onderneming', year] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const taken = mb !== null && c.commercieleWinst !== null && Math.round(c.commercieleWinst * 100) === mb.netProfit;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span>
        In de invoer:{' '}
        {c.commercieleWinst !== null ? (
          <>
            commerciële winst <b>{formatCents(Math.round(c.commercieleWinst * 100))}</b>
            {c.gemengdeKosten ? ` · gemengde kosten ${formatCents(Math.round(c.gemengdeKosten * 100))}` : ''}
            {c.overige.length ? ` · ${c.overige.length} correctie${c.overige.length === 1 ? '' : 's'}` : ''}
          </>
        ) : o.winst !== null ? (
          <>fiscale winst {formatCents(Math.round(o.winst * 100))}</>
        ) : (
          'nog geen winst'
        )}
        {o.uren !== null ? ` · ${o.uren} uur` : ''}
      </span>
      {p.moneybird.configured ? (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className={`btn sm${mb ? ' ghost' : ''}`} type="button" disabled={busy} onClick={fetchIt}>
              {busy ? 'Ophalen…' : mb ? 'Opnieuw ophalen uit Moneybird' : 'Winst, balans en uren ophalen uit Moneybird'}
            </button>
            {mb && <span className="label">Opgehaald {new Date(mb.fetchedAt).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
          </div>
          {mb && (
            <div className="notice" style={{ flexDirection: 'column', gap: 6 }}>
              <span>
                Nettowinst <b>{formatCents(mb.netProfit)}</b>
                {mb.hours !== null ? ` · ${mb.hours.toLocaleString('nl-NL')} uur` : ' · geen uren in Moneybird'}
              </span>
              <span>
                Gemengde kosten: <b>{formatCents(mb.voorstel.gemengd.cents)}</b>
                {mb.voorstel.gemengd.lines.length
                  ? ` (${mb.voorstel.gemengd.lines.map((l) => `${l.name} ${formatCents(l.cents)}`).join(', ')})`
                  : ' — geen grootboekrekening herkend (representatie, eten en drinken, congres…)'}
              </span>
              {mb.voorstel.boetes.length > 0 && <span>Niet aftrekbaar: {mb.voorstel.boetes.map((b) => `${b.name} ${formatCents(b.cents)}`).join(', ')}</span>}
              {mb.voorstel.investeringen.items.length > 0 && (
                <span>
                  Investeringen voor de KIA: <b>{formatCents(mb.voorstel.investeringen.cents)}</b> ({mb.voorstel.investeringen.items.map((a) => `${a.name} ${formatCents(a.cents)}`).join(', ')})
                </span>
              )}
              {mb.voorstel.signalen.length > 0 && (
                <div className="stack" style={{ gap: 4 }}>
                  <span className="flabel">Om na te kijken</span>
                  <ul className="plain">
                    {mb.voorstel.signalen.map((t) => (
                      <li key={t}>
                        <span className="pill warn">?</span> {t}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                {taken ? (
                  <span className="pill ok">In de invoer</span>
                ) : (
                  <button className="btn sm" type="button" onClick={() => apply({ what: 'moneybird' })}>
                    Opnieuw invullen uit Moneybird
                  </button>
                )}
                <span className="label">Bij het ophalen vult de app de invoer meteen. Bijtelling auto en overige correcties pas je aan bij Aanvullen.</span>
              </div>
              <Link to={`/aangifte/${year}/onderneming`} style={{ fontWeight: 700 }}>
                Alle velden voor de Belastingdienst (winst-en-verliesrekening, balans, privé) →
              </Link>
            </div>
          )}
        </>
      ) : (
        <span className="label">Gebruik je Moneybird? Zet MONEYBIRD_TOKEN in de .env van Marc OS; andere pakketten: upload de rapporten hieronder.</span>
      )}
      {done && <Notice>{done}</Notice>}
      {error && <span className="bad">{error}</span>}
    </div>
  );
}

function Loon({ p, apply }: { p: PrefillResponse; apply: (body: object) => Promise<void> }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      {p.employers.length > 0 ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Werkgever of uitkeringsinstantie</th>
                <th scope="col" className="r">
                  Netto ontvangen
                </th>
                <th scope="col" className="r">
                  Betalingen
                </th>
                <th scope="col">In de invoer</th>
              </tr>
            </thead>
            <tbody>
              {p.employers.map((e) => (
                <tr key={e.name}>
                  <td>
                    <b style={{ color: 'var(--nacht)' }}>{e.name}</b>
                  </td>
                  <td className="r num">{formatCents(e.cents)}</td>
                  <td className="r num">{e.count}</td>
                  <td>{p.newEmployers.some((n) => n.name === e.name) ? <span className="pill warn">nog niet</span> : <span className="pill ok">ja</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <span className="label">Nog geen salaris herkend in de bank. Werkgevers in de invoer: {p.loonLines.join(', ') || 'geen'}.</span>
      )}
      {p.newEmployers.length > 0 && (
        <div>
          <button className="btn sm" type="button" onClick={() => apply({ what: 'werkgevers' })}>
            {p.newEmployers.length === 1 ? 'Werkgever overnemen' : `${p.newEmployers.length} werkgevers overnemen`}
          </button>
        </div>
      )}
      {p.documenten.loon.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="flabel">Uit de jaaropgaven</span>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Werkgever</th>
                  <th scope="col" className="r">
                    Fiscaal loon
                  </th>
                  <th scope="col" className="r">
                    Loonheffing
                  </th>
                </tr>
              </thead>
              <tbody>
                {p.documenten.loon.map((d) => (
                  <tr key={d.documentId}>
                    <td>
                      <b style={{ color: 'var(--nacht)' }}>{d.werkgever ?? d.sender}</b>
                      <div className="label">{d.filename}</div>
                    </td>
                    <td className="r num">
                      <Amount f={d.loon} />
                    </td>
                    <td className="r num">
                      <Amount f={d.loonheffing} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <button className="btn sm" type="button" onClick={() => apply({ what: 'loon-documenten' })}>
              Loon en loonheffing overnemen
            </button>
          </div>
        </div>
      )}
      <span className="label">
        De bank toont het netto salaris. Voor de aangifte telt het fiscaal loon en de ingehouden loonheffing van de jaaropgave: upload hem hieronder, dan leest de app ze uit (of vul ze in bij
        Aanvullen).
      </span>
    </div>
  );
}

/** An amount read from a document; hover or tap shows the line it came from. */
function Amount({ f }: { f: Found | null }) {
  if (!f) return <span className="label">niet gevonden</span>;
  return (
    <span title={`p. ${f.page}: ${f.text}`} style={{ textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>
      {formatCents(f.cents)}
    </span>
  );
}

function Beleggingen({ p, apply }: { p: PrefillResponse; apply: (body: object) => Promise<void> }) {
  const docs = p.documenten.belegging;
  if (!docs.length) return null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="flabel">Uit de jaaroverzichten</span>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Portefeuille</th>
              <th scope="col" className="r">
                Waarde 1-1
              </th>
              <th scope="col" className="r">
                Dividend
              </th>
              <th scope="col" className="r">
                Dividendbelasting
              </th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.documentId}>
                <td>
                  <b style={{ color: 'var(--nacht)' }}>{d.sender}</b>
                  <div className="label">{d.filename}</div>
                  {d.bronbelasting && <div className="label">Buitenlandse bronbelasting {formatCents(Math.abs(d.bronbelasting.cents))}: niet als voorheffing (zie checklist)</div>}
                </td>
                <td className="r num">
                  <Amount f={d.waardeBegin} />
                </td>
                <td className="r num">
                  <Amount f={d.dividend} />
                </td>
                <td className="r num">
                  <Amount f={d.dividendbelasting} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <button className="btn sm" type="button" onClick={() => apply({ what: 'beleggingen-documenten' })}>
          Overnemen in box 3 en dividend
        </button>
      </div>
    </div>
  );
}

/** Lines of the declaratieoverzicht: the insurer's view, leading for everything that was claimed. */
function Declaraties({ p }: { p: PrefillResponse }) {
  const [all, setAll] = useState(false);
  const d = p.zorg.declaraties;
  if (!d.length) {
    return p.documenten.zorg.length === 0 ? (
      <span className="label">Upload het declaratieoverzicht van de zorgverzekeraar (PDF, CSV of Excel): de app leest de regels uit en koppelt ze aan de betalingen uit de bank, zodat niets dubbel telt.</span>
    ) : (
      <span className="label">In het declaratieoverzicht zijn geen regels herkend. Vul de niet-vergoede kosten zelf in bij Aanvullen.</span>
    );
  }
  const shown = all || d.length <= 10 ? d : d.slice(0, 10);
  const total = d.reduce((t, x) => t + x.regel.voorstel, 0);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="flabel">
        Declaratieoverzicht: {d.length} regels, niet vergoed en geen eigen risico {formatCents(total)}
      </span>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Zorgverlener</th>
              <th scope="col" className="r">
                Gedeclareerd
              </th>
              <th scope="col" className="r">
                Vergoed
              </th>
              <th scope="col" className="r">
                Eigen risico
              </th>
              <th scope="col" className="r">
                Telt mogelijk
              </th>
              <th scope="col">Bank</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.key} title={`p. ${x.regel.page}: ${x.regel.text}`}>
                <td className="num">{x.regel.datum ? nlDate(x.regel.datum) : '—'}</td>
                <td>
                  <b style={{ color: 'var(--nacht)' }}>{x.regel.zorgverlener ?? '—'}</b>
                  {x.regel.omschrijving && <div className="label">{x.regel.omschrijving}</div>}
                  {x.regel.status && <div className="label">{x.regel.status}</div>}
                </td>
                <td className="r num">{x.regel.gedeclareerd !== null ? formatCents(x.regel.gedeclareerd) : '—'}</td>
                <td className="r num">{x.regel.vergoed !== null ? formatCents(x.regel.vergoed) : '—'}</td>
                <td className="r num">{x.regel.eigenRisico !== null ? formatCents(x.regel.eigenRisico) : '—'}</td>
                <td className="r num">{x.regel.voorstel ? formatCents(x.regel.voorstel) : '—'}</td>
                <td>{x.gekoppeld ? <span className="pill ok">gekoppeld</span> : <span className="label">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.length > 10 && (
        <button className="btn link sm" type="button" onClick={() => setAll(!all)} style={{ alignSelf: 'flex-start' }}>
          {all ? 'Minder tonen' : `Alle ${d.length} regels tonen`}
        </button>
      )}
      <span className="label">
        Regels met een bedrag onder "Telt mogelijk" staan hieronder als post (bron: declaratie); vink af wat niet aftrekbaar is. Een betaling uit de bank met hetzelfde bedrag is "gekoppeld" en telt
        niet nog een keer.
      </span>
    </div>
  );
}

function Banks({ p, year, apply }: { p: PrefillResponse; year: number; apply: (body: object) => Promise<void> }) {
  const proposals = p.banks.filter((b) => b.saldo !== null && b.inBox3 !== b.saldo);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Rekening</th>
              <th scope="col" className="r">
                Saldo 1-1-{year}
              </th>
              <th scope="col">Bron</th>
              <th scope="col" className="r">
                In box 3
              </th>
            </tr>
          </thead>
          <tbody>
            {p.banks.length === 0 && (
              <tr>
                <td colSpan={4} className="empty">
                  Geen rekeningen in het huishoudboekje.
                </td>
              </tr>
            )}
            {p.banks.map((b) => (
              <tr key={b.id}>
                <td>
                  <b style={{ color: 'var(--nacht)' }}>{b.name}</b>
                  {b.bank && <div className="label">{b.bank}</div>}
                  {b.uitleg && <div className="label">{b.uitleg}</div>}
                  {b.ontbreekt && b.ontbreekt.length > 0 && !b.id.startsWith('doc-') && (
                    <div className="label warn">
                      Transacties ontbreken: {b.ontbreekt.map((r) => `${nlDate(r.from)} t/m ${nlDate(r.to)}`).join(', ')}.{' '}
                      <Link to={`/aangifte/${year}/historie#bankbestand`}>Bankbestand van {year} uploaden</Link>
                    </div>
                  )}
                </td>
                <td className="r num">{b.saldo !== null ? formatCents(b.saldo) : '—'}</td>
                <td>
                  {b.nietInBox3
                    ? 'Niet in box 3'
                    : b.saldoBron === 'bankkoppeling'
                      ? 'Bankkoppeling'
                      : b.saldoBron === 'historie'
                        ? 'Afgeleid uit de historie'
                        : b.saldoBron === 'bankbestand'
                          ? 'Uit het bankbestand'
                        : b.saldoBron === 'document'
                          ? `Uit ${b.bronDocument ?? 'het jaaroverzicht'}`
                          : 'Jaaroverzicht nodig'}
                </td>
                <td className="r num">{p.bankBalancesFromFirefly ? 'vanzelf' : b.inBox3 !== null ? formatCents(b.inBox3) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!p.bankBalancesFromFirefly && proposals.length > 0 && (
        <div>
          <button className="btn sm" type="button" onClick={() => apply({ what: 'bank-saldi' })}>
            {proposals.length === 1 ? 'Saldo overnemen in box 3' : `${proposals.length} saldi overnemen in box 3`}
          </button>
        </div>
      )}
      <span className="label">
        Afgeleide saldi: het beginsaldo van het boek min alle bankmutaties sinds 1 januari. Controleer ze met het jaaroverzicht. Rekeningen buiten het huishoudboekje (bijv. NN zolang die
        handmatig gaat) voeg je bij Aanvullen toe. Wanneer een rekening geopend of opgeheven is, vul je in bij Rekeningen; een rekening die op 1 januari nog niet bestond telt niet mee.
      </span>
    </div>
  );
}

const TAG_LABEL: Record<string, string> = {
  'ib-loon': 'salaris',
  'ib-box3-rente': 'rente',
  'ib-dividend': 'dividend',
  'ib-dividendbelasting': 'dividendbelasting',
  'ib-zorgkosten': 'zorgkosten',
  'ib-lijfrente': 'lijfrentepremie',
  'ib-gift': 'gift',
  'ib-hypotheekrente': 'hypotheek',
};
const NOTE_HINT: Partial<Record<PrefillRubriek['key'], string>> = {
  zorg: 'Bijv. vergoed door de verzekeraar, eigen risico, niet aftrekbaar',
  giften: 'Bijv. ANBI, of geen ANBI (telt niet)',
  woning: 'Bijv. rente en aflossing samen; de jaaropgave gaat voor',
};

/** Items found in the bank (and history), each with "telt mee" and a toelichting. */
function Items({ r, year, run }: { r: PrefillRubriek; year: number; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const counted = r.items.filter((i) => i.counts).reduce((t, i) => t + i.cents, 0);
  const shown = showAll || r.items.length <= 8 ? r.items : r.items.slice(0, 8);
  const save = (i: PrefillItem, counts: boolean, note: string | null) => run(() => put(`/api/hb/ib/${year}/review`, { key: i.key, counts, note: note?.trim() || null }));
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="flabel">
        Gevonden in de bank: {r.items.length} {r.items.length === 1 ? 'post' : 'posten'}, telt mee {formatCents(counted)}
      </span>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Tegenpartij</th>
              <th scope="col" className="r">
                Bedrag
              </th>
              <th scope="col">Telt mee</th>
              <th scope="col">Toelichting</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={`${i.tag}-${i.key}`}>
                <td className="num">{nlDate(i.date)}</td>
                <td style={{ minWidth: 180 }}>
                  <b style={{ color: 'var(--nacht)' }}>{i.counterparty ?? '—'}</b>
                  <div className="label">
                    {i.description}
                    {r.key === 'beleggingen' ? ` · ${TAG_LABEL[i.tag] ?? i.tag}` : ''}
                    {i.source === 'historie' ? ' · historie' : i.source === 'declaratie' ? ' · declaratie' : ''}
                  </div>
                  {i.zorg && <ZorgStatus i={i} year={year} run={run} />}
                </td>
                <td className="r num">{formatCents(i.cents)}</td>
                <td>
                  <input type="checkbox" aria-label={`Telt mee: ${i.counterparty ?? i.description}`} checked={i.counts} onChange={(e) => save(i, e.target.checked, notes[i.key] ?? i.note)} />
                  {!i.reviewed && r.open.review > 0 && <span className="label"> nog bekijken</span>}
                </td>
                <td style={{ minWidth: 200 }}>
                  <input
                    className="ctl sm"
                    maxLength={500}
                    placeholder={NOTE_HINT[r.key] ?? 'Toelichting (optioneel)'}
                    aria-label={`Toelichting ${i.counterparty ?? ''}`}
                    value={notes[i.key] ?? i.note ?? ''}
                    onChange={(e) => setNotes({ ...notes, [i.key]: e.target.value })}
                    onBlur={() => {
                      const n = notes[i.key];
                      if (n !== undefined && n !== (i.note ?? '')) void save(i, i.counts, n);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.open.review > 0 && (
        <button
          className="btn ghost sm"
          type="button"
          style={{ alignSelf: 'flex-start' }}
          onClick={() =>
            run(async () => {
              for (const i of r.items.filter((x) => !x.reviewed)) await put(`/api/hb/ib/${year}/review`, { key: i.key, counts: i.counts, note: (notes[i.key] ?? i.note)?.trim() || null });
            })
          }
        >
          De overige {r.open.review} kloppen zo
        </button>
      )}
      {r.items.length > 8 && (
        <button className="btn link sm" type="button" onClick={() => setShowAll(!showAll)} style={{ alignSelf: 'flex-start' }}>
          {showAll ? 'Minder tonen' : `Alle ${r.items.length} tonen`}
        </button>
      )}
      {r.key === 'zorg' && (
        <span className="label">
          Een betaling uit de bank telt alleen met een factuur, of als hij in het declaratieoverzicht staat (dan telt de declaratie). Betalingen aan de zorgverzekeraar (premie, eigen risico) tellen
          nooit. Uitzonderingen zonder factuur, zoals reiskosten voor ziekenbezoek: vink "telt mee" aan en licht de berekening toe.
        </span>
      )}
      {r.key === 'giften' && <span className="label">Periodieke giften en giften buiten de bank (contant, andere rekening) vul je later aan bij Aanvullen.</span>}
    </div>
  );
}

const ZORG_LABEL = { verzekeraar: ['', 'Zorgverzekeraar: telt niet'], declaratie: ['ok', 'In het declaratieoverzicht'], factuur: ['ok', 'Factuur'], 'factuur-nodig': ['warn', 'Factuur nodig'] } as const;

/** Status of a zorg payment from the bank, with the invoice upload for that one payment. */
function ZorgStatus({ i, year, run }: { i: PrefillItem; year: number; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const z = i.zorg!;
  const [cls, text] = ZORG_LABEL[z.status];
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
      <span className={`pill ${cls}`}>{text}</span>
      {z.factuur && (
        <a className="label" href={`/api/hb/ib/documents/${z.factuur.documentId}/file`} target="_blank" rel="noopener">
          {z.factuur.filename}
          {z.factuur.klopt === false && z.factuur.totaalCents !== null ? ` (factuur ${formatCents(z.factuur.totaalCents)}: wijkt af)` : ''}
        </a>
      )}
      {z.status === 'factuur-nodig' && (
        <label className="btn sm ghost" style={{ cursor: 'pointer' }}>
          Factuur uploaden
          <input
            type="file"
            className="sr-only"
            accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void run(() => uploadFile(`/api/hb/ib/${year}/documents`, f, { filename: f.name, kind: 'zorg', sender: i.counterparty ?? 'Zorgverlener', slot: `zorgfactuur:${i.key}`, fields: 'zorgkosten', title: `Factuur ${i.description}`.slice(0, 200) }));
            }}
          />
        </label>
      )}
    </div>
  );
}

function nlDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)}-${Number(m)}-${y}`;
}
