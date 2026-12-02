import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { EuroInput } from '../../components/EuroInput';
import { Notice } from '../../components/Shell';
import { errorText, get, post, put } from '../../lib/api';
import { formatDiff, formatEuro } from '../../lib/money';
import type { ComparisonLine, IbReport, InputsResponse, Vergelijking, VergelijkingKey } from '../../lib/types';
import { AangifteHead, DIFF_HINT, SOURCE_ANCHOR, useYear, useYears } from './common';

export function Rapport() {
  const year = useYear();
  return <RapportYear key={year} year={year} />;
}

function RapportYear({ year }: { year: number }) {
  const qc = useQueryClient();
  const years = useYears();
  const inputsQ = useQuery({ queryKey: ['ib-inputs', year], queryFn: () => get<InputsResponse>(`/api/hb/ib/${year}/inputs`) });
  const reportQ = useQuery({ queryKey: ['ib-report', year], queryFn: () => post<IbReport>(`/api/hb/ib/${year}/calculate`), staleTime: 0 });

  // The filed figures are edited here and stored in the year's input (vergelijking).
  const [filed, setFiled] = useState<Vergelijking | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'dif'>('all');
  const [made, setMade] = useState<{ id: number; kenmerk: string } | null>(null);
  const [making, setMaking] = useState(false);

  useEffect(() => {
    if (inputsQ.data && !dirty) setFiled(inputsQ.data.inputs.vergelijking);
  }, [inputsQ.data, dirty]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const r = reportQ.data;
  const confirmLeave = () => !dirty || window.confirm('De ingevulde bedragen van de aangifte zijn nog niet opgeslagen. Toch weggaan?');

  if (reportQ.isError || inputsQ.isError) {
    return (
      <>
        <AangifteHead year={year} tab="rapport" />
        <Notice kind="bad">{errorText(reportQ.error ?? inputsQ.error)}</Notice>
      </>
    );
  }
  if (!r || !filed || !inputsQ.data) {
    return (
      <>
        <AangifteHead year={year} tab="rapport" />
        <div className="spinner">Berekenen…</div>
      </>
    );
  }

  // Recompute the comparison on screen with the (possibly unsaved) filed figures.
  const lines: ComparisonLine[] = r.proef.map((l) => {
    const ing = filed[l.key];
    const verschil = ing === undefined || l.berekendEuro === null ? null : Math.round((l.berekendEuro - ing) * 100) / 100;
    return { ...l, ingediendEuro: ing ?? null, verschilEuro: verschil, ok: ing === undefined ? null : verschil !== null && Math.abs(verschil) <= 1 };
  });
  const compared = lines.filter((l) => l.ok !== null);
  const same = compared.filter((l) => l.ok).length;
  const diffs = compared.filter((l) => !l.ok);
  const shown = filter === 'dif' ? lines.filter((l) => l.ok === false) : lines;
  const groups = [...new Set(shown.map((l) => l.groep))];
  const status = inputsQ.data.status;
  const openChecks = r.checklist.filter((c) => c.status !== 'ok').length;
  const lastReportId = years.data?.years.find((y) => y.year === year)?.last_report_id ?? null;
  const reportId = made?.id ?? lastReportId;

  const setFiledValue = (key: VergelijkingKey, v: number | null) => {
    setFiled((f) => {
      const next = { ...f };
      if (v === null) delete next[key];
      else next[key] = v;
      return next;
    });
    setDirty(true);
  };

  const saveFiled = async () => {
    setSaving(true);
    setError(null);
    try {
      // Merge into the latest stored input, so nothing from the input page is overwritten.
      const fresh = await get<InputsResponse>(`/api/hb/ib/${year}/inputs`);
      await put(`/api/hb/ib/${year}/inputs`, { ...fresh.inputs, vergelijking: filed });
      await Promise.all([qc.invalidateQueries({ queryKey: ['ib-inputs', year] }), qc.invalidateQueries({ queryKey: ['ib-report', year] })]);
      setDirty(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const makeReport = async () => {
    if (dirty) await saveFiled();
    setMaking(true);
    setError(null);
    try {
      const res = await post<{ id: number; kenmerk: string }>(`/api/hb/ib/${year}/reports`);
      setMade(res);
      await qc.invalidateQueries({ queryKey: ['ib-years'] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setMaking(false);
    }
  };

  const setYearStatus = async (s: 'open' | 'ingediend') => {
    try {
      await put(`/api/hb/ib/${year}/status`, { status: s });
      await Promise.all([qc.invalidateQueries({ queryKey: ['ib-inputs', year] }), qc.invalidateQueries({ queryKey: ['ib-years'] })]);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <AangifteHead year={year} tab="rapport" confirmLeave={confirmLeave} />

      <section className="row">
        <div className="card dark" style={{ flex: '2 1 420px', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 28 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>{compared.length ? 'Proef' : 'Berekening'} aangifte {year}</span>
            {compared.length ? (
              <>
                <span className="num" style={{ fontSize: 48, fontWeight: 700, lineHeight: 1 }}>
                  {same} van {compared.length}
                </span>
                <span style={{ fontSize: 14, color: 'rgba(255,255,255,.85)' }}>posten gelijk aan de ingediende aangifte</span>
              </>
            ) : (
              <>
                <span className="num" style={{ fontSize: 36, fontWeight: 700, lineHeight: 1.1 }}>
                  {lines.filter((l) => l.berekendEuro !== null).length} van {lines.length} posten berekend
                </span>
                <span style={{ fontSize: 14, color: 'rgba(255,255,255,.85)', maxWidth: 440 }}>
                  {openChecks ? `${openChecks} ${openChecks === 1 ? 'punt' : 'punten'} op de checklist nog na te lopen. ` : 'De checklist is rond. '}
                  Neem de berekende bedragen over in het aangifteprogramma; na het indienen vul je hieronder de ingediende bedragen in als proef.
                </span>
              </>
            )}
          </div>
          {compared.length > 0 && (
            <div style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="bar" role="img" aria-label={`${same} van ${compared.length} gelijk`}>
                <i style={{ width: `${Math.round((same / compared.length) * 100)}%` }} />
              </div>
              <span style={{ fontSize: 14, color: 'rgba(255,255,255,.85)' }}>
                {diffs.length ? `${diffs.length} ${diffs.length === 1 ? 'afwijking' : 'afwijkingen'} oplossen voordat de rest van fase 3 begint.` : 'Alle ingevulde posten kloppen (± € 1).'}
              </span>
            </div>
          )}
        </div>
        <div className="card" style={{ flex: '1 1 260px', gap: 10 }}>
          <span className="label">Exporteren in MLC-stijl</span>
          <span style={{ fontWeight: 700, color: 'var(--nacht)' }}>{made ? made.kenmerk : `IB_Lonsain_${year}`}</span>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" type="button" onClick={makeReport} disabled={making || saving}>
              {making ? 'Maken…' : 'Rapport maken'}
            </button>
            {reportId && (
              <>
                <a className="btn ghost" href={`/api/hb/ib/reports/${reportId}/xlsx`}>
                  Excel
                </a>
                <a className="btn ghost" href={`/api/hb/ib/reports/${reportId}/docx`}>
                  Word
                </a>
              </>
            )}
          </div>
          <span className="label">{reportId ? (made ? 'Net gemaakt met de opgeslagen invoer.' : `Laatste rapport (nr. ${reportId}). Maak een nieuw na wijzigingen.`) : 'Nog geen rapport gemaakt.'}</span>
        </div>
      </section>

      {error && <Notice kind="bad">{error}</Notice>}

      <section className="card" style={{ padding: 0, gap: 0 }}>
        <div className="card-head" style={{ padding: '18px 20px', alignItems: 'center' }}>
          <h2>Berekend versus ingediend</h2>
          <div className="seg" role="group" aria-label="Filter">
            <button type="button" className={filter === 'all' ? 'on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              Alle posten
            </button>
            <button type="button" className={filter === 'dif' ? 'on' : ''} aria-pressed={filter === 'dif'} onClick={() => setFilter('dif')}>
              Alleen afwijkingen
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Post</th>
                <th scope="col" className="r">
                  Berekend
                </th>
                <th scope="col" className="r">
                  Ingediende aangifte
                </th>
                <th scope="col" className="r">
                  Verschil
                </th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty">
                    Geen afwijkingen.
                  </td>
                </tr>
              )}
              {groups.map((g) => (
                <GroupRows key={g} title={g} lines={shown.filter((l) => l.groep === g)} onFiled={setFiledValue} />
              ))}
            </tbody>
          </table>
        </div>
        <div className="savebar" style={{ position: 'static', boxShadow: 'none', borderTop: '1px solid var(--parel)', borderRadius: '0 0 8px 8px' }}>
          <button className="btn" type="button" onClick={saveFiled} disabled={!dirty || saving}>
            {saving ? 'Opslaan…' : 'Bedragen aangifte opslaan'}
          </button>
          <span className="label">Hele euro's zoals op de aangifte. Aftrekposten positief, het saldo eigen woning negatief bij aftrek. Verschil tot € 1 telt als gelijk.</span>
        </div>
      </section>

      <section className="row">
        <div className="card" style={{ flex: '3 1 420px' }}>
          <h2>Afwijkingen</h2>
          {diffs.length === 0 ? (
            <p className="empty">{compared.length ? 'Geen afwijkingen.' : 'Nog niets om te vergelijken.'}</p>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              {diffs.map((l) => (
                <div key={l.key} style={{ display: 'flex', gap: 14, padding: '14px 16px', borderRadius: 8, background: 'var(--warn-bg)' }}>
                  <b className="num warn" style={{ whiteSpace: 'nowrap' }}>
                    {l.verschilEuro === null ? '?' : formatDiff(-l.verschilEuro)}
                  </b>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <b style={{ color: 'var(--nacht)' }}>{l.post}</b>
                    <span style={{ fontSize: 14 }}>
                      Berekend {l.berekendEuro === null ? 'onbekend' : formatEuro(l.berekendEuro)}, de aangifte {formatEuro(l.ingediendEuro ?? 0)}. {DIFF_HINT[l.key]}
                    </span>
                    <Link to={`/aangifte/${year}/invoer#${SOURCE_ANCHOR[l.key]}`} style={{ fontSize: 14, fontWeight: 700 }} onClick={(e) => !confirmLeave() && e.preventDefault()}>
                      Invoer aanpassen
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
          <span className="label">Verschil = aangifte min berekend. Is de aangifte juist en de berekening niet, dan zit de fout in de rekenregels of de parameters ({year}).</span>
        </div>
        <div className="card" style={{ flex: '2 1 300px', gap: 6 }}>
          <h2 style={{ marginBottom: 8 }}>Checklist</h2>
          {r.checklist.map((c, i) => (
            <div className="chk" key={i}>
              <span className={`box ${c.status}`} aria-hidden="true">
                {c.status === 'ok' ? '✓' : c.status === 'let-op' ? '!' : ''}
              </span>
              <span>
                <span className="sr-only">{c.status === 'ok' ? 'In orde: ' : c.status === 'todo' ? 'Te doen: ' : 'Let op: '}</span>
                {c.tekst}
              </span>
            </div>
          ))}
        </div>
      </section>

      <details className="card">
        <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--nacht)', fontSize: 18 }}>Volledige berekening (zoals in de export)</summary>
        <div className="stack" style={{ marginTop: 16 }}>
          {r.sections.map((s) => (
            <div className="table-wrap" key={s.title}>
              <table className="data" style={{ minWidth: 520 }}>
                <thead>
                  <tr>
                    <th scope="col">{s.title}</th>
                    <th scope="col" className="r">
                      Bedrag
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((row, i) => (
                    <tr key={i} className={row.emphasis === 'total' ? 'tot' : row.emphasis === 'subtotal' ? 'sub' : ''}>
                      <td>
                        {row.label}
                        {row.note && <span className="label"> · {row.note}</span>}
                      </td>
                      <td className={`r num ${row.open ? 'warn' : ''}`}>{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </details>

      <section className="card" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2>Status {year}</h2>
          <span className="label">
            {status === 'ingediend' ? 'Gemarkeerd als ingediend. De invoer blijft te wijzigen.' : 'Nog open. Markeer het jaar als ingediend zodra de aangifte de deur uit is.'}
          </span>
        </div>
        <button className="btn ghost" type="button" onClick={() => setYearStatus(status === 'ingediend' ? 'open' : 'ingediend')}>
          {status === 'ingediend' ? 'Weer op open zetten' : 'Markeren als ingediend'}
        </button>
      </section>
    </>
  );
}

function GroupRows({ title, lines, onFiled }: { title: string; lines: ComparisonLine[]; onFiled: (k: VergelijkingKey, v: number | null) => void }) {
  return (
    <>
      <tr className="sec">
        <td colSpan={5}>{title}</td>
      </tr>
      {lines.map((l) => (
        <tr key={l.key}>
          <td>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <b style={{ color: 'var(--nacht)' }}>{l.post}</b>
              <span className="label">{l.toelichting}</span>
            </div>
          </td>
          <td className="r num">{l.berekendEuro === null ? <span className="label">onbekend</span> : formatEuro(l.berekendEuro)}</td>
          <td className="r" style={{ width: 170 }}>
            <EuroInput className="sm" nullable allowNegative value={l.ingediendEuro} aria-label={`${l.post}, ingediende aangifte`} placeholder="—" onChange={(v) => onFiled(l.key, v)} />
          </td>
          <td className={`r num ${l.ok === false ? 'warn' : ''}`} style={{ fontWeight: l.ok === false ? 700 : 400 }}>
            {l.verschilEuro === null ? '—' : formatDiff(-l.verschilEuro)}
          </td>
          <td>
            <span className={`pill ${l.ok === null ? 'open' : l.ok ? 'ok' : 'dif'}`}>{l.ok === null ? 'Niet ingevuld' : l.ok ? 'Gelijk' : 'Afwijking'}</span>
          </td>
        </tr>
      ))}
    </>
  );
}
