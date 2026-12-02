import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Icon } from '../components/Icons';
import { Notice, PageHead } from '../components/Shell';
import { TransactionUpload } from '../components/TransactionUpload';
import { api, errorText, get, post } from '../lib/api';
import { shortDate } from '../lib/hooks';
import { type ImportJob, type ImportState, importState } from '../lib/import-state';

interface Connection {
  id: number;
  bank: string;
  method: 'psd2' | 'handmatig';
  configFile: string;
  accounts: { id: string; name: string }[];
  validUntil: string | null;
  daysLeft: number | null;
  status: string | null;
  lastTransaction: string | null;
  lastUpload: string | null;
  sessionAccountsExtra: boolean;
}
interface BanksResponse {
  connections: Connection[];
  import: ImportJob | null;
  importRequested: string | null;
  enableBanking: boolean;
  uploadEnabled: boolean;
  redirectUrl: string;
  backfills: Backfill[];
}

interface Backfill {
  file: string;
  status: 'bezig' | 'klaar' | 'fout';
  bank: string;
  vanaf: string | null;
  at: string;
  accounts: { name: string; added: number; skipped: number; created: boolean; warning: string | null }[];
  message: string | null;
}

const longDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTime = (iso: string) => new Date(iso).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "new transactions: 23, duplicates skipped: 61, accounts without data: 0" → Dutch. */
function importSummary(msg: string | null | undefined): string | null {
  if (!msg) return null;
  const m = /new transactions: (-?\d+)(?:, duplicates skipped: (\d+))?/.exec(msg);
  if (!m) return msg;
  return `${m[1]} nieuwe transacties${m[2] ? `, ${m[2]} dubbele overgeslagen` : ''}`;
}

/** In deze toestanden haalt de pagina elke 5 seconden de status opnieuw op. */
const POLLING: ImportState[] = ['aangevraagd', 'geen-reactie', 'loopt'];
const IMPORT_TITLE: Record<ImportState, string> = {
  onbekend: 'Nog geen status van de planner',
  aangevraagd: 'Import aangevraagd…',
  'geen-reactie': 'De planner reageert niet',
  loopt: 'Import loopt…',
  mislukt: 'Laatste import mislukt',
  gelukt: 'Import gelukt',
  'nog-niet': 'Nog geen import',
};
const IMPORT_DETAIL: Partial<Record<ImportState, string>> = {
  aangevraagd: 'De planner start de import binnen een halve minuut.',
  'geen-reactie': 'De import is aangevraagd maar niet gestart. Controleer of geld-ops draait op de server.',
  loopt: 'Transacties worden opgehaald. Dit kan een paar minuten duren.',
};

export function Bankkoppelingen() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ['banks'],
    queryFn: () => get<BanksResponse>('/api/hb/banks'),
    // While an import that was asked for has not run yet, look again every 5 seconds.
    refetchInterval: (query) => {
      const d = query.state.data;
      if (d?.backfills.some((b) => b.status === 'bezig')) return 3000;
      return d && POLLING.includes(importState(d.import, d.importRequested, Date.now())) ? 5000 : false;
    },
  });
  const d = q.data;
  const result = params.get('koppeling');
  const state = importState(d?.import, d?.importRequested, q.dataUpdatedAt);
  const running = state === 'aangevraagd' || state === 'loopt';

  const connect = async (body: { connectionId?: number; aspsp?: { name: string; country: string }; vanaf?: string | null }) => {
    setError(null);
    try {
      const r = await post<{ url: string }>('/api/hb/banks/connect', body);
      window.location.assign(r.url);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const importNow = async () => {
    setError(null);
    try {
      await post('/api/hb/banks/import');
      await qc.invalidateQueries({ queryKey: ['banks'] });
    } catch (err) {
      setError(errorText(err));
    }
  };

  const imp = d?.import;
  const failed = state === 'mislukt' || state === 'geen-reactie';
  const detail = IMPORT_DETAIL[state];

  return (
    <>
      <PageHead kicker="PSD2 via Enable Banking · handmatige upload voor banken zonder koppeling" title="Bankkoppelingen">
        {d?.enableBanking && (
          <button className="btn ghost" type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
            Bank koppelen
          </button>
        )}
      </PageHead>

      {result === 'ok' && (
        <Notice>
          Koppeling {params.get('bank')} vernieuwd: {params.get('rekeningen')} {params.get('rekeningen') === '1' ? 'rekening' : 'rekeningen'} in de import
          {params.get('overgeslagen') !== '0' ? `, ${params.get('overgeslagen')} overgeslagen (niet in Firefly, bijvoorbeeld zakelijk)` : ''}. De volgende import gebruikt de nieuwe toestemming.{' '}
          <button className="btn link sm" type="button" onClick={() => setParams({}, { replace: true })}>
            Sluiten
          </button>
        </Notice>
      )}
      {result === 'fout' && (
        <Notice kind="bad">
          Koppelen is niet gelukt: {params.get('reden')}{' '}
          <button className="btn link sm" type="button" onClick={() => setParams({}, { replace: true })}>
            Sluiten
          </button>
        </Notice>
      )}
      {(q.isError || error) && <Notice kind="bad">{error ?? errorText(q.error)}</Notice>}
      {result === 'kies' && params.get('token') && <ChooseAccounts token={params.get('token')!} onDone={() => { setParams({}, { replace: true }); void qc.invalidateQueries({ queryKey: ['banks'] }); }} />}
      {adding && <AddBank onPick={(a, vanaf) => connect({ aspsp: a, vanaf })} />}
      {d && !adding && d.connections.length === 0 && d.enableBanking && (
        <section className="card">
          <h2>Nog geen bank gekoppeld</h2>
          <span className="label">Koppel je bank: kies de bank, log in bij je bank en geef toestemming. Daarna komen je transacties elke dag vanzelf binnen.</span>
          <div>
            <button className="btn" type="button" onClick={() => setAdding(true)}>
              Bank koppelen
            </button>
          </div>
        </section>
      )}
      {d?.backfills
        .filter((b) => b.status === 'bezig' || Date.now() - Date.parse(b.at) < 24 * 3600_000)
        .slice(0, 1)
        .map((b) => <BackfillCard key={b.file + b.at} b={b} />)}

      <section className="card" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20, background: failed ? 'var(--bad-bg)' : undefined }}>
        <span className={`ic ${failed ? 'bad' : 'info'}`} aria-hidden="true">
          <Icon name={failed ? 'alert' : 'check'} strokeWidth={2} />
        </span>
        <div role="status" aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 300px' }}>
          <b style={{ color: failed ? 'var(--bad)' : 'var(--nacht)', fontSize: 17 }}>
            {state === 'gelukt' && imp?.last_success ? `Import gelukt (${shortDate(imp.last_success)})` : IMPORT_TITLE[state]}
          </b>
          <span className="label">
            {detail ?? [imp?.last_try ? dateTime(imp.last_try) : null, state === 'mislukt' ? imp?.last_error : importSummary(imp?.last_message), 'volgende import morgen vanaf 06:00'].filter(Boolean).join(' · ')}
          </span>
        </div>
        <button className="btn" type="button" onClick={importNow} disabled={running}>
          {running ? 'Bezig…' : 'Nu importeren'}
        </button>
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
        {d?.connections.map((c) => (c.method === 'psd2' ? <Psd2Card key={c.id} c={c} canRenew={d.enableBanking} onRenew={() => connect({ connectionId: c.id })} /> : <ManualCard key={c.id} c={c} uploadEnabled={d.uploadEnabled} />))}
        {d && !d.connections.some((c) => c.method === 'handmatig') && (
          <article className="card">
            <h2>Handmatige bank (NN)</h2>
            <p style={{ fontSize: 14 }}>
              Nog geen importconfiguratie voor een handmatige bank. Doe de eerste upload één keer in de importer (<b>File</b>), sla de configuratie op als <code>data/importer/manual/nn-camt.json</code>, en daarna upload je hier.
            </p>
          </article>
        )}
      </div>

      <TransactionUpload key={`${params.get('rekening')}-${params.get('vanaf')}`} presetAccount={params.get('rekening')} presetFrom={params.get('vanaf')} />

      <PurgeDeleted />

      <section className="card">
        <h2>Zo werkt koppelen en vernieuwen</h2>
        <div className="row" style={{ gap: 20 }}>
          <div className="step">
            <b className="n">1</b>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <h3>Klik op Vernieuwen (of Bank toevoegen)</h3>
              <span className="label">De rekening moet één keer in het Control Panel van Enable Banking staan (restricted mode).</span>
            </div>
          </div>
          <div className="step">
            <b className="n">2</b>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <h3>Log in bij je bank</h3>
              <span className="label">Je geeft toestemming voor maximaal 180 dagen alleen-lezen.</span>
            </div>
          </div>
          <div className="step">
            <b className="n">3</b>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <h3>Terug in de app</h3>
              <span className="label">De importconfiguratie wordt vanzelf bijgewerkt. Geen JSON downloaden.</span>
            </div>
          </div>
        </div>
        {d && (
          <span className="label">
            {d.enableBanking ? (
              <>
                Terugkeer van de bank via de bestaande redirect-URL: <code>{d.redirectUrl}</code>
              </>
            ) : (
              'Koppelen vanuit de app is nog niet ingesteld: in de .env ontbreekt ENABLE_BANKING_APP_ID, of de sleutel staat niet in /data/geld/secrets/enablebanking.pem.'
            )}
          </span>
        )}
      </section>
    </>
  );
}

function Psd2Card({ c, canRenew, onRenew }: { c: Connection; canRenew: boolean; onRenew: () => void }) {
  const expired = c.daysLeft !== null && c.daysLeft < 0;
  const soon = c.daysLeft !== null && c.daysLeft <= 21;
  const pct = c.daysLeft !== null ? Math.max(0, Math.min(100, Math.round((c.daysLeft / 180) * 100))) : 0;
  return (
    <article className="card" style={{ gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2>{c.bank}</h2>
          <span className="label">{c.accounts.map((a) => a.name).join(', ')}</span>
        </div>
        <span className={`st ${expired ? 'b' : soon ? 'w' : 'ok'}`}>{expired ? 'Verlopen' : soon ? 'Verloopt binnenkort' : 'Gekoppeld'}</span>
      </div>
      <div className="kv3">
        <div>
          <span className="label">Gegevens t/m</span>
          <b>{c.lastTransaction ? shortDate(c.lastTransaction) : '—'}</b>
        </div>
        <div>
          <span className="label">Toestemming tot</span>
          <b className="num">{c.validUntil ? longDate(c.validUntil) : '—'}</b>
        </div>
        <div>
          <span className="label">Status</span>
          <b>{c.status ? (c.status === 'AUTHORIZED' ? 'Actief' : c.status.startsWith('fout') ? 'Onbekend' : c.status) : '—'}</b>
        </div>
      </div>
      {c.daysLeft !== null && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="track" role="img" aria-label={`Nog ${c.daysLeft} dagen`}>
            <i className={expired ? 'b' : soon ? 'w' : ''} style={{ width: `${pct}%` }} />
          </div>
          <span className="label">{expired ? 'Vernieuw de koppeling om weer te importeren.' : `Nog ${c.daysLeft} dagen. Je krijgt 3 weken vooraf een melding.`}</span>
        </div>
      )}
      {c.sessionAccountsExtra && (
        <span style={{ fontSize: 14 }}>Deze koppeling geeft ook toegang tot een rekening die niet in Firefly staat (bijvoorbeeld zakelijk). Die wordt niet geïmporteerd.</span>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button className="btn ghost" type="button" onClick={onRenew} disabled={!canRenew} title={canRenew ? undefined : 'Enable Banking is niet ingesteld'}>
          Vernieuwen
        </button>
      </div>
      <RemoveConnection c={c} />
    </article>
  );
}

/** Koppeling verwijderen, met een tweede klik als bevestiging. Boekingen blijven staan. */
function RemoveConnection({ c }: { c: Connection }) {
  const qc = useQueryClient();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/hb/banks/${c.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['banks'] });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  if (!ask)
    return (
      <div>
        <button className="btn ghost" type="button" onClick={() => setAsk(true)} style={{ color: 'var(--bad)' }}>
          Koppeling verwijderen
        </button>
      </div>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--lijn)', paddingTop: 14 }}>
      <b>{c.bank} verwijderen?</b>
      <span className="label">
        De dagelijkse import stopt voor {c.accounts.map((a) => a.name).join(', ') || 'deze rekening'}. Boekingen die al binnen zijn blijven staan, net als de rekening zelf. Later opnieuw koppelen kan altijd via Bank toevoegen.
      </span>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button className="btn" type="button" disabled={busy} onClick={() => void remove()} style={{ background: 'var(--bad)', borderColor: 'var(--bad)' }}>
          {busy ? 'Verwijderen…' : 'Ja, verwijderen'}
        </button>
        <button className="btn ghost" type="button" disabled={busy} onClick={() => setAsk(false)}>
          Annuleren
        </button>
      </div>
      {error && <span className="bad">{error}</span>}
    </div>
  );
}

function ManualCard({ c, uploadEnabled }: { c: Connection; uploadEnabled: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const last = [c.lastUpload?.slice(0, 10), c.lastTransaction].filter(Boolean).sort().at(-1) ?? null;

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    setLog(null);
    try {
      const res = await fetch(`/api/hb/banks/${c.id}/upload?filename=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
        credentials: 'same-origin',
      });
      const j = (await res.json()) as { ok?: boolean; error?: string; log?: string[] };
      if (!res.ok) throw new Error(j.error ?? `Fout ${res.status}`);
      setLog(j.log ?? []);
      await Promise.all([qc.invalidateQueries({ queryKey: ['banks'] }), qc.invalidateQueries({ queryKey: ['transactions'] })]);
    } catch (err) {
      setError(errorText(err) || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="card" style={{ gap: 16, border: '1.5px solid var(--nacht)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2>{c.bank}</h2>
          <span className="label">{c.accounts.map((a) => a.name).join(', ')} · geen live koppeling</span>
        </div>
        <span className="st man">Handmatig</span>
      </div>
      <div className="kv3">
        <div>
          <span className="label">Laatste upload</span>
          <b>{c.lastUpload ? dateTime(c.lastUpload) : 'Nog geen'}</b>
        </div>
        <div>
          <span className="label">Bijgewerkt t/m</span>
          <b className="num">{last ? shortDate(last) : '30 sep (beginsaldo)'}</b>
        </div>
        <div>
          <span className="label">Herinnering na</span>
          <b className="num">30 dagen</b>
        </div>
      </div>
      <div
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f && uploadEnabled) void upload(f);
        }}
      >
        <b style={{ color: 'var(--nacht)' }}>Sleep een export hierheen</b>
        <span className="label">CAMT.053 (voorkeur) of CSV uit de app of de website van de bank. Overlappende perioden mogen: dubbele transacties worden overgeslagen.</span>
        <button className="btn" type="button" disabled={busy || !uploadEnabled} onClick={() => input.current?.click()}>
          {busy ? 'Uploaden…' : 'Bestand kiezen'}
        </button>
        <input
          ref={input}
          type="file"
          accept=".xml,.csv,.txt"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
        {!uploadEnabled && <span className="label">Uploaden via de app is niet ingesteld (AUTO_IMPORT_SECRET bij de backend).</span>}
      </div>
      {error && <span className="bad">{error}</span>}
      {log && (
        <div style={{ fontSize: 13, background: 'var(--parel)', borderRadius: 6, padding: '10px 12px' }}>
          <b>Resultaat van de importer:</b>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {log.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      <span className="label">Configuratie: {c.configFile}. Komt deze bank bij Enable Banking, dan kan hij mee in de dagelijkse import.</span>
      <RemoveConnection c={c} />
    </article>
  );
}

const year = new Date().getFullYear();
const VANAF = [
  { key: '30', label: 'Laatste 30 dagen', value: null },
  { key: 'jaar', label: `Vanaf 1 januari ${year}`, value: `${year}-01-01` },
  { key: 'vorig', label: `Vanaf 1 januari ${year - 1}`, value: `${year - 1}-01-01` },
  { key: 'eigen', label: 'Eigen datum', value: '' },
] as const;

/** Bank koppelen: choose the bank and how far back, then off to the bank's login. */
function AddBank({ onPick }: { onPick: (a: { name: string; country: string }, vanaf: string | null) => void }) {
  const q = useQuery({ queryKey: ['aspsps'], queryFn: () => get<{ aspsps: { name: string; country: string }[] }>('/api/hb/banks/aspsps'), staleTime: 3600_000 });
  const [name, setName] = useState('');
  const [mode, setMode] = useState<(typeof VANAF)[number]['key']>('jaar');
  const [own, setOwn] = useState(`${year - 1}-01-01`);
  const vanaf = mode === 'eigen' ? own || null : (VANAF.find((v) => v.key === mode)!.value as string | null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Bank koppelen</h2>
        <span className="src calc">Alleen lezen · via Enable Banking</span>
      </div>
      <div className="grid2">
        <div className="field">
          <label className="flabel" htmlFor="aspsp">
            Bank
          </label>
          <select id="aspsp" className="ctl" value={name} onChange={(e) => setName(e.target.value)}>
            <option value="">{q.isPending ? 'Laden…' : 'Kies je bank'}</option>
            {q.data?.aspsps.map((a) => (
              <option key={a.name} value={a.name}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="flabel" htmlFor="vanaf">
            Transacties inladen
          </label>
          <select id="vanaf" className="ctl" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            {VANAF.map((v) => (
              <option key={v.key} value={v.key}>
                {v.label}
              </option>
            ))}
          </select>
          {mode === 'eigen' && <input className="ctl" type="date" aria-label="Vanaf" value={own} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setOwn(e.target.value)} />}
        </div>
      </div>
      <span className="label">
        Je gaat naar je bank om in te loggen en toestemming te geven (maximaal 180 dagen, daarna vernieuwen). Terug in de app kies je welke rekeningen in je huishoudboekje komen; nieuwe rekeningen
        maakt de app zelf aan, met het saldo van de bank. Hoe ver terug kan, bepaalt de bank (vaak een jaar of langer, soms 90 dagen). Wat de bank niet geeft, kun je hieronder uploaden.
      </span>
      <div>
        <button className="btn" type="button" disabled={!name || (mode === 'eigen' && !own)} onClick={() => onPick({ name, country: 'NL' }, vanaf)}>
          Naar {name || 'je bank'}
        </button>
      </div>
      {q.isError && <span className="bad">{errorText(q.error)}</span>}
    </section>
  );
}

/** Back from the bank with accounts that are not in the household ledger yet: which ones go in? */
function ChooseAccounts({ token, onDone }: { token: string; onDone: () => void }) {
  const q = useQuery({ queryKey: ['bank-pending', token], queryFn: () => get<{ bank: string; vanaf: string | null; unknown: { uid: string; iban: string; name: string | null }[]; known: number }>(`/api/hb/banks/pending/${token}`), retry: false });
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (q.isError) return <Notice kind="bad">{errorText(q.error)}</Notice>;
  if (!q.data) return <div className="spinner">Laden…</div>;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/hb/banks/pending/${token}`, { add: q.data!.unknown.filter((u) => !off.has(u.uid)).map((u) => u.uid) });
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Welke rekeningen van {q.data.bank}?</h2>
      </div>
      <span className="label">
        Toestemming gelukt. Deze rekeningen staan nog niet in je huishoudboekje; de app maakt ze aan met het saldo van de bank. Vink uit wat er niet in hoort, zoals een zakelijke rekening
        {q.data.known ? ` (${q.data.known} andere ${q.data.known === 1 ? 'rekening staat' : 'rekeningen staan'} er al in)` : ''}.
      </span>
      <ul className="plain">
        {q.data.unknown.map((u) => (
          <li key={u.uid}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={!off.has(u.uid)} onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(u.uid); else n.add(u.uid); setOff(n); }} />
              <b style={{ color: 'var(--nacht)' }}>{u.name ?? u.iban}</b> <span className="label">{u.iban}</span>
            </label>
          </li>
        ))}
      </ul>
      <div>
        <button className="btn" type="button" disabled={busy} onClick={go}>
          {busy ? 'Bezig…' : q.data.vanaf ? `Verder en inladen vanaf ${q.data.vanaf.split('-').reverse().join('-')}` : 'Verder'}
        </button>
      </div>
      {error && <span className="bad">{error}</span>}
      <span className="label">Wat je uitvinkt, vraagt de app bij het vernieuwen niet opnieuw.</span>
    </section>
  );
}

/** Progress of fetching the history right after linking. */
function BackfillCard({ b }: { b: Backfill }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>{b.status === 'bezig' ? `Transacties van ${b.bank} inladen…` : `${b.bank} gekoppeld`}</h2>
        <span className={`pill ${b.status === 'fout' ? 'warn' : b.status === 'klaar' ? 'ok' : ''}`}>{b.status === 'bezig' ? 'Bezig' : b.status === 'klaar' ? 'Klaar' : 'Deels mislukt'}</span>
      </div>
      {b.vanaf && <span className="label">Vanaf {b.vanaf.split('-').reverse().join('-')}. De recente dagen (tot 30 terug, niet vóór deze datum) komen met de dagelijkse import, die nu start.</span>}
      <ul className="plain">
        {b.accounts.map((a) => (
          <li key={a.name}>
            <b style={{ color: 'var(--nacht)' }}>{a.name}</b>
            {a.created ? ' (nieuw)' : ''}: {a.added} transacties ingeladen{a.skipped ? `, ${a.skipped} stonden er al` : ''}
            {a.warning && <div className="label warn">{a.warning}</div>}
          </li>
        ))}
      </ul>
      {b.message && <span className="label">{b.message}</span>}
    </section>
  );
}

const PURGE_CONFIRM = 'OPRUIMEN';

/** Verwijderde boekingen definitief wissen, zodat de import ze niet meer als dubbel overslaat. */
function PurgeDeleted() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = useQuery({
    queryKey: ['purge'],
    queryFn: () => get<{ backup: { name: string; at: string } | null; problem: string | null }>('/api/hb/purge'),
    enabled: open,
  });
  const purge = async () => {
    setBusy(true);
    setError(null);
    try {
      await post('/api/hb/purge', { confirm: typed.trim() });
      await qc.invalidateQueries();
      setDone(true);
      setOpen(false);
      setTyped('');
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };
  return (
    <section className="card" style={{ gap: 12, border: open ? '1.5px solid var(--bad)' : undefined }}>
      <h2>Verwijderde boekingen opruimen</h2>
      <span className="label">Firefly onthoudt boekingen die je hebt verwijderd. De import slaat ze daarna over als dubbel. Na het opruimen kun je ze opnieuw importeren.</span>
      {done && <Notice>Opgeruimd. Klik nu op Nu importeren.</Notice>}
      {!open && (
        <div>
          <button className="btn ghost" type="button" onClick={() => { setOpen(true); setDone(false); }} style={{ color: 'var(--bad)' }}>
            Opruimen…
          </button>
        </div>
      )}
      {open && (
        <>
          <span>
            Alles wat je ooit in Firefly hebt verwijderd, wordt <b>definitief</b> gewist: boekingen, rekeningen, categorieën, budgetten en regels. Wat je nu ziet, blijft staan. Dit kun je niet ongedaan maken, behalve met een back-up.
          </span>
          {info.isLoading && <span className="label">Back-up controleren…</span>}
          {info.error && <span className="bad">{errorText(info.error)}</span>}
          {info.data?.problem && <span className="bad">{info.data.problem} Opruimen kan pas na een goede back-up.</span>}
          {info.data && !info.data.problem && (
            <>
              {info.data.backup && <span className="label">Laatste back-up: {dateTime(info.data.backup.at)}</span>}
              <label className="label" htmlFor="purge-confirm">
                Typ <b>{PURGE_CONFIRM}</b> om te bevestigen
              </label>
              <input id="purge-confirm" className="ctl" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" type="button" disabled={busy || !info.data || Boolean(info.data.problem) || typed.trim() !== PURGE_CONFIRM} onClick={() => void purge()} style={{ background: 'var(--bad)', borderColor: 'var(--bad)' }}>
              {busy ? 'Opruimen…' : 'Definitief opruimen'}
            </button>
            <button className="btn ghost" type="button" disabled={busy} onClick={() => { setOpen(false); setTyped(''); setError(null); }}>
              Annuleren
            </button>
          </div>
        </>
      )}
      {error && <span className="bad">{error}</span>}
    </section>
  );
}
