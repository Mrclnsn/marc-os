import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorText, post, uploadFile } from '../lib/api';
import { formatCents } from '../lib/money';
import { Notice } from './Shell';

interface PreviewAccount {
  key: number;
  iban: string | null;
  rekeningnummer: string | null;
  accountId: string | null;
  accountName: string | null;
  from: string | null;
  to: string | null;
  count: number;
  newDates: string[];
  opening: { date: string; cents: number } | null;
  closing: { date: string; cents: number } | null;
  gaps: { from: string; to: string }[];
}

interface Preview {
  id: string;
  filename: string;
  format: string;
  warnings: string[];
  accounts: PreviewAccount[];
  ownAccounts: { id: string; name: string; iban: string | null }[];
}

interface CommitResult {
  key: number;
  accountName: string | null;
  added: number;
  skippedExisting: number;
  skippedBefore: number;
  created: boolean;
  opening: { from: string | null; to: string; oldCents: number; newCents: number } | null;
  balanceWarning: string | null;
  failed: number;
}

const nl = (iso: string) => iso.split('-').reverse().map(Number).join('-');

/**
 * Transacties uploaden: a bank file (CAMT.053 or the bank's CSV) for an account without an automatic
 * link, or for a period before it. Step 1 shows per account what is new; step 2 adds only those, from
 * the chosen date on.
 */
export function TransactionUpload({ presetAccount, presetFrom }: { presetAccount?: string | null; presetFrom?: string | null }) {
  const qc = useQueryClient();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [vanaf, setVanaf] = useState(presetFrom ?? '');
  const [choice, setChoice] = useState<Record<number, string>>({});
  const [names, setNames] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<'lezen' | 'importeren' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ message: string; results: CommitResult[] } | null>(null);
  useEffect(() => {
    if (window.location.hash === '#upload') document.getElementById('upload')?.scrollIntoView({ block: 'start' });
  }, []);

  const read = async (f: File) => {
    setBusy('lezen');
    setError(null);
    setDone(null);
    try {
      const p = await uploadFile<Preview>('/api/hb/import/preview', f, { filename: f.name });
      setPreview(p);
      const first = p.accounts.map((a) => a.from).filter((x): x is string => Boolean(x)).sort()[0] ?? '';
      if (!presetFrom) setVanaf(first);
      setChoice(Object.fromEntries(p.accounts.map((a) => [a.key, a.accountId ?? (presetAccount && p.accounts.length === 1 ? presetAccount : 'nieuw')])));
      setNames(Object.fromEntries(p.accounts.map((a) => [a.key, a.iban ? `Rekening ${a.iban}` : `Rekening ${a.rekeningnummer ?? ''}`.trim()])));
    } catch (err) {
      setError(errorText(err));
      setPreview(null);
    } finally {
      setBusy(null);
    }
  };

  const commit = async () => {
    if (!preview || !vanaf) return;
    setBusy('importeren');
    setError(null);
    try {
      const r = await post<{ message: string; results: CommitResult[] }>(`/api/hb/import/${preview.id}/commit`, {
        vanaf,
        accounts: preview.accounts.map((a) => ({ key: a.key, accountId: choice[a.key] === 'overslaan' ? null : choice[a.key], name: names[a.key] ?? null })),
      });
      setDone(r);
      setPreview(null);
      await qc.invalidateQueries();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const newFrom = (a: PreviewAccount) => (vanaf ? a.newDates.filter((d) => d >= vanaf).length : a.newDates.length);
  const total = preview ? preview.accounts.filter((a) => choice[a.key] !== 'overslaan').reduce((t, a) => t + newFrom(a), 0) : 0;

  return (
    <section className="card" id="upload">
      <div className="card-head">
        <h2>Transacties uploaden</h2>
        <span className="src calc">CAMT.053 of CSV van je bank</span>
      </div>
      <span className="label">
        Voor een rekening zonder koppeling, of voor de periode vóór de koppeling (bijvoorbeeld een heel jaar voor de aangifte). Download bij je bank de transacties als CAMT.053 (heeft ook de
        saldi) of CSV. De app voegt alleen transacties toe die nog niet in het huishoudboekje staan, vanaf de datum die je kiest. Het beginsaldo schuift mee, zodat het saldo van vandaag
        hetzelfde blijft.
      </span>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="btn sm" style={{ cursor: 'pointer' }}>
          {busy === 'lezen' ? 'Lezen…' : preview ? 'Ander bestand' : 'Bestand kiezen'}
          <input
            type="file"
            className="sr-only"
            accept=".xml,.csv,.txt,.tab,text/csv,text/xml,application/xml"
            disabled={busy !== null}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void read(f);
            }}
          />
        </label>
        {presetFrom && !preview && <span className="label">Vanaf {nl(presetFrom)}</span>}
      </div>
      {error && <Notice kind="bad">{error}</Notice>}

      {preview && (
        <div className="stack" style={{ gap: 10 }}>
          <span className="label">
            {preview.filename} · {preview.format}
            {preview.warnings.length ? ` · ${preview.warnings.join(' ')}` : ''}
          </span>
          <label className="field" style={{ maxWidth: 260 }}>
            <span className="flabel">Inladen vanaf</span>
            <input className="ctl" type="date" value={vanaf} onChange={(e) => setVanaf(e.target.value)} />
            <span className="label">Hoe ver terug. Transacties van vóór deze datum slaat de app over.</span>
          </label>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Rekening in het bestand</th>
                  <th scope="col">Periode</th>
                  <th scope="col" className="r">
                    Nieuw
                  </th>
                  <th scope="col">In het huishoudboekje</th>
                </tr>
              </thead>
              <tbody>
                {preview.accounts.map((a) => (
                  <tr key={a.key}>
                    <td>
                      <b style={{ color: 'var(--nacht)' }}>{a.iban ?? a.rekeningnummer ?? 'Onbekende rekening'}</b>
                      {a.opening && <div className="label">Saldo begin {formatCents(a.opening.cents)}</div>}
                    </td>
                    <td className="num">
                      {a.from && a.to ? `${nl(a.from)} t/m ${nl(a.to)}` : '—'}
                      <div className="label">{a.count} transacties</div>
                    </td>
                    <td className="r num">
                      <b>{newFrom(a)}</b>
                      <div className="label">{a.count - a.newDates.length} al aanwezig</div>
                    </td>
                    <td style={{ minWidth: 220 }}>
                      <select className="ctl sm" aria-label={`Rekening voor ${a.iban ?? a.rekeningnummer ?? 'bestand'}`} value={choice[a.key] ?? ''} onChange={(e) => setChoice({ ...choice, [a.key]: e.target.value })}>
                        {preview.ownAccounts.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                        <option value="nieuw">Nieuwe rekening aanmaken</option>
                        <option value="overslaan">Overslaan</option>
                      </select>
                      {choice[a.key] === 'nieuw' && (
                        <input className="ctl sm" style={{ marginTop: 6 }} aria-label="Naam nieuwe rekening" maxLength={120} value={names[a.key] ?? ''} onChange={(e) => setNames({ ...names, [a.key]: e.target.value })} />
                      )}
                      {a.accountId && choice[a.key] !== a.accountId && choice[a.key] !== 'overslaan' && <div className="warn label">Het bestand hoort bij {a.accountName}.</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn" type="button" disabled={busy !== null || !vanaf || total === 0} onClick={commit}>
              {busy === 'importeren' ? 'Bezig…' : total === 1 ? '1 transactie toevoegen' : `${total} transacties toevoegen`}
            </button>
            <button className="btn link sm" type="button" onClick={() => setPreview(null)}>
              Annuleren
            </button>
            {total === 0 && <span className="label">Niets nieuws vanaf deze datum.</span>}
          </div>
        </div>
      )}

      {done && (
        <div className="stack" style={{ gap: 6 }} role="status">
          <Notice>{done.message} Nieuwe transacties komen in Beoordelen; de regels zijn erop toegepast.</Notice>
          {done.results.map((r) => (
            <div key={r.key} className="label">
              <b>{r.accountName}</b>
              {r.created ? ' (nieuw)' : ''}: {r.added} toegevoegd, {r.skippedExisting} stonden er al
              {r.skippedBefore ? `, ${r.skippedBefore} van vóór de gekozen datum overgeslagen` : ''}
              {r.failed ? `, ${r.failed} mislukt` : ''}.
              {r.opening && ` Beginsaldo nu ${formatCents(r.opening.newCents)} op ${nl(r.opening.to)} (was ${formatCents(r.opening.oldCents)}${r.opening.from ? ` op ${nl(r.opening.from)}` : ''}).`}
              {r.balanceWarning && <div className="warn">{r.balanceWarning}</div>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
