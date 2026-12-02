import { useState } from 'react';
import { errorText, post, put, uploadFile } from '../../lib/api';
import type { DocumentKind, RequiredSlot } from '../../lib/types';

/** Sender to store when a slot has none of its own (editable afterwards on Documenten). */
export const DEFAULT_SENDER: Partial<Record<DocumentKind, string>> = {
  loon: 'Werkgever',
  onderneming: 'Eigen onderneming',
  zorg: 'Zorgverzekeraar',
  woz: 'Gemeente',
  hypotheek: 'Geldverstrekker',
  lijfrente: 'Lijfrente',
  pensioen: 'Pensioenfonds',
  gift: 'Goede doelen',
  belegging: 'Broker',
  schuld: 'Schuld',
  belastingdienst: 'Belastingdienst',
};
const STATUS = { aanwezig: ['ok', 'Aanwezig'], ontbreekt: ['warn', 'Ontbreekt'], nvt: ['', 'N.v.t.'] } as const;

/** One required document: status, why and where, the files, and Uploaden / N.v.t. (and Moneybird for the business). */
export function SlotRow({ year, slot: s, moneybird = false, onChanged }: { year: number; slot: RequiredSlot; moneybird?: boolean; onChanged: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<'upload' | 'moneybird' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = async (files: File[]) => {
    setBusy('upload');
    setError(null);
    const bad: string[] = [];
    for (const f of files) {
      try {
        await uploadFile(`/api/hb/ib/${year}/documents`, f, { filename: f.name, kind: s.kind, sender: s.sender || DEFAULT_SENDER[s.kind] || 'Onbekend', slot: s.key, fields: s.fields.join(',') });
      } catch (err) {
        bad.push(`${f.name}: ${errorText(err)}`);
      }
    }
    setBusy(null);
    if (bad.length) setError(bad.join(' · '));
    await onChanged();
  };
  const skip = async (value: boolean) => {
    setError(null);
    try {
      await put(`/api/hb/ib/${year}/required/skip`, { slot: s.key, skip: value, note: null });
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const fromMoneybird = async () => {
    setBusy('moneybird');
    setError(null);
    try {
      await post(`/api/hb/ib/${year}/moneybird/import`, {});
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="docrow">
      <div className="docmain">
        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={`pill ${STATUS[s.status][0]}`}>{STATUS[s.status][1]}</span>
            <b style={{ color: 'var(--nacht)' }}>{s.title}</b>
            {s.need === 'aanbevolen' && s.status === 'ontbreekt' && <span className="label">aanbevolen</span>}
          </div>
          <div className="label">{s.why}</div>
          {s.status === 'ontbreekt' && <div className="label">Waar: {s.where}</div>}
          {s.documents.length > 0 && (
            <div className="label">
              {s.documents.map((d, i) => (
                <span key={d.id}>
                  {i > 0 && ', '}
                  <a href={`/api/hb/ib/documents/${d.id}/file`} target="_blank" rel="noopener">
                    {d.filename}
                  </a>
                </span>
              ))}
            </div>
          )}
          {s.status === 'nvt' && s.skipNote && <div className="label">{s.skipNote}</div>}
          {error && (
            <div className="bad" role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="docactions">
          {moneybird && s.key.startsWith('onderneming:') && s.status !== 'nvt' && (
            <button className="btn sm" type="button" disabled={busy !== null} onClick={fromMoneybird}>
              {busy === 'moneybird' ? 'Ophalen…' : 'Uit Moneybird'}
            </button>
          )}
          {s.status !== 'nvt' && (
            <label className={`btn sm${s.status === 'aanwezig' || (moneybird && s.key.startsWith('onderneming:')) ? ' ghost' : ''}`} style={{ cursor: 'pointer' }}>
              {busy === 'upload' ? 'Uploaden…' : s.status === 'aanwezig' ? 'Nog een' : 'Uploaden'}
              <input
                type="file"
                multiple
                className="sr-only"
                accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.csv,.txt,application/pdf,image/*"
                disabled={busy !== null}
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = '';
                  if (files.length) void upload(files);
                }}
              />
            </label>
          )}
          {s.status === 'ontbreekt' && (
            <button className="btn link sm" type="button" onClick={() => skip(true)}>
              N.v.t.
            </button>
          )}
          {s.status === 'nvt' && (
            <button className="btn link sm" type="button" onClick={() => skip(false)}>
              Toch nodig
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
