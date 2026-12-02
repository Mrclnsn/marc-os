import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { NavLink } from 'react-router';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, post } from '../lib/api';
import { shortDate, useIsPhone, useMeta } from '../lib/hooks';
import { formatEuro, formatSigned } from '../lib/money';
import type { QueueItem, QueueResponse, RulePreview, Suggestion } from '../lib/types';
import { PhoneBeoordelen } from './Telefoon';
import { ibLabel, ibMeaning } from '../lib/ib';

type Basis = 'naam' | 'iban' | 'omschrijving';

const SRC_SHORT: Record<Suggestion['source'], string> = { historie: 'Historie', startlijst: 'Startlijst', llm: 'Taalmodel', geen: 'Geen voorstel' };

export function BeoordelenTabs({ active, starterOpen }: { active: 'wachtrij' | 'startlijst'; starterOpen?: number }) {
  return (
    <nav className="tabs" aria-label="Beoordelen">
      <NavLink to="/beoordelen" end className={active === 'wachtrij' ? 'active' : ''}>
        Wachtrij
      </NavLink>
      <NavLink to="/beoordelen/startlijst" className={active === 'startlijst' ? 'active' : ''}>
        Startlijst{starterOpen ? ` · ${starterOpen}` : ''}
      </NavLink>
    </nav>
  );
}

export function Beoordelen() {
  return useIsPhone() ? <PhoneBeoordelen /> : <DesktopBeoordelen />;
}

function DesktopBeoordelen() {
  const qc = useQueryClient();
  const meta = useMeta();
  const [skipped, setSkipped] = useState<number[]>([]);
  const [selId, setSelId] = useState<number | null>(null);
  const queue = useQuery({
    queryKey: ['review-queue'],
    queryFn: () => get<QueueResponse>('/api/hb/review/queue'),
    // While the language model is answering, look again every few seconds.
    refetchInterval: (q) => (q.state.data?.items.some((i) => i.suggestion.pending || i.suggestion.ibPending) ? 3000 : false),
  });
  const items = queue.data?.items ?? [];
  // "Later" moves an item to the end of the list for this visit.
  const ordered = useMemo(() => [...items.filter((i) => !skipped.includes(i.id)), ...items.filter((i) => skipped.includes(i.id))], [items, skipped]);
  const sel = ordered.find((i) => i.id === selId) ?? ordered[0] ?? null;

  const done = async (next: QueueItem | null) => {
    setSelId(next?.id ?? null);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['review-queue'] }),
      qc.invalidateQueries({ queryKey: ['review-count'] }),
      qc.invalidateQueries({ queryKey: ['transactions'] }),
    ]);
  };
  const nextAfter = (it: QueueItem) => {
    const i = ordered.findIndex((x) => x.id === it.id);
    return ordered[i + 1] ?? ordered[i - 1] ?? null;
  };

  const s = queue.data?.stats;
  const llm = queue.data?.llm;
  return (
    <>
      <PageHead kicker="Transacties die na de regels nog geen categorie hebben" title="Beoordelen">
        <div className="statline">
          <span>
            <b>{items.length}</b> open
          </span>
          {s?.automaticPct != null && (
            <span title={`${s.automatic} van ${s.total} transacties deze maand`}>
              <b>{s.automaticPct}%</b> automatisch ingedeeld deze maand
            </span>
          )}
          {llm && (
            <span>
              <b>{llm.usedToday}</b>/{llm.limit} taalmodelvragen vandaag{!llm.enabled ? ' (uit)' : ''}
            </span>
          )}
        </div>
      </PageHead>
      <BeoordelenTabs active="wachtrij" />

      {queue.isError && <Notice kind="bad">{errorText(queue.error)}</Notice>}
      {llm?.demo && <Notice>In de demo stelt de app geen vragen aan het taalmodel; de voorstellen met bron "Taalmodel" zijn vooraf ingevuld.</Notice>}
      {llm && !llm.demo && llm.enabled && !llm.keyPresent && (
        <Notice kind="warn">Er is geen API-sleutel voor het taalmodel. Zet <code>ANTHROPIC_API_KEY</code> in de .env van Marc OS; tot die tijd werken alleen regels, historie en de startlijst.</Notice>
      )}

      <div className="row" style={{ alignItems: 'flex-start' }}>
        <section className="card" style={{ flex: '1 1 340px', padding: 0, gap: 0, overflow: 'hidden' }} aria-label="Wachtrij">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottom: '1px solid var(--parel)' }}>
            <h2>Wachtrij</h2>
            <span className="label">Oudste eerst</span>
          </div>
          {queue.isPending && <div className="spinner" style={{ padding: 16 }}>Laden…</div>}
          {ordered.map((it) => (
            <button key={it.id} type="button" className={`qi ${sel?.id === it.id ? 'on' : ''}`} aria-current={sel?.id === it.id} onClick={() => setSelId(it.id)}>
              <span className="top">
                <b style={{ color: 'var(--nacht)' }}>{it.tx.counterparty ?? it.tx.description}</b>
                <b className="num" style={{ whiteSpace: 'nowrap' }}>
                  {formatSigned(it.tx.cents, it.tx.type)}
                </b>
              </span>
              <span className="bottom">
                {it.reasons.includes('uncategorized') ? (
                  <span className={`srcb ${it.suggestion.source}`}>
                    {it.suggestion.pending ? 'Taalmodel…' : SRC_SHORT[it.suggestion.source]}
                    {it.suggestion.confidence ? ` ${it.suggestion.confidence.replace(' van ', '/')}` : ''}
                  </span>
                ) : (
                  <span className="tag" title={it.suggestion.ibTag ?? undefined}>{it.suggestion.ibTag ? ibLabel(it.suggestion.ibTag) : 'Aangifte'}?</span>
                )}
                <span className="label">{shortDate(it.tx.date, true)}</span>
              </span>
            </button>
          ))}
          {queue.data && items.length === 0 && (
            <div style={{ padding: '32px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <b style={{ color: 'var(--nacht)' }}>Alles is ingedeeld.</b>
              <span className="label">Nieuwe transacties verschijnen hier na de import van morgen.</span>
            </div>
          )}
        </section>

        {sel && (
          <Detail
            key={sel.id}
            item={sel}
            categories={meta.data?.categories ?? []}
            ibTags={meta.data?.ibTags ?? []}
            onDone={() => done(nextAfter(sel))}
            onLater={() => {
              setSkipped((s) => [...s.filter((x) => x !== sel.id), sel.id]);
              setSelId(nextAfter(sel)?.id ?? null);
            }}
          />
        )}
      </div>
    </>
  );
}

function Detail({ item, categories, ibTags, onDone, onLater }: { item: QueueItem; categories: string[]; ibTags: string[]; onDone: () => void; onLater: () => void }) {
  const t = item.tx;
  const sug = item.suggestion;
  const [cat, setCat] = useState<string | null>(null);
  const [tag, setTag] = useState<string>(sug.ibTag ?? '');
  const [note, setNote] = useState('');
  const [ruleOpen, setRuleOpen] = useState(false);
  const [basis, setBasis] = useState<Basis>('naam');
  const [word, setWord] = useState(defaultWord(t.description, t.counterparty));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = cat ?? sug.category ?? (item.reasons.includes('uncategorized') ? null : t.category);
  const onlyIb = !item.reasons.includes('uncategorized');

  // Keep the IB tag in sync when the suggestion arrives later (language model).
  useEffect(() => {
    if (sug.ibTag && !tag) setTag(sug.ibTag);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sug.ibTag]);

  const preview = useQuery({
    queryKey: ['rule-preview', item.id, basis, basis === 'omschrijving' ? word : ''],
    queryFn: () => post<RulePreview>(`/api/hb/review/${item.id}/rule-preview`, { basis, ...(basis === 'omschrijving' ? { word } : {}) }),
    enabled: ruleOpen && (basis !== 'omschrijving' || word.trim().length >= 3),
    retry: false,
  });

  const accept = async () => {
    if (!chosen && !tag) {
      setError('Kies een categorie of een post voor de aangifte.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await post(`/api/hb/review/${item.id}/resolve`, {
        ...(chosen ? { category: chosen } : {}),
        ...(tag ? { addTags: [tag] } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(ruleOpen ? { always: true, basis, ...(basis === 'omschrijving' ? { word: word.trim() } : {}) } : {}),
        suggested: { source: sug.source, category: sug.category },
      });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async () => {
    setBusy(true);
    try {
      await post(`/api/hb/review/${item.id}/dismiss`);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const ruleWhat =
    basis === 'naam' ? `tegenpartij is “${t.counterparty ?? ''}”` : basis === 'iban' ? `tegenrekening is ${t.counterpartyIban ?? ''}` : `omschrijving bevat “${word.trim()}”`;
  const acceptLabel = ruleOpen ? 'Boeken en regel maken' : sug.category && !cat ? 'Voorstel overnemen' : 'Boeken';

  return (
    <section className="card" style={{ flex: '2 1 480px', gap: 22, position: 'sticky', top: 16, maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' }} aria-label="Transactie beoordelen">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', paddingBottom: 16, borderBottom: '1px solid var(--parel)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <span className="label">
            {shortDate(t.date, true)} · {t.account}
          </span>
          <h2 style={{ fontSize: 28, overflowWrap: 'anywhere' }}>{t.counterparty ?? '—'}</h2>
          <span style={{ overflowWrap: 'anywhere' }}>{t.description}</span>
        </div>
        <span className="num" style={{ fontSize: 30, fontWeight: 700, color: 'var(--nacht)', whiteSpace: 'nowrap' }}>
          {formatSigned(t.cents, t.type)}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 16, borderRadius: 8, background: 'var(--parel)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3>Voorstel</h3>
          <span className={`srcb ${sug.source}`}>
            {sug.pending ? 'Taalmodel…' : onlyIb ? 'Al ingedeeld' : SRC_SHORT[sug.source]}
            {sug.confidence ? ` · ${sug.confidence} keer` : sug.source === 'startlijst' ? ' · oude historie' : ''}
          </span>
          {sug.category && <b style={{ color: 'var(--nacht)' }}>→ {sug.category}</b>}
          {sug.ibTag && <span className="tag" title={sug.ibTag}>{ibLabel(sug.ibTag)}</span>}
        </div>
        {(sug.ibNote || sug.ibPending) && (
          <span className="label" aria-live="polite">
            {sug.ibNote ?? 'Het taalmodel beoordeelt of dit een IB-post is…'}
          </span>
        )}
        <span style={{ fontSize: 14 }} aria-live="polite">
          {onlyIb ? `${ibMeaning(sug.ibTag)} ${t.category ? `Categorie: ${t.category}.` : ''} Klopt dat? Neem het voorstel over; anders kies je “Telt niet”.` : sug.reason}
        </span>
        {sug.source === 'llm' && sug.shared && (
          <details style={{ fontSize: 13, color: 'var(--label)' }}>
            <summary style={{ cursor: 'pointer', color: 'var(--nacht)' }}>Wat is er gedeeld met het taalmodel?</summary>
            <p style={{ marginTop: 8 }}>
              Naam tegenpartij “{sug.shared.counterparty}”, omschrijving “{sug.shared.description || '—'}”, bedrag afgerond ({formatEuro(sug.shared.euros)}), soort: {sug.shared.kind}, en de
              categorielijst. Geen IBAN's, rekeningnamen of saldi. Eenmalig per tegenpartij gevraagd.
            </p>
          </details>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 id="catlabel">Categorie</h3>
        <div className="cats" role="radiogroup" aria-labelledby="catlabel">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === chosen}
              className={`cat ${c === chosen ? 'on' : c === sug.category ? 'sug' : ''}`}
              onClick={() => setCat(c)}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: '1 1 220px' }}>
          <label htmlFor="ibtag">Voor de aangifte</label>
          <select id="ibtag" className="ctl" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Geen</option>
            {ibTags.map((x) => (
              <option key={x} value={x}>
                {ibLabel(x)}
                {x === sug.ibTag ? ' (voorstel)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: '2 1 260px' }}>
          <label htmlFor="note">Notitie (optioneel)</label>
          <input id="note" className="ctl" placeholder="Bijvoorbeeld: cadeau verjaardag" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>

      {ruleOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 18, border: '1.5px solid var(--nacht)', borderRadius: 8 }}>
          <div className="card-head">
            <h3 style={{ fontSize: 17 }}>Altijd zo: waar let de regel op?</h3>
            <span className="label">Komt in regelgroep Huishoudboekje-app</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} role="radiogroup" aria-label="Basis van de regel">
            <BasisOption on={basis === 'naam'} onPick={() => setBasis('naam')} title="Naam van de tegenpartij" sub={`Tegenpartij is “${t.counterparty ?? ''}”`} disabled={!t.counterparty} />
            <BasisOption
              on={basis === 'iban'}
              onPick={() => setBasis('iban')}
              title="Tegenrekeningnummer (IBAN)"
              sub={t.counterpartyIban ? `Tegenrekening is ${t.counterpartyIban} · werkt ook als de naam verandert` : 'Geen tegenrekeningnummer bij deze transactie'}
              disabled={!t.counterpartyIban}
            />
            <BasisOption on={basis === 'omschrijving'} onPick={() => setBasis('omschrijving')} title="Woord in de omschrijving" sub="Omschrijving bevat een woord dat je kiest" />
          </div>
          {basis === 'omschrijving' && (
            <div className="field">
              <label htmlFor="woord">Woord</label>
              <input id="woord" className="ctl" value={word} maxLength={100} onChange={(e) => setWord(e.target.value)} />
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 14px', background: 'var(--parel)', borderRadius: 6, fontSize: 14 }} aria-live="polite">
            <span>
              Als {ruleWhat} → {chosen ?? 'kies eerst een categorie'}
              {tag ? ` + ${ibLabel(tag)}` : ''}.{' '}
              {preview.isFetching
                ? 'Telt bestaande transacties…'
                : preview.isError
                  ? errorText(preview.error)
                  : preview.data
                    ? `Past op ${preview.data.count} ${preview.data.count === 1 ? 'bestaande transactie' : 'bestaande transacties'}.`
                    : ''}
            </span>
            {preview.data && preview.data.examples.length > 0 && (
              <details>
                <summary style={{ cursor: 'pointer' }}>Bekijken</summary>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {preview.data.examples.map((e, i) => (
                    <li key={i}>
                      {shortDate(e.date)} · {e.counterparty} · {formatSigned(e.cents)} · {e.category ?? 'geen categorie'}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <span className="label">De regel geldt voor nieuwe transacties. Bestaande pas je toe via Regels.</span>
          </div>
        </div>
      )}

      {error && <Notice kind="bad">{error}</Notice>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', paddingTop: 16, borderTop: '1px solid var(--parel)' }}>
        <button className="btn" type="button" onClick={accept} disabled={busy}>
          {busy ? 'Bezig…' : acceptLabel}
        </button>
        {(t.type === 'withdrawal' || t.type === 'deposit') && (
          <button className="btn ghost" type="button" onClick={() => setRuleOpen((o) => !o)} aria-expanded={ruleOpen}>
            {ruleOpen ? 'Alleen deze keer' : 'Altijd zo…'}
          </button>
        )}
        <button className="btn link" type="button" onClick={onLater}>
          Later
        </button>
        {onlyIb && (
          <button className="btn link" type="button" onClick={dismiss} disabled={busy}>
            Telt niet voor de aangifte
          </button>
        )}
        <span className="label" style={{ marginLeft: 'auto' }}>
          Niets wordt vanzelf geboekt.
        </span>
      </div>
    </section>
  );
}

function BasisOption({ on, onPick, title, sub, disabled }: { on: boolean; onPick: () => void; title: string; sub: string; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`opt ${on ? 'on' : ''}`} onClick={onPick} disabled={disabled}>
      <i className="dot" aria-hidden="true" />
      <span style={{ display: 'flex', flexDirection: 'column' }}>
        <b style={{ color: 'var(--nacht)' }}>{title}</b>
        <span className="label">{sub}</span>
      </span>
    </button>
  );
}

/** First meaningful word of the description (for the "word in description" rule). */
function defaultWord(description: string, counterparty: string | null): string {
  const words = (description || counterparty || '').toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ.-]{3,}/g) ?? [];
  const skip = new Set(['ideal', 'betaling', 'betaalautomaat', 'incasso', 'overboeking', 'bestelling', 'omschrijving']);
  return words.find((w) => !skip.has(w)) ?? words[0] ?? '';
}
