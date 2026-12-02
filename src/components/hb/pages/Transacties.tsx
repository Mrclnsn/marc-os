import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Notice, PageHead } from '../components/Shell';
import { api, errorText, get, post } from '../lib/api';
import { EuroField } from '../components/EuroInput';
import { capitalize, monthName, shortDate, useMeta } from '../lib/hooks';
import { formatCents, formatSigned } from '../lib/money';
import type { FlatTx, Meta, TransactionsResponse } from '../lib/types';
import { ibLabel } from '../lib/ib';

/** Period options: each month since the ledger start, plus a few ranges. Value = "start|end". */
export function periods(meta: Meta | undefined): { value: string; label: string }[] {
  if (!meta) return [];
  const out: { value: string; label: string }[] = [];
  const today = meta.today;
  let ym = today.slice(0, 7);
  const first = meta.ledgerStart.slice(0, 7);
  while (ym >= first) {
    const [y, m] = ym.split('-').map(Number) as [number, number];
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    out.push({ value: `${ym}-01|${ym}-${String(last).padStart(2, '0')}`, label: capitalize(monthName(ym)) });
    const prev = new Date(Date.UTC(y, m - 2, 1));
    ym = prev.toISOString().slice(0, 7);
  }
  const d30 = new Date(`${today}T12:00:00Z`);
  d30.setUTCDate(d30.getUTCDate() - 30);
  out.push({ value: `${d30.toISOString().slice(0, 10)}|${today}`, label: 'Laatste 30 dagen' });
  out.push({ value: `${today.slice(0, 4)}-01-01|${today}`, label: 'Dit jaar' });
  return out;
}

const PAGE = 60;

export function Transacties() {
  const meta = useMeta();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const opts = periods(meta.data);
  const period = params.get('periode') ?? opts[0]?.value ?? '';
  const [start, end] = period.split('|');
  const account = params.get('rekening') ?? '';
  const category = params.get('categorie') ?? '';
  const view = (params.get('weergave') ?? 'all') as 'all' | 'none' | 'ib';
  const [q, setQ] = useState(params.get('q') ?? '');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setShown(PAGE);
  };

  const query = new URLSearchParams({ ...(start ? { start } : {}), ...(end ? { end } : {}), view, ...(account ? { account } : {}), ...(category ? { category } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
  const txq = useQuery({
    queryKey: ['transactions', query.toString()],
    queryFn: () => get<TransactionsResponse>(`/api/hb/transactions?${query}`),
    enabled: Boolean(start),
    placeholderData: keepPreviousData,
  });
  const data = txq.data;
  const periodLabel = opts.find((o) => o.value === period)?.label ?? '';

  const patch = async (t: FlatTx, body: { category?: string | null; ibTag?: string | null; notes?: string | null }) => {
    setError(null);
    try {
      await api(`/api/hb/transactions/${t.groupId}/${t.journalId}`, { method: 'PATCH', body });
      await Promise.all([qc.invalidateQueries({ queryKey: ['transactions'] }), qc.invalidateQueries({ queryKey: ['review-count'] })]);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const exportCsv = () => {
    if (!data) return;
    const esc = (s: string | null) => `"${(s ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Datum', 'Tegenpartij', 'Omschrijving', 'Rekening', 'Categorie', 'Tags', 'Bedrag'].join(';'),
      ...data.items.map((t) =>
        [t.date, esc(t.counterparty), esc(t.description), esc(t.account), esc(t.category), esc(t.tags.join(' ')), (t.cents / 100).toFixed(2).replace('.', ',')].join(';'),
      ),
    ];
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `transacties_${start}_${end}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const items = data?.items ?? [];

  return (
    <>
      <PageHead kicker={data ? `${periodLabel} · ${data.counts.all} transacties` : periodLabel} title="Transacties">
        <button className="btn ghost" type="button" onClick={exportCsv} disabled={!data?.items.length}>
          Exporteren (CSV)
        </button>
      </PageHead>

      {meta.data?.missingCategories.length ? (
        <Notice kind="warn">Deze categorieën ontbreken in Firefly: {meta.data.missingCategories.join(', ')}. Maak ze aan in Firefly om ze te kunnen kiezen.</Notice>
      ) : null}

      <section className="card filters" aria-label="Filters">
        <form
          className="field wide"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            set('q', q.trim());
          }}
        >
          <label htmlFor="q">Zoeken</label>
          <input id="q" className="ctl" type="search" placeholder="Tegenpartij, omschrijving of bedrag" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => set('q', q.trim())} />
        </form>
        <div className="field">
          <label htmlFor="per">Periode</label>
          <select id="per" className="ctl" value={period} onChange={(e) => set('periode', e.target.value)}>
            {opts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rek">Rekening</label>
          <select id="rek" className="ctl" value={account} onChange={(e) => set('rekening', e.target.value)}>
            <option value="">Alle rekeningen</option>
            {meta.data?.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cat">Categorie</label>
          <select id="cat" className="ctl" value={category} onChange={(e) => set('categorie', e.target.value)}>
            <option value="">Alle categorieën</option>
            {meta.data?.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="seg" role="group" aria-label="Weergave">
          <button type="button" className={view === 'all' ? 'on' : ''} aria-pressed={view === 'all'} onClick={() => set('weergave', '')}>
            Alles
          </button>
          <button type="button" className={view === 'none' ? 'on' : ''} aria-pressed={view === 'none'} onClick={() => set('weergave', 'none')}>
            Zonder categorie{data ? ` · ${data.counts.none}` : ''}
          </button>
          <button type="button" className={view === 'ib' ? 'on' : ''} aria-pressed={view === 'ib'} onClick={() => set('weergave', 'ib')}>
            Voor de aangifte
          </button>
        </div>
      </section>

      {(txq.isError || error) && <Notice kind="bad">{error ?? errorText(txq.error)}</Notice>}

      <section className="card" style={{ padding: 0, gap: 0 }}>
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 820 }}>
            <thead>
              <tr>
                <th scope="col">Datum</th>
                <th scope="col">Tegenpartij en omschrijving</th>
                <th scope="col">Rekening</th>
                <th scope="col">Categorie</th>
                <th scope="col">Tags</th>
                <th scope="col" className="r">
                  Bedrag
                </th>
              </tr>
            </thead>
            <tbody>
              {txq.isPending && (
                <tr>
                  <td colSpan={6} className="spinner">
                    Laden…
                  </td>
                </tr>
              )}
              {data && items.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty">
                    Geen transacties in deze selectie.
                  </td>
                </tr>
              )}
              {items.slice(0, shown).map((t) => (
                <Fragment key={t.journalId}>
                  <Row t={t} categories={meta.data?.categories ?? []} isOpen={open === t.journalId} onToggle={() => setOpen(open === t.journalId ? null : t.journalId)} onPatch={(b) => patch(t, b)} />
                  {open === t.journalId && <DetailRow t={t} ibTags={meta.data?.ibTags ?? []} categories={meta.data?.categories ?? []} groupCents={items.filter((x) => x.groupId === t.groupId).reduce((a, x) => a + Math.abs(x.cents), 0)} onPatch={(b) => patch(t, b)} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '16px 20px', borderTop: '1px solid var(--parel)' }}>
          <span className="label">
            {data ? `${Math.min(shown, items.length)} van ${items.length} getoond · in ${formatCents(data.totals.inCents)} · uit ${formatCents(-data.totals.outCents)}` : ''} · kies een categorie om om te boeken
          </span>
          {items.length > shown && (
            <button className="btn ghost" type="button" onClick={() => setShown((s) => s + PAGE)}>
              Meer laden
            </button>
          )}
        </div>
      </section>
    </>
  );
}

function Row({ t, categories, isOpen, onToggle, onPatch }: { t: FlatTx; categories: string[]; isOpen: boolean; onToggle: () => void; onPatch: (b: { category?: string | null }) => void }) {
  const ibTag = t.tags.find((x) => x.startsWith('ib-'));
  const isTransfer = t.type === 'transfer';
  const canCategorise = t.type === 'withdrawal' || t.type === 'deposit';
  return (
    <tr className="clickable">
      <td className="num label" style={{ whiteSpace: 'nowrap' }}>
        {shortDate(t.date)}
      </td>
      <td>
        <button type="button" className="linkish party" onClick={onToggle} aria-expanded={isOpen}>
          <b>{isTransfer ? `${t.account ?? ''} → ${t.toAccount ?? ''}` : t.counterparty ?? '—'}</b>
          <span className="label">{t.description}</span>
        </button>
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>{t.account}</td>
      <td>
        {canCategorise ? (
          <select
            className={`catsel ${t.category ? '' : 'none'}`}
            value={t.category ?? ''}
            aria-label={`Categorie ${t.counterparty ?? ''}`}
            onChange={(e) => onPatch({ category: e.target.value || null })}
          >
            {!t.category && <option value="">Kies categorie</option>}
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            {t.category && <option value="">— geen categorie —</option>}
          </select>
        ) : (
          <span className="label">{typeLabel(t.type)}</span>
        )}
      </td>
      <td>{ibTag && <span className="tag" title={ibTag}>{ibLabel(ibTag)}</span>}</td>
      <td className={`amt ${t.type === 'deposit' ? 'in' : isTransfer ? 'tr' : ''}`}>{formatSigned(t.cents, t.type)}</td>
    </tr>
  );
}

function DetailRow({ t, ibTags, categories, groupCents, onPatch }: { t: FlatTx; ibTags: string[]; categories: string[]; groupCents: number; onPatch: (b: { ibTag?: string | null; notes?: string | null }) => void }) {
  const [notes, setNotes] = useState(t.notes ?? '');
  const ibTag = t.tags.find((x) => x.startsWith('ib-')) ?? '';
  const others = useMemo(() => t.tags.filter((x) => !x.startsWith('ib-')), [t.tags]);
  return (
    <tr className="detail">
      <td />
      <td colSpan={5}>
        <div className="detail-grid">
          <div className="kv">
            <span>Tegenrekening</span>
            <span className="num">{t.counterpartyIban ?? '—'}</span>
          </div>
          <div className="kv">
            <span>Datum</span>
            <span>{shortDate(t.date, true)}</span>
          </div>
          {t.budget && (
            <div className="kv">
              <span>Budget</span>
              <span>{t.budget}</span>
            </div>
          )}
          {others.length > 0 && (
            <div className="kv">
              <span>Overige tags</span>
              <span>{others.join(', ')}</span>
            </div>
          )}
          <div className="field">
            <label htmlFor={`ib-${t.journalId}`} className="label">
              Voor de aangifte
            </label>
            <select id={`ib-${t.journalId}`} className="ctl sm" value={ibTag} onChange={(e) => onPatch({ ibTag: e.target.value || null })}>
              <option value="">Geen</option>
              {ibTags.map((x) => (
                <option key={x} value={x}>
                  {ibLabel(x)}
                </option>
              ))}
            </select>
          </div>
          <form
            className="field"
            style={{ gridColumn: 'span 2' }}
            onSubmit={(e) => {
              e.preventDefault();
              onPatch({ notes: notes.trim() || null });
            }}
          >
            <label htmlFor={`n-${t.journalId}`} className="label">
              Notitie
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input id={`n-${t.journalId}`} className="ctl sm" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
              <button className="btn ghost sm" type="submit" disabled={notes === (t.notes ?? '')}>
                Opslaan
              </button>
            </div>
          </form>
        </div>
        <TxActions t={t} categories={categories} groupCents={groupCents} />
      </td>
    </tr>
  );
}

/** Splitsen, terug te vragen en het wijzigingslog (bouwplan 5.1 en 5.3). */
function TxActions({ t, categories, groupCents }: { t: FlatTx; categories: string[]; groupCents: number }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'none' | 'split' | 'claim' | 'log'>('none');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [parts, setParts] = useState<{ amount: number | null; category: string; description: string }[]>([
    { amount: groupCents / 100, category: t.category ?? '', description: '' },
    { amount: null, category: '', description: '' },
  ]);
  const [party, setParty] = useState('');
  const [claimAmount, setClaimAmount] = useState<number | null>(Math.abs(t.cents) / 100);
  const log = useQuery({ queryKey: ['txlog', t.groupId], queryFn: () => get<{ log: { at: string; field: string; old: string | null; new: string | null; via: string }[] }>(`/api/hb/transactions/${t.groupId}/log`), enabled: mode === 'log' });
  const canSplit = t.type === 'withdrawal' || t.type === 'deposit';
  const sum = parts.reduce((a, p) => a + Math.round((p.amount ?? 0) * 100), 0);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setError(null);
    try {
      await fn();
      setOk(done);
      setMode('none');
      await qc.invalidateQueries({ queryKey: ['transactions'] });
      await qc.invalidateQueries({ queryKey: ['claims'] });
      await qc.invalidateQueries({ queryKey: ['txlog', t.groupId] });
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="stack" style={{ gap: 10, marginTop: 12 }}>
      <div className="row-actions">
        {canSplit && (
          <button className="btn ghost sm" type="button" aria-expanded={mode === 'split'} onClick={() => setMode(mode === 'split' ? 'none' : 'split')}>
            Splitsen
          </button>
        )}
        {t.type === 'withdrawal' && (
          <button className="btn ghost sm" type="button" aria-expanded={mode === 'claim'} onClick={() => setMode(mode === 'claim' ? 'none' : 'claim')}>
            Terug te vragen
          </button>
        )}
        <button className="btn link sm" type="button" aria-expanded={mode === 'log'} onClick={() => setMode(mode === 'log' ? 'none' : 'log')}>
          Wijzigingen
        </button>
        {ok && <span className="label">{ok}</span>}
      </div>
      {error && <p className="bad">{error}</p>}
      {mode === 'split' && (
        <form
          className="stack"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => post(`/api/hb/transactions/${t.groupId}/split`, { parts: parts.filter((p) => p.amount).map((p) => ({ amount: p.amount, category: p.category || null, description: p.description || undefined })) }), 'Gesplitst.');
          }}
        >
          {parts.map((p, i) => (
            <div className="split-row" key={i}>
              <EuroField label={`Deel ${i + 1}`} nullable value={p.amount} onChange={(v) => setParts((xs) => xs.map((x, j) => (j === i ? { ...x, amount: v } : x)))} />
              <div className="field">
                <label htmlFor={`sd-${t.journalId}-${i}`}>Omschrijving</label>
                <input id={`sd-${t.journalId}-${i}`} className="ctl sm" value={p.description} placeholder={t.description} onChange={(e) => setParts((xs) => xs.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              </div>
              <div className="field">
                <label htmlFor={`sc-${t.journalId}-${i}`}>Categorie</label>
                <select id={`sc-${t.journalId}-${i}`} className="ctl sm" value={p.category} onChange={(e) => setParts((xs) => xs.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))}>
                  <option value="">Geen</option>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <button className="btn link sm" type="button" disabled={parts.length <= 1} onClick={() => setParts((xs) => xs.filter((_, j) => j !== i))}>
                Weg
              </button>
            </div>
          ))}
          <div className="row-actions">
            <button className="btn link sm" type="button" onClick={() => setParts((xs) => [...xs, { amount: Math.max(0, groupCents - sum) / 100 || null, category: '', description: '' }])}>
              Deel toevoegen
            </button>
            <span className={`label ${sum !== groupCents ? 'warn-text' : ''}`}>
              Samen {formatCents(sum)} van {formatCents(groupCents)}
            </span>
            <button className="btn sm" type="submit" disabled={sum !== groupCents}>
              Opslaan
            </button>
          </div>
        </form>
      )}
      {mode === 'claim' && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => post('/api/hb/claims', { groupId: t.groupId, journalId: t.journalId, party, amount: claimAmount ?? undefined }), 'Staat bij Terug te vragen.');
          }}
        >
          <div className="field">
            <label htmlFor={`cp-${t.journalId}`}>Terugvragen bij</label>
            <input id={`cp-${t.journalId}`} className="ctl sm" value={party} onChange={(e) => setParty(e.target.value)} placeholder="Werkgever, verzekeraar, naam" required />
          </div>
          <EuroField label="Bedrag" nullable value={claimAmount} onChange={setClaimAmount} />
          <button className="btn sm" type="submit" disabled={!party || !claimAmount}>
            Opslaan
          </button>
        </form>
      )}
      {mode === 'log' && (
        <div>
          {log.isPending && <span className="spinner">Laden…</span>}
          {log.data && log.data.log.length === 0 && <span className="label">Nog niets gewijzigd via de app.</span>}
          {log.data && log.data.log.length > 0 && (
            <ul className="lines">
              {log.data.log.map((l, i) => (
                <li key={i}>
                  <span className="label num">{l.at.slice(0, 16).replace('T', ' ')}</span> · {l.field}: {l.old ?? '—'} → {l.new ?? '—'}
                  {l.via !== 'app' ? ` (${l.via})` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function typeLabel(type: string): string {
  return type === 'transfer' ? 'Overschrijving' : type === 'opening balance' ? 'Beginsaldo' : type === 'reconciliation' ? 'Correctie' : type === 'withdrawal' ? 'Uitgave' : type === 'deposit' ? 'Inkomst' : type;
}
