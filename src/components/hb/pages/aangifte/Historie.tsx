import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Notice } from '../../components/Shell';
import { errorText, get, post, uploadFile } from '../../lib/api';
import { formatCents, formatSigned } from '../../lib/money';
import type { HistoryItem, HistoryResponse } from '../../lib/types';
import { AangifteHead, useYear } from './common';
import { ibLabel } from '../../lib/ib';

/**
 * Aangifte → Historie: possible IB items from before the ledger start, read once from the old
 * ledger (snapshot). Marc confirms each item (or a whole group); confirmed items count in the IB
 * overview as source "historie". Nothing goes back into Firefly.
 */
const REASON: Record<HistoryItem['reason'], string> = {
  tag: 'had al deze tag',
  trefwoord: 'trefwoord',
  tegenpartij: 'tegenpartij elders getagd',
  categorie: 'categorie Giften',
  anbi: 'in het ANBI-register',
  zorgverlener: 'zorgverlener uit het declaratieoverzicht',
  partij: 'bekende partij (geldverstrekker, pensioen)',
  handmatig: 'zelf gekozen',
  taalmodel: 'taalmodel',
};
const STATUS_LABEL = { open: 'Open', bevestigd: 'Bevestigd', afgewezen: 'Afgewezen', alle: 'Alle' } as const;
type Filter = keyof typeof STATUS_LABEL;

export function Historie() {
  const year = useYear();
  return <HistorieYear key={year} year={year} />;
}

function HistorieYear({ year }: { year: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ib-history', year], queryFn: () => get<HistoryResponse>(`/api/hb/ib/${year}/history`) });
  const [filter, setFilter] = useState<Filter>('open');
  const [tags, setTags] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = q.data?.items ?? [];
  const counts = useMemo(() => {
    const c = { open: 0, bevestigd: 0, afgewezen: 0, alle: items.length };
    for (const i of items) c[i.status]++;
    return c;
  }, [items]);
  const shown = filter === 'alle' ? items : items.filter((i) => i.status === filter);
  const openByTag = useMemo(() => {
    const m = new Map<string, HistoryItem[]>();
    for (const i of items) if (i.status === 'open' && i.suggested_tag) m.set(i.suggested_tag, [...(m.get(i.suggested_tag) ?? []), i]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [items]);
  const confirmedByTag = useMemo(() => {
    const m = new Map<string, { n: number; cents: number }>();
    for (const i of items) {
      if (i.status !== 'bevestigd' || !i.tag) continue;
      const e = m.get(i.tag) ?? { n: 0, cents: 0 };
      e.n++;
      e.cents += signed(i, i.tag);
      m.set(i.tag, e);
    }
    return [...m.entries()];
  }, [items]);

  const decide = async (ids: number[], status: HistoryItem['status'], tag?: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await post('/api/hb/ib/history/decide', { ids, status, ...(tag !== undefined ? { tag } : {}) });
      await Promise.all([qc.invalidateQueries({ queryKey: ['ib-history', year] }), qc.invalidateQueries({ queryKey: ['ib-preview', year] }), qc.invalidateQueries({ queryKey: ['ib-report', year] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (q.isError) {
    return (
      <>
        <AangifteHead year={year} tab="historie" />
        <Notice kind="bad">{errorText(q.error)}</Notice>
      </>
    );
  }
  if (!q.data) {
    return (
      <>
        <AangifteHead year={year} tab="historie" />
        <div className="spinner">Laden…</div>
      </>
    );
  }
  const imp = q.data.import;

  return (
    <>
      <AangifteHead year={year} tab="historie" />
      <BankFileCard year={year} onDone={() => Promise.all(['ib-history', 'ib-prefill', 'ib-preview', 'ib-report'].map((k) => qc.invalidateQueries({ queryKey: [k, year] })))} />
      {!imp ? (
        <section className="card">
          <div className="card-head">
            <h2>Historie {year} nog niet ingelezen</h2>
          </div>
          <p>
            Het huishoudboekje begint op {nlDate(q.data.ledgerStart)}. Giften, zorgkosten, lijfrente en hypotheekrente van daarvóór staan in de bewaarde snapshot van de oude
            administratie. Lees die één keer in; daarna bevestig je hier per post wat meetelt. Er gaat niets terug in Firefly.
          </p>
          <pre className="code">
            {`# de oude dump in /data/geld zetten (op de VPS), daarna:
docker compose run --rm migrate npx tsx scripts/hb-cli.ts ib-history /data/geld/historie.sql.gz ${year}`}
          </pre>
          <span className="label">Neem je de gegevens van het Huishoudboekje over, dan komt de historie vanzelf mee.</span>
        </section>
      ) : (
        <>
          <section className="card">
            <div className="card-head">
              <h2>Ingelezen uit de oude administratie</h2>
              <span className="src calc">{imp.period_from && imp.period_to ? `${nlDate(imp.period_from)} t/m ${nlDate(imp.period_to)}` : 'geen transacties in dit jaar'}</span>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Rekening</th>
                    <th scope="col">Van</th>
                    <th scope="col">Tot en met</th>
                    <th scope="col" className="r">
                      Transacties
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {imp.accounts.map((a) => (
                    <tr key={a.name}>
                      <td>
                        <b style={{ color: 'var(--nacht)' }}>{a.name}</b>
                        <div className="label">{a.bron === 'bankbestand' ? 'bankbestand' : 'oude administratie'}</div>
                        {a.from > `${year}-01-01` && <div className="label warn-text">Pas vanaf {nlDate(a.from)}: eerdere posten van deze rekening uit jaaropgaven of afschriften.</div>}
                      </td>
                      <td>{nlDate(a.from)}</td>
                      <td>{nlDate(a.to)}</td>
                      <td className="r num">{a.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <span className="label">
              Ingelezen {nlDateTime(imp.imported_at)} uit {imp.source}. Opnieuw inlezen houdt je keuzes. Bevestigde posten tellen mee in de <Link to={`/aangifte/${year}/invoer`}>invoer</Link> en het
              rapport, met bron "historie".
            </span>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Mogelijke posten voor de aangifte</h2>
              <div className="seg" role="group" aria-label="Filter">
                {(Object.keys(STATUS_LABEL) as Filter[]).map((f) => (
                  <button key={f} type="button" className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {STATUS_LABEL[f]} ({counts[f]})
                  </button>
                ))}
              </div>
            </div>

            {confirmedByTag.length > 0 && (
              <div className="fieldchips">
                {confirmedByTag.map(([tag, e]) => (
                  <span key={tag} className="pill ok">
                    {ibLabel(tag)}: {e.n} · {formatCents(e.cents)}
                  </span>
                ))}
              </div>
            )}

            {filter === 'open' && openByTag.length > 0 && (
              <div className="hist-bulk">
                <span className="label">In één keer:</span>
                {openByTag.map(([tag, list]) => (
                  <button
                    key={tag}
                    type="button"
                    className="btn ghost sm"
                    disabled={busy}
                    onClick={() => window.confirm(`Alle ${list.length} open voorstellen als ${ibLabel(tag).toLowerCase()} bevestigen? Controleer ze liever eerst even.`) && decide(list.map((i) => i.id), 'bevestigd')}
                  >
                    {list.length} × {ibLabel(tag).toLowerCase()} bevestigen
                  </button>
                ))}
              </div>
            )}
            {error && (
              <p className="bad" role="alert">
                {error}
              </p>
            )}

            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Datum</th>
                    <th scope="col">Tegenpartij en omschrijving</th>
                    <th scope="col">Rekening</th>
                    <th scope="col" className="r">
                      Bedrag
                    </th>
                    <th scope="col">Soort post</th>
                    <th scope="col">
                      <span className="sr-only">Acties</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={6} className="empty">
                        {filter === 'open' ? 'Alles is beoordeeld.' : 'Niets in deze lijst.'}
                      </td>
                    </tr>
                  )}
                  {shown.map((i) => {
                    const tag = tags[i.id] ?? i.tag ?? i.suggested_tag ?? '';
                    return (
                      <tr key={i.id}>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>{nlDate(i.date)}</td>
                        <td style={{ minWidth: 220 }}>
                          <b style={{ color: 'var(--nacht)' }}>{i.counterparty ?? '—'}</b>
                          <div className="label">
                            {i.description}
                            {i.category ? ` · ${i.category}` : ''} · voorstel: {REASON[i.reason]}
                            {i.reason === 'taalmodel' && i.note ? ` (${i.note})` : ''}
                          </div>
                        </td>
                        <td>{i.account ?? '—'}</td>
                        <td className="r num" style={{ whiteSpace: 'nowrap' }}>{formatSigned(i.type === 'deposit' ? i.amount_cents : -i.amount_cents, i.type)}</td>
                        <td>
                          <select
                            className="ctl sm"
                            style={{ minWidth: 150 }}
                            aria-label={`Soort post ${i.counterparty ?? ''}`}
                            value={tag}
                            disabled={i.status !== 'open' || busy}
                            onChange={(e) => setTags({ ...tags, [i.id]: e.target.value })}
                          >
                            {q.data.tags.map((t) => (
                              <option key={t} value={t}>
                                {ibLabel(t)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <div className="docactions">
                            {i.status === 'open' ? (
                              <>
                                <button className="btn sm" type="button" disabled={busy || !tag} onClick={() => decide([i.id], 'bevestigd', tag)}>
                                  Bevestigen
                                </button>
                                <button className="btn ghost sm" type="button" disabled={busy} onClick={() => decide([i.id], 'afgewezen')}>
                                  Telt niet
                                </button>
                              </>
                            ) : (
                              <>
                                <span className={`pill ${i.status === 'bevestigd' ? 'ok' : ''}`}>{i.status === 'bevestigd' ? 'Telt mee' : 'Telt niet'}</span>
                                <button className="btn link sm" type="button" disabled={busy} onClick={() => decide([i.id], 'open')}>
                                  Terugzetten
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <span className="label">
              Een hypotheekbetaling bevat vaak ook aflossing: vul bij de eigen woning de rente van de jaaropgave in, die gaat voor. Alleen giften aan ANBI's zijn aftrekbaar.
            </span>
          </section>
        </>
      )}
    </>
  );
}

/** Like the backend: costs positive, refunds negative; income tags the other way round. */
function signed(i: HistoryItem, tag: string): number {
  const income = tag === 'ib-box3-rente' || tag === 'ib-dividend' || tag === 'ib-loon';
  if (income) return i.type === 'withdrawal' ? -i.amount_cents : i.amount_cents;
  return i.type === 'deposit' ? -i.amount_cents : i.amount_cents;
}

function nlDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)}-${Number(m)}-${y}`;
}

function nlDateTime(sqlite: string): string {
  const dt = new Date(sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`);
  return dt.toLocaleString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface Group {
  key: string;
  label: string;
  account: string;
  richting: 'af' | 'bij';
  count: number;
  cents: number;
  from: string;
  to: string;
  sample: string;
}

interface BankFileResult {
  format: string;
  warnings: string[];
  added: number;
  unrecognized: { token: string; groups: Group[] };
  taalmodel?: { asked: number; judged: number; notJudged: number; error: string | null; afgewezen: { counterparty: string | null; description: string; reden: string }[] };
  accounts: { account: string; from: string | null; to: string | null; transacties: number; kandidaten: number; saldo1jan: number | null; inBoek: number }[];
}

/**
 * A bank file for this return only: the possible IB items go to the list below, the balance on
 * 1 January to Voorinvullen. Nothing goes into the household ledger or Beoordelen.
 */
function BankFileCard({ year, onDone }: { year: number; onDone: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BankFileResult | null>(null);
  const read = async (f: File) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await uploadFile<BankFileResult>(`/api/hb/ib/${year}/history/bankfile`, f, { filename: f.name }));
      await onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card" id="bankbestand">
      <div className="card-head">
        <h2>Bankbestand {year} voor de aangifte</h2>
        <span className="src calc">CAMT.053 of CSV</span>
      </div>
      <span className="label">
        Ontbreken transacties van een rekening over {year} (geen koppeling, of de rekening is ouder dan de transacties in het huishoudboekje)? Download bij je bank de transacties van {year}{' '}
        en upload ze hier. De app zoekt er de mogelijke IB-posten uit (giften, zorgkosten, salaris, lijfrente …) en het saldo op 1 januari. Alleen voor de aangifte: er komt niets in het
        huishoudboekje of in Beoordelen. Wil je de transacties wel in je huishoudboekje? Gebruik dan Bankkoppelingen → Transacties uploaden.
      </span>
      <div>
        <label className="btn sm" style={{ cursor: 'pointer' }}>
          {busy ? 'Lezen…' : 'Bankbestand kiezen'}
          <input
            type="file"
            className="sr-only"
            accept=".xml,.csv,.txt,.tab,text/csv,text/xml,application/xml"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void read(f);
            }}
          />
        </label>
      </div>
      {error && <Notice kind="bad">{error}</Notice>}
      {result && result.unrecognized.groups.length > 0 && <Unrecognized year={year} data={result.unrecognized} onDone={onDone} />}
      {result && (
        <Notice>
          {result.format}: {result.added} nieuwe mogelijke {result.added === 1 ? 'post' : 'posten'} om te bevestigen.{' '}
          {result.accounts.map((a) => (
            <span key={a.account}>
              {a.account}: {a.transacties} transacties in {year}
              {a.inBoek ? ` (${a.inBoek} al in het huishoudboekje)` : ''}, {a.kandidaten} mogelijke posten{a.saldo1jan !== null ? `, saldo 1 januari ${formatCents(a.saldo1jan)}` : ''}.{' '}
            </span>
          ))}
          {result.warnings.join(' ')}
        </Notice>
      )}
      {result?.taalmodel && <TaalmodelResult t={result.taalmodel} />}
    </section>
  );
}

const PICK: [string, string][] = [
  ['', '—'],
  ['ib-gift', 'Gift'],
  ['ib-zorgkosten', 'Zorgkosten'],
  ['ib-lijfrente', 'Lijfrente'],
  ['ib-hypotheekrente', 'Hypotheekrente'],
  ['ib-alimentatie', 'Alimentatie'],
  ['ib-loon', 'Salaris'],
  ['ib-dividend', 'Dividend'],
  ['ib-box3-rente', 'Rente'],
];

/**
 * What the app did not recognize, per counterparty: Marc can still make a gift or a care cost of it.
 * The list lives in the backend's memory for an hour; only what is chosen is kept.
 */
function Unrecognized({ year, data, onDone }: { year: number; data: { token: string; groups: Group[] }; onDone: () => Promise<unknown> }) {
  const [filter, setFilter] = useState('');
  const [richting, setRichting] = useState<'af' | 'bij'>('af');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const shown = data.groups.filter((g) => g.richting === richting && !done.has(g.key) && (!filter || `${g.label} ${g.sample}`.toLowerCase().includes(filter.toLowerCase())));
  const chosen = Object.entries(pick).filter(([k, v]) => v && !done.has(k));
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ added: number }>(`/api/hb/ib/${year}/history/bankfile/${data.token}/add`, { groups: chosen.map(([key, tag]) => ({ key, tag })) });
      setDone(new Set([...done, ...chosen.map(([k]) => k)]));
      setMsg(`${r.added} ${r.added === 1 ? 'post' : 'posten'} toegevoegd en bevestigd.`);
      await onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="flabel">Niet herkend: kijk of er nog een gift, zorgkost of premie tussen zit</span>
      <span className="label">Per tegenpartij, grootste eerst. Deze lijst bewaart de app niet: alleen wat je kiest, komt in de historie (bevestigd). Na een uur is hij weg.</span>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="ctl sm" placeholder="Zoeken op naam of omschrijving" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 280 }} />
        <select className="ctl sm" style={{ maxWidth: 180 }} value={richting} onChange={(e) => setRichting(e.target.value as 'af' | 'bij')} aria-label="Af of bij">
          <option value="af">Uitgaven</option>
          <option value="bij">Ontvangsten</option>
        </select>
        <span className="label">{shown.length} tegenpartijen</span>
      </div>
      <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Tegenpartij</th>
              <th scope="col" className="r">
                Totaal
              </th>
              <th scope="col">Soort post</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 200).map((g) => (
              <tr key={g.key}>
                <td>
                  <b style={{ color: 'var(--nacht)' }}>{g.label}</b>
                  <div className="label">
                    {g.count}× · {nlDate(g.from)}
                    {g.to !== g.from ? ` t/m ${nlDate(g.to)}` : ''} · {g.sample}
                  </div>
                </td>
                <td className="r num">{formatCents(g.cents)}</td>
                <td>
                  <select className="ctl sm" aria-label={`Soort post voor ${g.label}`} value={pick[g.key] ?? ''} onChange={(e) => setPick({ ...pick, [g.key]: e.target.value })}>
                    {PICK.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn sm" type="button" disabled={busy || chosen.length === 0} onClick={add}>
          {busy ? 'Bezig…' : chosen.length ? `${chosen.length} tegenpartij(en) toevoegen` : 'Kies een soort post'}
        </button>
        {msg && <span className="label">{msg}</span>}
        {error && <span className="bad">{error}</span>}
      </div>
    </div>
  );
}

/** What the language model decided for the file, and what it turned down that a word rule would have taken. */
function TaalmodelResult({ t }: { t: NonNullable<BankFileResult['taalmodel']> }) {
  return (
    <Notice kind={t.error || t.notJudged ? 'warn' : 'info'}>
      <span>
        Het taalmodel besliste over {t.judged} {t.judged === 1 ? 'tegenpartij' : 'tegenpartijen'}
        {t.asked ? ` (${t.asked} nieuw gevraagd)` : ' (alles al eerder beoordeeld)'}.
        {t.notJudged ? ` ${t.notJudged} niet beoordeeld (taalmodel uit, geen sleutel, daglimiet of een persoon): daar beslissen de vaste regels.` : ''}
        {t.error ? ` Fout: ${t.error}` : ''}
      </span>
      {t.afgewezen.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ cursor: 'pointer' }}>Niet overgenomen ondanks een trefwoord of register ({t.afgewezen.length})</summary>
          <ul className="plain" style={{ marginTop: 6 }}>
            {t.afgewezen.map((a, i) => (
              <li key={i}>
                <b>{a.counterparty ?? '—'}</b> · {a.description}: {a.reden}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Notice>
  );
}
