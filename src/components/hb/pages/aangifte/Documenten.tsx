import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Notice } from '../../components/Shell';
import { del, errorText, get, post, put, uploadFile } from '../../lib/api';
import { formatCents } from '../../lib/money';
import type { DocumentExtract, DocumentKind, DocumentsMeta, DocumentsResponse, ExtractSummary, IbReport, RequiredResponse, TaxDocument } from '../../lib/types';
import { AangifteHead, useYear } from './common';
import { SlotRow } from './SlotRow';

/**
 * Aangifte → Documenten: annual statements and other proof per tax year, linked to the input fields
 * they support. Files stay in the Marc OS database and never go to the language model.
 */
export function Documenten() {
  const year = useYear();
  return <DocumentenYear key={year} year={year} />;
}

function DocumentenYear({ year }: { year: number }) {
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['ib-documents-meta'], queryFn: () => get<DocumentsMeta>('/api/hb/ib/documents/meta'), staleTime: Infinity });
  const docs = useQuery({ queryKey: ['ib-documents', year], queryFn: () => get<DocumentsResponse>(`/api/hb/ib/${year}/documents`) });
  // Which filled-in posts still lack a document: from the calculation with the stored input.
  const report = useQuery({ queryKey: ['ib-report', year, 'docs'], queryFn: () => post<IbReport>(`/api/hb/ib/${year}/calculate`, {}) });
  const lastYear = useQuery({ queryKey: ['ib-documents', year - 1], queryFn: () => get<DocumentsResponse>(`/api/hb/ib/${year - 1}/documents`) });

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['ib-required', year] }),
      qc.invalidateQueries({ queryKey: ['ib-documents', year] }),
      qc.invalidateQueries({ queryKey: ['ib-report', year] }),
      qc.invalidateQueries({ queryKey: ['ib-preview', year] }),
    ]);

  const senders = useMemo(() => {
    const all = [...(docs.data?.documents ?? []), ...(lastYear.data?.documents ?? [])].map((d) => d.sender);
    return [...new Set(all)].sort((a, b) => a.localeCompare(b, 'nl'));
  }, [docs.data, lastYear.data]);

  if (meta.isError || docs.isError) {
    return (
      <>
        <AangifteHead year={year} tab="documenten" />
        <Notice kind="bad">{errorText(meta.error ?? docs.error)}</Notice>
      </>
    );
  }
  if (!meta.data || !docs.data) {
    return (
      <>
        <AangifteHead year={year} tab="documenten" />
        <div className="spinner">Laden…</div>
      </>
    );
  }
  const m = meta.data;
  const kindLabel = Object.fromEntries(m.kinds.map((k) => [k.kind, k.label])) as Record<DocumentKind, string>;
  const fieldLabel = Object.fromEntries(m.fields.map((f) => [f.field, f.label]));
  const list = docs.data.documents;
  const zonder = report.data?.documenten.zonderDocument ?? [];

  return (
    <>
      <AangifteHead year={year} tab="documenten" />

      <Notice>
        Jaaropgaven en andere onderbouwing bij de aangifte {year}. De bestanden staan in Marc OS (en in de versleutelde back-up) en gaan nooit naar het taalmodel. De app leest PDF's met tekst, CSV en Excel zelf uit (scans en foto's niet) en zet de bedragen als voorstel op Voorinvullen. Koppel elk
        document aan de posten die het onderbouwt; de checklist en de invoer laten zien waar nog iets ontbreekt.
      </Notice>
      {docs.data.missingFromLastYear.length > 0 && (
        <Notice kind="warn">
          Vorig jaar wel, dit jaar nog niet: {docs.data.missingFromLastYear.map((x) => `${x.sender} (${kindLabel[x.kind] ?? x.kind})`).join(', ')}.
        </Notice>
      )}

      <RequiredCard year={year} onChanged={refresh} />

      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="stack" style={{ flex: '999 1 520px', minWidth: 0 }}>
          <UploadCard year={year} meta={m} senders={senders} onDone={refresh} />

          <section className="card">
            <div className="card-head">
              <h2>Documenten {year}</h2>
              <span className="src">{list.length === 1 ? '1 document' : `${list.length} documenten`}</span>
            </div>
            {list.length === 0 ? (
              <p className="empty">Nog geen documenten. Begin met de jaaropgaven van de banken (saldo op 1 januari), de WOZ-beschikking en de jaaropgave van de hypotheek.</p>
            ) : (
              <div className="stack" style={{ gap: 0 }}>
                {list.map((d) => (
                  <DocumentRow key={d.id} doc={d} meta={m} kindLabel={kindLabel} fieldLabel={fieldLabel} extract={docs.data.extracts[d.id] ?? null} onChanged={refresh} />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="card" style={{ flex: '1 1 260px', maxWidth: 360 }} aria-label="Per post">
          <div className="card-head">
            <h2>Per post</h2>
          </div>
          {zonder.length > 0 && (
            <div className="field">
              <span className="flabel">Ingevuld, maar zonder document</span>
              <ul className="plain">
                {zonder.map((z) => (
                  <li key={z.veld}>
                    <span className="pill warn">geen</span> {z.label}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="field">
            <span className="flabel">Gekoppeld</span>
            <ul className="plain">
              {m.fields
                .filter((f) => docs.data.perField[f.field])
                .map((f) => (
                  <li key={f.field}>
                    <span className="pill ok">{docs.data.perField[f.field]}</span> {f.label}
                  </li>
                ))}
              {!Object.keys(docs.data.perField).length && <li className="label">Nog niets gekoppeld.</li>}
            </ul>
          </div>
          <Link className="btn ghost sm" to={`/aangifte/${year}/invoer`}>
            Naar de invoer
          </Link>
        </aside>
      </div>
    </>
  );
}

/**
 * Benodigde stukken: everything the return needs that does not come in through a bank link, built
 * from the own accounts and the situation of the year. Each line has its own upload button.
 */
function RequiredCard({ year, onChanged }: { year: number; onChanged: () => Promise<unknown> }) {
  const q = useQuery({ queryKey: ['ib-required', year], queryFn: () => get<RequiredResponse>(`/api/hb/ib/${year}/required`) });
  const [error, setError] = useState<string | null>(null);
  const mb = useQuery({ queryKey: ['moneybird-status'], queryFn: () => get<{ configured: boolean }>('/api/hb/ib/moneybird/status'), staleTime: 300_000 });
  const mbConfigured = Boolean(mb.data?.configured);

  if (q.isError) return <Notice kind="bad">{errorText(q.error)}</Notice>;
  if (!q.data) return <div className="spinner">Benodigde stukken laden…</div>;
  const { slots, situation, situationKeys } = q.data;
  const present = slots.filter((s) => s.status === 'aanwezig').length;
  const nvt = slots.filter((s) => s.status === 'nvt').length;
  const missingNeeded = slots.filter((s) => s.status === 'ontbreekt' && s.need === 'nodig').length;
  const groups = [...new Set(slots.map((s) => s.group))];

  const setSit = async (key: string, value: boolean) => {
    setError(null);
    try {
      await put(`/api/hb/ib/${year}/situation`, { key, value });
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <section className="card" aria-label="Benodigde stukken">
      <div className="card-head">
        <h2>Benodigde stukken {year}</h2>
        <span className={`pill ${missingNeeded ? 'warn' : 'ok'}`}>
          {present} van {slots.length - nvt} aanwezig{missingNeeded ? ` · ${missingNeeded} nodig` : ''}
        </span>
      </div>
      <div className="field">
        <span className="flabel">Wat speelde er in {year}?</span>
        <div className="fieldchips">
          {situationKeys.map((k) => (
            <label key={k.key}>
              <input type="checkbox" checked={Boolean(situation.value[k.key])} onChange={(e) => setSit(k.key, e.target.checked)} />
              {k.label}
              {situation.set[k.key] === undefined && situation.value[k.key] && <span className="label">(uit de invoer)</span>}
            </label>
          ))}
        </div>
        <span className="label">Per bankrekening in het huishoudboekje staat er een jaaroverzicht in de lijst. Een rekening die er op 1 januari nog niet was: zet hem op n.v.t.</span>
      </div>
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
      {groups.map((g) => (
        <div key={g} className="stack" style={{ gap: 0 }}>
          <span className="flabel">{g}</span>
          {slots
            .filter((s) => s.group === g)
            .map((s) => (
              <SlotRow key={s.key} year={year} slot={s} moneybird={mbConfigured} onChanged={onChanged} />
            ))}
        </div>
      ))}
    </section>
  );
}

function UploadCard({ year, meta, senders, onDone }: { year: number; meta: DocumentsMeta; senders: string[]; onDone: () => Promise<unknown> }) {
  const [files, setFiles] = useState<File[]>([]);
  const [kind, setKind] = useState<DocumentKind>('bank');
  const [sender, setSender] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [result, setResult] = useState<{ ok: string[]; bad: string[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ids = { kind: useId(), sender: useId(), title: useId(), list: useId(), file: useId() };
  const tooBig = files.filter((f) => f.size > meta.maxBytes);

  const upload = async () => {
    setBusy(true);
    const ok: string[] = [];
    const bad: string[] = [];
    for (const f of files) {
      try {
        await uploadFile(`/api/hb/ib/${year}/documents`, f, { filename: f.name, kind, sender: sender.trim(), ...(title.trim() ? { title: title.trim() } : {}) });
        ok.push(f.name);
      } catch (err) {
        bad.push(`${f.name}: ${errorText(err)}`);
      }
    }
    setResult({ ok, bad });
    setBusy(false);
    if (ok.length) {
      setFiles([]);
      setTitle('');
      if (input.current) input.current.value = '';
      await onDone();
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>Ander document toevoegen</h2>
        <span className="src calc">PDF, JPG, PNG, HEIC, Excel of CSV · max. {Math.round(meta.maxBytes / 1024 / 1024)} MB</span>
      </div>
      <div
        className={`dropzone${over ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          setFiles([...e.dataTransfer.files]);
          setResult(null);
        }}
      >
        <label htmlFor={ids.file} className="flabel">
          Bestand(en)
        </label>
        <input
          ref={input}
          id={ids.file}
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.csv,.txt,application/pdf,image/*"
          onChange={(e) => {
            setFiles([...(e.target.files ?? [])]);
            setResult(null);
          }}
        />
        {files.length > 0 && <span className="label">{files.map((f) => f.name).join(', ')}</span>}
        <div className="grid2">
          <div className="field">
            <label htmlFor={ids.kind}>Soort</label>
            <select id={ids.kind} className="ctl" value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>
              {meta.kinds.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
            <span className="label">Koppelt aan: {meta.kinds.find((k) => k.kind === kind)?.fields.map((f) => meta.fields.find((x) => x.field === f)?.label).join(', ') || 'niets (kies na het uploaden)'}</span>
          </div>
          <div className="field">
            <label htmlFor={ids.sender}>Afzender</label>
            <input id={ids.sender} className="ctl" list={ids.list} value={sender} maxLength={120} placeholder="Bijvoorbeeld Rabobank" onChange={(e) => setSender(e.target.value)} />
            <datalist id={ids.list}>
              {senders.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label htmlFor={ids.title}>Titel (optioneel)</label>
            <input id={ids.title} className="ctl" value={title} maxLength={200} placeholder="Bijvoorbeeld Jaaroverzicht spaarrekening" onChange={(e) => setTitle(e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn" type="button" disabled={busy || files.length === 0 || !sender.trim() || tooBig.length > 0} onClick={upload}>
            {busy ? 'Uploaden…' : files.length > 1 ? `${files.length} bestanden uploaden` : 'Uploaden'}
          </button>
          {tooBig.length > 0 && <span className="bad">Te groot: {tooBig.map((f) => f.name).join(', ')}</span>}
          {!sender.trim() && files.length > 0 && <span className="label">Vul de afzender in.</span>}
        </div>
        {result && (result.ok.length > 0 || result.bad.length > 0) && (
          <div role="status">
            {result.ok.length > 0 && <p>Opgeslagen: {result.ok.join(', ')}.</p>}
            {result.bad.map((b) => (
              <p key={b} className="bad">
                {b}
              </p>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function DocumentRow({
  doc,
  meta,
  kindLabel,
  fieldLabel,
  extract,
  onChanged,
}: {
  doc: TaxDocument;
  meta: DocumentsMeta;
  kindLabel: Record<DocumentKind, string>;
  fieldLabel: Record<string, string>;
  extract: ExtractSummary | null;
  onChanged: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ kind: doc.kind, sender: doc.sender, title: doc.title ?? '', note: doc.note ?? '', fields: doc.fields });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await put(`/api/hb/ib/documents/${doc.id}`, { kind: draft.kind, sender: draft.sender.trim(), title: draft.title.trim() || null, note: draft.note.trim() || null, fields: draft.fields });
      await onChanged();
      setEditing(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm(`${doc.filename} van ${doc.sender} verwijderen? Het bestand wordt ook uit Marc OS verwijderd (de back-ups van de afgelopen 30 dagen houden het nog).`)) return;
    try {
      await del(`/api/hb/ib/documents/${doc.id}`);
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="docrow">
      <div className="docmain">
        <div>
          <b style={{ color: 'var(--nacht)' }}>{doc.sender}</b>
          {doc.title && <span> — {doc.title}</span>}
          <div className="label">
            {kindLabel[doc.kind] ?? doc.kind} · {doc.filename} · {sizeText(doc.size)} · {uploadedText(doc.uploaded_at)}
          </div>
          {!editing && (
            <div className="fieldchips" style={{ marginTop: 6 }}>
              {doc.fields.length ? doc.fields.map((f) => <span key={f} className="pill ok">{fieldLabel[f] ?? f}</span>) : <span className="pill warn">Nog aan geen post gekoppeld</span>}
            </div>
          )}
          {doc.note && !editing && <div className="label" style={{ marginTop: 4 }}>{doc.note}</div>}
          {!editing && <ReadStatus doc={doc} extract={extract} onChanged={onChanged} />}
        </div>
        <div className="docactions">
          <a className="btn ghost sm" href={`/api/hb/ib/documents/${doc.id}/file`} target="_blank" rel="noopener">
            Openen
          </a>
          <a className="btn link sm" href={`/api/hb/ib/documents/${doc.id}/file?download=1`}>
            Downloaden
          </a>
          {!editing && (
            <button className="btn link sm" type="button" onClick={() => setEditing(true)}>
              Bewerken
            </button>
          )}
          <button className="btn danger sm" type="button" onClick={remove} aria-label={`${doc.filename} verwijderen`}>
            Verwijderen
          </button>
        </div>
      </div>
      {editing && (
        <div className="stack" style={{ gap: 12, marginTop: 12 }}>
          <div className="grid2">
            <label className="field">
              <span className="flabel">Soort</span>
              <select className="ctl sm" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as DocumentKind })}>
                {meta.kinds.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="flabel">Afzender</span>
              <input className="ctl sm" value={draft.sender} maxLength={120} onChange={(e) => setDraft({ ...draft, sender: e.target.value })} />
            </label>
            <label className="field">
              <span className="flabel">Titel</span>
              <input className="ctl sm" value={draft.title} maxLength={200} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </label>
            <label className="field">
              <span className="flabel">Notitie</span>
              <input className="ctl sm" value={draft.note} maxLength={1000} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            </label>
          </div>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="flabel">Onderbouwt</legend>
            <div className="fieldchips">
              {meta.fields.map((f) => (
                <label key={f.field}>
                  <input
                    type="checkbox"
                    checked={draft.fields.includes(f.field)}
                    onChange={(e) => setDraft({ ...draft, fields: e.target.checked ? [...draft.fields, f.field] : draft.fields.filter((x) => x !== f.field) })}
                  />
                  {f.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button className="btn sm" type="button" disabled={busy || !draft.sender.trim()} onClick={save}>
              {busy ? 'Opslaan…' : 'Opslaan'}
            </button>
            <button
              className="btn ghost sm"
              type="button"
              onClick={() => {
                setEditing(false);
                setDraft({ kind: doc.kind, sender: doc.sender, title: doc.title ?? '', note: doc.note ?? '', fields: doc.fields });
              }}
            >
              Annuleren
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const READ: Record<ExtractSummary['status'], [string, string]> = {
  ok: ['ok', 'Uitgelezen'],
  'geen-tekst': ['warn', 'Scan: geen tekst'],
  fout: ['warn', 'Niet te lezen'],
  'niet-ondersteund': ['', 'Foto: niet uitgelezen'],
};
const TYPE_LABEL: Record<string, string> = { bank: 'jaaroverzicht bank', loon: 'jaaropgave loon', belegging: 'jaaroverzicht beleggingen', zorg: 'declaratieoverzicht', via: 'vooraf ingevulde gegevens', factuur: 'factuur', onbekend: 'alleen bedragen' };
const VALUE_LABEL: Record<string, string> = {
  saldoBegin: 'Saldo 1 januari', saldoEind: 'Saldo 31 december', rente: 'Rente', loon: 'Fiscaal loon', loonheffing: 'Loonheffing', loonZvw: 'Loon Zvw', bijdrageZvw: 'Bijdrage Zvw',
  arbeidskorting: 'Arbeidskorting', waardeBegin: 'Waarde 1 januari', waardeEind: 'Waarde 31 december', dividend: 'Dividend', dividendbelasting: 'Dividendbelasting', bronbelasting: 'Bronbelasting',
  totaal: 'Totaal factuur', eigenRisicoTotaal: 'Eigen risico totaal',
};

type F = { cents: number; page: number; text: string } | null;

/** What the app read from the document (locally), with "Opnieuw uitlezen". */
function ReadStatus({ doc, extract, onChanged }: { doc: TaxDocument; extract: ExtractSummary | null; onChanged: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const detail = useQuery({ queryKey: ['ib-extract', doc.id, extract?.status], queryFn: () => get<{ extract: DocumentExtract | null }>(`/api/hb/ib/documents/${doc.id}/extract`), enabled: open });
  const again = async () => {
    setBusy(true);
    try {
      await post(`/api/hb/ib/documents/${doc.id}/extract`, {});
      await Promise.all([onChanged(), detail.refetch()]);
    } finally {
      setBusy(false);
    }
  };
  const [cls, text] = extract ? READ[extract.status] : ['', 'Nog niet uitgelezen'];
  const r = detail.data?.extract?.result;
  const values = (obj: Record<string, unknown>) =>
    Object.entries(obj).filter(([k, v]) => VALUE_LABEL[k] && v && typeof v === 'object' && 'cents' in (v as object)) as [string, NonNullable<F>][];
  return (
    <div className="stack" style={{ gap: 6, marginTop: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className={`pill ${cls}`}>{text}</span>
        {extract?.type && extract.status === 'ok' && <span className="label">als {TYPE_LABEL[extract.type] ?? extract.type}</span>}
        {extract && (extract.error || extract.warnings.length > 0) && <span className="label">{extract.error ?? extract.warnings.join(' ')}</span>}
        <button className="btn link sm" type="button" onClick={() => setOpen(!open)}>
          {open ? 'Verbergen' : 'Wat de app las'}
        </button>
        <button className="btn link sm" type="button" disabled={busy} onClick={again}>
          {busy ? 'Uitlezen…' : 'Opnieuw uitlezen'}
        </button>
      </div>
      {open && r && (
        <div className="stack" style={{ gap: 4 }}>
          {r.recognized.type === 'bank' && (r.recognized.accounts as unknown[]).length === 0 && <div className="label">Geen rekening of saldo herkend.</div>}
          {r.recognized.type === 'bank' &&
            (r.recognized.accounts as Record<string, unknown>[]).map((a, i) => (
              <div key={i} className="label">
                <b>{(a.iban as string) ?? 'Rekening'}</b>: {values(a).map(([k, v]) => `${VALUE_LABEL[k]} ${formatCents(v.cents)} (p. ${v.page})`).join(' · ') || 'geen saldo herkend'}
              </div>
            ))}
          {['loon', 'belegging', 'factuur'].includes(r.recognized.type) && (
            <div className="label">
              {r.recognized.type === 'loon' && r.recognized.werkgever ? <b>{String(r.recognized.werkgever)}: </b> : null}
              {values(r.recognized).map(([k, v]) => `${VALUE_LABEL[k]} ${formatCents(v.cents)} (p. ${v.page})`).join(' · ') || 'niets herkend'}
            </div>
          )}
          {r.recognized.type === 'zorg' && <div className="label">{(r.recognized.regels as unknown[]).length} declaratieregels{r.recognized.kolommen ? '' : ' (zonder kolomkoppen: eerste bedrag = gedeclareerd, tweede = vergoed)'}. Zie Voorinvullen → Zorgkosten.</div>}
          {r.recognized.type === 'via' && <div className="label">{(r.recognized.posten as unknown[]).length} posten; de checklist vergelijkt ze met de app.</div>}
          {r.pairs.length > 0 && (
            <details>
              <summary className="label">Alle gevonden bedragen ({r.pairs.length})</summary>
              <ul className="plain">
                {r.pairs.map((x, i) => (
                  <li key={i} className="label">
                    p. {x.page}: {x.label} — {formatCents(x.cents)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {open && detail.data && !r && <span className="label">{detail.data.extract?.error ?? 'Nog niet uitgelezen.'}</span>}
    </div>
  );
}

function sizeText(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} kB`;
  return `${(b / 1024 / 1024).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} MB`;
}

function uploadedText(sqlite: string): string {
  const dt = new Date(sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`);
  return dt.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
}
