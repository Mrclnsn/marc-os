import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Notice, PageHead } from '../components/Shell';
import { api, del, errorText, get, post, put } from '../lib/api';
import { shortDate, useIsPhone, useMeta } from '../lib/hooks';
import { formatCents, formatSigned, parseEuro } from '../lib/money';
import type { AccountSoort, AccountsResponse, AccountTransactionsResponse, AccountView, Valuation } from '../lib/types';
import { periods, typeLabel } from './Transacties';

/** "NL12RABO0123456789" → "NL12 RABO 0123 4567 89". */
export const formatIban = (iban: string | null) => (iban ? iban.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim() : '');

const longDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

function bankLine(a: AccountView): string {
  if (!a.bank) return 'Geen bankkoppeling';
  return `${a.bank} · ${a.method === 'psd2' ? 'automatisch' : 'handmatig'}`;
}

export function useAccounts() {
  return useQuery({ queryKey: ['accounts'], queryFn: () => get<AccountsResponse>('/api/hb/accounts') });
}

/** Balance per own account; used on Overzicht. */
export function AccountBalances({ compact = false }: { compact?: boolean }) {
  const q = useAccounts();
  const list = q.data?.accounts.filter((a) => a.active) ?? [];
  if (q.isError) return <p className="bad">{errorText(q.error)}</p>;
  if (!q.data) return <p className="spinner">Laden…</p>;
  if (!list.length) return <p className="empty">Nog geen rekeningen.</p>;
  return (
    <ul className="acclist">
      {list.map((a) => (
        <li key={a.id}>
          <Link to={`/rekeningen/${a.id}`}>
            <span className="party">
              <b>{a.name}</b>
              {!compact && <span className="label num">{formatIban(a.iban) || bankLine(a)}</span>}
            </span>
            <span className={`num accbal ${a.balanceCents < 0 ? 'bad' : ''}`}>{formatCents(a.kind === 'liability' ? -Math.abs(a.balanceCents) : a.balanceCents)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Rekeningen() {
  const q = useAccounts();
  const phone = useIsPhone();
  const d = q.data;
  const active = d?.accounts.filter((a) => a.active) ?? [];
  const inactive = d?.accounts.filter((a) => !a.active) ?? [];

  return (
    <>
      <PageHead kicker={d ? `Stand ${shortDate(d.today)} · ${active.length} rekeningen` : ''} title="Rekeningen" />
      {q.isError && <Notice kind="bad">{errorText(q.error)}</Notice>}

      <section className="card dark" style={{ gap: 6 }}>
        <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Totaal op de rekeningen</span>
        <span className="num" style={{ fontSize: 34, fontWeight: 700, lineHeight: 1 }}>
          {d ? formatCents(d.totalCents) : '…'}
        </span>
      </section>

      {phone ? (
        <section className="card" style={{ padding: '4px 16px' }}>
          <AccountBalances />
        </section>
      ) : (
        <section className="card" style={{ padding: 0, gap: 0 }}>
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th scope="col">Rekening</th>
                  <th scope="col">Bank</th>
                  <th scope="col">Laatste transactie</th>
                  <th scope="col">Beginsaldo</th>
                  <th scope="col" className="r">
                    Saldo
                  </th>
                </tr>
              </thead>
              <tbody>
                {q.isPending && (
                  <tr>
                    <td colSpan={5} className="spinner">
                      Laden…
                    </td>
                  </tr>
                )}
                {[...active, ...inactive].map((a) => (
                  <tr key={a.id} className="clickable" style={a.active ? undefined : { opacity: 0.6 }}>
                    <td>
                      <Link to={`/rekeningen/${a.id}`} className="party" style={{ textDecoration: 'none' }}>
                        <b>
                          {a.name}
                          {a.active ? '' : ' (niet actief)'}
                          {a.kind === 'liability' ? ' · schuld' : ''}
                        </b>
                        <span className="label num">{formatIban(a.iban) || '—'}</span>
                      </Link>
                    </td>
                    <td>{bankLine(a)}</td>
                    <td>{a.lastTransaction ? shortDate(a.lastTransaction, true) : '—'}</td>
                    <td className="num">
                      {a.openingDate ? `${formatCents(a.openingCents ?? 0)} op ${shortDate(a.openingDate)}` : <span className="warn">Niet ingesteld</span>}
                      {a.openingDate && a.firstTransaction && a.firstTransaction <= a.openingDate && <span className="warn"> · na eerste transactie</span>}
                    </td>
                    <td className={`amt ${a.balanceCents < 0 ? 'bad' : ''}`} style={{ fontWeight: 700 }}>
                      {formatCents(a.kind === 'liability' ? -Math.abs(a.balanceCents) : a.balanceCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="label">Klik op een rekening voor alle transacties met het saldo na elke boeking, en om het beginsaldo in te stellen.</p>
    </>
  );
}

export function Rekening() {
  const { id = '' } = useParams();
  const meta = useMeta();
  const phone = useIsPhone();
  const opts = periods(meta.data);
  const all = meta.data ? { value: `2000-01-01|${meta.data.today}`, label: 'Alles' } : null;
  const options = all ? [...opts, all] : opts;
  const [period, setPeriod] = useState<string | null>(null);
  const value = period ?? opts[0]?.value ?? '';
  const [start, end] = value.split('|');
  const tx = useQuery({
    queryKey: ['account-tx', id, value],
    queryFn: () => get<AccountTransactionsResponse>(`/api/hb/accounts/${id}/transactions?start=${start}&end=${end}`),
    enabled: Boolean(start),
    placeholderData: keepPreviousData,
  });
  const d = tx.data;
  const a = d?.account;

  return (
    <>
      <PageHead kicker={a ? [formatIban(a.iban), bankLine(a)].filter(Boolean).join(' · ') : 'Rekening'} title={a?.name ?? 'Rekening'}>
        <Link className="btn ghost" to="/rekeningen">
          Alle rekeningen
        </Link>
        <Link className="btn ghost" to={`/transacties?rekening=${id}`}>
          Omboeken in Transacties
        </Link>
      </PageHead>

      {tx.isError && <Notice kind="bad">{errorText(tx.error)}</Notice>}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16 }} aria-label="Saldo">
        <div className="card dark" style={{ gap: 8 }}>
          <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>Saldo nu</span>
          <span className="num" style={{ fontSize: 30, fontWeight: 700, lineHeight: 1 }}>
            {a ? formatCents(a.balanceCents) : '…'}
          </span>
          <span style={{ fontSize: 13, color: 'rgba(255,255,255,.78)' }}>{a?.lastTransaction ? `laatste transactie ${shortDate(a.lastTransaction)}` : ''}</span>
        </div>
        <div className="card" style={{ gap: 8 }}>
          <span className="label">Saldo begin periode</span>
          <span className="num bignum" style={{ fontSize: 26, lineHeight: 1 }}>
            {d ? formatCents(d.startCents) : '…'}
          </span>
          <span className="label">{d ? `stand eind ${shortDate(dayBefore(d.start))}` : ''}</span>
        </div>
        <div className="card" style={{ gap: 8 }}>
          <span className="label">Erbij · eraf</span>
          <span className="num" style={{ fontSize: 18, fontWeight: 700, color: 'var(--nacht)' }}>
            {d ? `+ ${formatCents(d.inCents)}` : '…'}
          </span>
          <span className="num" style={{ fontSize: 18, fontWeight: 700 }}>{d ? `− ${formatCents(-d.outCents)}` : ''}</span>
        </div>
        <div className="card" style={{ gap: 8 }}>
          <span className="label">Saldo eind periode</span>
          <span className="num bignum" style={{ fontSize: 26, lineHeight: 1 }}>
            {d ? formatCents(d.endCents) : '…'}
          </span>
          <span className="label">{d ? `stand eind ${shortDate(meta.data && d.end > meta.data.today ? meta.data.today : d.end)}` : ''}</span>
        </div>
      </section>

      {a && a.kind === 'asset' && <OpeningBalance a={a} ledgerStart={meta.data?.ledgerStart ?? ''} today={meta.data?.today ?? ''} />}
      {a && a.kind === 'asset' && <AccountKindCard id={a.id} />}
      {a && a.kind === 'asset' && <AccountPeriodCard a={a} />}
      {a && a.kind === 'asset' && <CoverageCard id={a.id} />}
      {a && a.kind === 'liability' && <Notice>Het beginsaldo van een schuld stel je in Firefly in.</Notice>}

      <section className="card" style={{ padding: 0, gap: 0 }}>
        <div className="card-head" style={{ padding: '16px 20px', borderBottom: '1px solid var(--parel)', flexWrap: 'wrap', gap: 12 }}>
          <h2>Transacties{d ? ` · ${d.items.length}` : ''}</h2>
          <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <label htmlFor="rper" className="label" style={{ fontWeight: 400 }}>
              Periode
            </label>
            <select id="rper" className="ctl sm" value={value} onChange={(e) => setPeriod(e.target.value)}>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        {d && d.items.length === 0 && <p className="empty" style={{ padding: '16px 20px' }}>Geen transacties in deze periode.</p>}
        {phone ? (
          <ul className="acclist" style={{ padding: '0 16px' }}>
            {d?.items.map((t) => (
              <li key={t.journalId}>
                <div>
                  <span className="party">
                    <b>{t.type === 'transfer' ? (t.delta < 0 ? `Naar ${t.toAccount ?? ''}` : `Van ${t.account ?? ''}`) : t.counterparty ?? '—'}</b>
                    <span className="label">
                      {shortDate(t.date)} · {t.category ?? typeLabel(t.type)}
                    </span>
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                    <span className={`amt ${t.delta > 0 ? 'in' : ''}`}>{formatSigned(t.delta)}</span>
                    <span className="label num">{formatCents(t.balanceAfter)}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          d &&
          d.items.length > 0 && (
            <div className="table-wrap">
              <table className="data" style={{ minWidth: 760 }}>
                <thead>
                  <tr>
                    <th scope="col">Datum</th>
                    <th scope="col">Tegenpartij en omschrijving</th>
                    <th scope="col">Categorie</th>
                    <th scope="col" className="r">
                      Bedrag
                    </th>
                    <th scope="col" className="r">
                      Saldo
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.items.map((t) => (
                    <tr key={t.journalId}>
                      <td className="num label" style={{ whiteSpace: 'nowrap' }}>
                        {shortDate(t.date)}
                      </td>
                      <td>
                        <span className="party">
                          <b>{t.type === 'transfer' ? (t.delta < 0 ? `Naar ${t.toAccount ?? ''}` : `Van ${t.account ?? ''}`) : t.counterparty ?? '—'}</b>
                          <span className="label">{t.description}</span>
                        </span>
                      </td>
                      <td>{t.category ?? <span className="label">{t.type === 'withdrawal' || t.type === 'deposit' ? 'Geen categorie' : typeLabel(t.type)}</span>}</td>
                      <td className={`amt ${t.delta > 0 ? 'in' : ''}`}>{formatSigned(t.delta)}</td>
                      <td className="amt num" style={{ color: 'var(--label)' }}>
                        {formatCents(t.balanceAfter)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>
      {a && <RemoveAccount id={id} active={a.active} />}
    </>
  );
}

/** Rekening met alle boekingen verwijderen: eerst zien wat er meegaat, dan de naam overtypen. */
function RemoveAccount({ id, active }: { id: string; active: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = useQuery({
    queryKey: ['account-remove', id],
    queryFn: () => get<{ name: string; transactions: number; bankLinks: string[] }>(`/api/hb/accounts/${id}/remove`),
    enabled: open,
  });
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/hb/accounts/${id}`, { method: 'DELETE', body: { name: typed } });
      await qc.invalidateQueries();
      navigate('/rekeningen', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const [askOff, setAskOff] = useState(false);
  const setActive = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/hb/accounts/${id}/active`, { method: 'PUT', body: { active: on } });
      await qc.invalidateQueries();
      setAskOff(false);
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };
  if (!open)
    return (
      <section className="card" style={{ marginTop: 18, gap: 12 }}>
        <h2>Rekening stopzetten</h2>
        {active ? (
          askOff ? (
            <>
              <span>
                De rekening gaat op niet actief en de dagelijkse import stopt. Alle boekingen blijven staan en tellen mee in je historie en de aangifte. Je kunt hem later weer activeren.
              </span>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button className="btn" type="button" disabled={busy} onClick={() => void setActive(false)}>
                  {busy ? 'Bezig…' : 'Ja, deactiveren'}
                </button>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => setAskOff(false)}>
                  Annuleren
                </button>
              </div>
            </>
          ) : (
            <span className="label">Deactiveren: import stopt, boekingen blijven. Verwijderen: rekening en alle boekingen gaan weg.</span>
          )
        ) : (
          <span className="label">Deze rekening is niet actief. De boekingen staan er nog; de import loopt niet.</span>
        )}
        {!askOff && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {active ? (
              <button className="btn ghost" type="button" disabled={busy} onClick={() => setAskOff(true)}>
                Deactiveren
              </button>
            ) : (
              <button className="btn" type="button" disabled={busy} onClick={() => void setActive(true)}>
                {busy ? 'Bezig…' : 'Weer activeren'}
              </button>
            )}
            <button className="btn ghost" type="button" disabled={busy} onClick={() => setOpen(true)} style={{ color: 'var(--bad)' }}>
              Rekening verwijderen
            </button>
          </div>
        )}
        {error && <span className="bad">{error}</span>}
      </section>
    );
  const d = info.data;
  return (
    <section className="card" style={{ marginTop: 18, gap: 12, border: '1.5px solid var(--bad)' }}>
      <h2>Rekening verwijderen</h2>
      {info.isLoading && <span className="label">Even tellen wat er meegaat…</span>}
      {info.error && <span className="bad">{errorText(info.error)}</span>}
      {d && (
        <>
          <span>
            <b>{d.name}</b> en <b>{d.transactions === 1 ? '1 boeking' : `${d.transactions} boekingen`}</b> worden definitief verwijderd. Overboekingen van en naar je andere rekeningen gaan mee, dus die rekeningen veranderen ook.
            {d.bankLinks.length > 0 && ` De bankkoppeling (${d.bankLinks.join(', ')}) stopt met importeren.`} Dit kun je niet ongedaan maken, behalve met een back-up.
          </span>
          <label className="label" htmlFor="remove-name">
            Typ ter bevestiging de naam van de rekening: <b>{d.name}</b>
          </label>
          <input id="remove-name" className="ctl" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              className="btn"
              type="button"
              disabled={busy || typed.trim() !== d.name.trim()}
              onClick={() => void remove()}
              style={{ background: 'var(--bad)', borderColor: 'var(--bad)' }}
            >
              {busy ? 'Verwijderen…' : 'Rekening en boekingen verwijderen'}
            </button>
            <button className="btn ghost" type="button" disabled={busy} onClick={() => { setOpen(false); setTyped(''); }}>
              Annuleren
            </button>
          </div>
        </>
      )}
      {error && <span className="bad">{error}</span>}
    </section>
  );
}

/**
 * Opening balance. Easiest: type what the bank showed on a day, and the opening balance moves by
 * the difference. Or type the opening balance itself.
 */
function OpeningBalance({ a, ledgerStart, today }: { a: AccountView; ledgerStart: string; today: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(a.openingDate === null);
  const [mode, setMode] = useState<'bank' | 'direct'>('bank');
  const [date, setDate] = useState(a.openingDate ?? (ledgerStart ? dayBefore(ledgerStart) : ''));
  const [bankDate, setBankDate] = useState(a.lastTransaction ?? today);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const parsed = parseEuro(amount);
  const valid = parsed !== null && parsed !== undefined && Boolean(date) && (mode === 'direct' || Boolean(bankDate));
  const cents = valid ? Math.round(parsed! * 100) : 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const body = mode === 'bank' ? { date, bankCents: cents, bankDate } : { date, amountCents: cents };
      const r = await api<{ previousCents: number | null; openingCents: number; openingDate: string }>(`/api/hb/accounts/${a.id}/opening-balance`, { method: 'PUT', body });
      const diff = r.openingCents - (r.previousCents ?? 0);
      setDone(
        diff === 0
          ? 'Het saldo klopte al; er is niets veranderd.'
          : `Beginsaldo op ${longDate(r.openingDate)} is nu ${formatCents(r.openingCents)} (was ${r.previousCents === null ? 'niet ingesteld' : formatCents(r.previousCents)}). Alle saldi schuiven ${diff > 0 ? '+' : '−'} ${formatCents(Math.abs(diff))} mee.`,
      );
      setAmount('');
      setOpen(false);
      await Promise.all(['accounts', 'account-tx', 'overview', 'meta'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const misplaced = Boolean(a.openingDate && a.firstTransaction && a.firstTransaction <= a.openingDate);
  const repair = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ previousCents: number | null; openingCents: number; openingDate: string; count: number }>(`/api/hb/accounts/${a.id}/opening-balance/repair`, { method: 'POST' });
      setDone(`Beginsaldo staat nu op ${longDate(r.openingDate)}: ${formatCents(r.openingCents)} (was ${formatCents(r.previousCents ?? 0)}). ${r.count} transacties tellen niet meer dubbel.`);
      await Promise.all(['accounts', 'account-tx', 'overview', 'meta'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-label="Beginsaldo">
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2>Beginsaldo</h2>
          <span className="label">{a.openingDate ? `${formatCents(a.openingCents ?? 0)} op ${longDate(a.openingDate)}` : 'Nog niet ingesteld: het saldo telt nu alleen de transacties op.'}</span>
        </div>
        {!open && (
          <button className="btn ghost sm" type="button" onClick={() => setOpen(true)}>
            Bijwerken
          </button>
        )}
      </div>
      {done && <Notice>{done}</Notice>}
      {misplaced && (
        <Notice kind="warn">
          <span>
            Het beginsaldo staat op {longDate(a.openingDate!)}, maar er staan al transacties vanaf {longDate(a.firstTransaction!)}. Die tellen nu dubbel: ze zitten al in het
            saldo dat de bank gaf. Verplaats het beginsaldo naar de dag vóór de eerste transactie; het saldo van vandaag blijft zoals de bank het gaf.
          </span>{' '}
          <button className="btn sm" type="button" disabled={busy} onClick={repair}>
            {busy ? 'Bezig…' : 'Beginsaldo verplaatsen'}
          </button>
        </Notice>
      )}
      {!open && error && <Notice kind="bad">{error}</Notice>}
      {open && (
        <form onSubmit={save} className="stack" style={{ gap: 14 }}>
          <div className="seg" role="group" aria-label="Hoe wil je het beginsaldo bepalen?">
            <button type="button" className={mode === 'bank' ? 'on' : ''} aria-pressed={mode === 'bank'} onClick={() => setMode('bank')}>
              Saldo volgens de bank
            </button>
            <button type="button" className={mode === 'direct' ? 'on' : ''} aria-pressed={mode === 'direct'} onClick={() => setMode('direct')}>
              Beginsaldo zelf invullen
            </button>
          </div>
          <p className="label" style={{ margin: 0 }}>
            {mode === 'bank'
              ? 'Vul het saldo in dat de bank toont aan het eind van een dag waarvan alle transacties al in het boek staan. Het beginsaldo schuift dan zoveel mee dat het saldo op die dag klopt.'
              : 'Het saldo aan het eind van de dag vóór de eerste transactie in het boek.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
            {mode === 'bank' && (
              <div className="field">
                <label htmlFor="bdate">Saldo op</label>
                <input id="bdate" className="ctl" type="date" value={bankDate} max={today} onChange={(e) => setBankDate(e.target.value)} />
              </div>
            )}
            <div className="field">
              <label htmlFor="bamt">{mode === 'bank' ? 'Saldo bij de bank' : 'Beginsaldo'}</label>
              <input id="bamt" className={`ctl amt ${amount && parsed === undefined ? 'invalid' : ''}`} inputMode="decimal" placeholder="€ 0,00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="odate">Datum beginsaldo</label>
              <input id="odate" className="ctl" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
            </div>
            <button className="btn" type="submit" disabled={!valid || busy}>
              {busy ? 'Opslaan…' : 'Opslaan'}
            </button>
            {a.openingDate && (
              <button className="btn link" type="button" onClick={() => setOpen(false)}>
                Annuleren
              </button>
            )}
          </div>
          {mode === 'direct' && valid && a.openingDate && (
            <span className="label num">Saldo nu wordt {formatCents(a.balanceCents + cents - (a.openingCents ?? 0))}.</span>
          )}
          {error && <Notice kind="bad">{error}</Notice>}
        </form>
      )}
    </section>
  );
}

const SOORT_LABEL: Record<AccountSoort, string> = {
  betaal: 'Betaalrekening',
  spaar: 'Spaarrekening',
  belegging: 'Beleggingsrekening',
  lijfrente: 'Lijfrente (geblokkeerd)',
  zakelijk: 'Zakelijke rekening (eenmanszaak)',
  kas: 'Contant geld (kas)',
  tegoed: 'Tegoed of cadeaukaart',
};
const SOORT_HINT: Record<AccountSoort, string> = {
  betaal: 'Telt in box 3 als banktegoed.',
  spaar: 'Telt in box 3 als banktegoed.',
  belegging: 'Telt in box 3 als overige bezitting: het saldo van de geldrekening plus de waarde van de beleggingen op 1 januari.',
  lijfrente: 'Telt niet mee in box 3; de waarde staat wel in het overzicht. Premies tellen als lijfrente in de aangifte.',
  zakelijk: 'Hoort bij het ondernemingsvermogen (balans, liquide middelen), niet in box 3. Staat hij vooraf ingevuld bij je bankrekeningen, haal hem daar weg.',
  kas: 'Contant geld telt in box 3 alleen boven de vrijstelling; vul dat zelf in. Beheer de kas bij Tegoeden en kas.',
  tegoed: 'Telt mee in je vermogen, niet in box 3. Beheer saldo en vervaldatum bij Tegoeden en kas.',
};

/**
 * Kind of account (Firefly does not know investments) and, for an investment account, the value of
 * its holdings on a date. The IB module uses the value on 1 January (or 31 December) for box 3.
 */
function AccountKindCard({ id }: { id: string }) {
  const qc = useQueryClient();
  const kinds = useQuery({ queryKey: ['account-kinds'], queryFn: () => get<{ kinds: Record<string, AccountSoort>; options: AccountSoort[] }>('/api/hb/accounts/kinds') });
  const soort = kinds.data?.kinds[id] ?? null;
  const vals = useQuery({ queryKey: ['valuations', id], queryFn: () => get<{ valuations: Valuation[] }>(`/api/hb/accounts/${id}/valuations`), enabled: soort === 'belegging' });
  const [date, setDate] = useState(() => `${new Date().getFullYear()}-01-01`);
  const [amount, setAmount] = useState('');
  const [source, setSource] = useState<Valuation['source']>('jaaropgave');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = parseEuro(amount);

  const setKind = async (kind: AccountSoort | null) => {
    setError(null);
    try {
      await put(`/api/hb/accounts/${id}/kind`, { kind });
      await Promise.all([qc.invalidateQueries({ queryKey: ['account-kinds'] }), qc.invalidateQueries({ queryKey: ['accounts'] })]);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const addValuation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed === null || parsed === undefined || parsed < 0) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/api/hb/accounts/${id}/valuations`, { date, valueCents: Math.round(parsed * 100), source });
      setAmount('');
      await qc.invalidateQueries({ queryKey: ['valuations', id] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (vid: number) => {
    try {
      await del(`/api/hb/valuations/${vid}`);
      await qc.invalidateQueries({ queryKey: ['valuations', id] });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>Soort rekening</h2>
        <span className="src calc">Voor de aangifte (box 3)</span>
      </div>
      <div className="grid2">
        <label className="field">
          <span className="flabel">Soort</span>
          <select className="ctl" value={soort ?? ''} onChange={(e) => setKind((e.target.value || null) as AccountSoort | null)}>
            <option value="">Niet ingesteld (banktegoed)</option>
            {(Object.keys(SOORT_LABEL) as AccountSoort[]).map((k) => (
              <option key={k} value={k}>
                {SOORT_LABEL[k]}
              </option>
            ))}
          </select>
          <span className="label">{soort ? SOORT_HINT[soort] : SOORT_HINT.betaal}</span>
        </label>
      </div>
      {soort === 'belegging' && (
        <>
          <span className="flabel">Waarde van de beleggingen</span>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Datum</th>
                  <th scope="col">Bron</th>
                  <th scope="col" className="r">
                    Waarde
                  </th>
                  <th scope="col">
                    <span className="sr-only">Acties</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(vals.data?.valuations ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty">
                      Nog geen waarde. Vul de waarde op 1 januari in uit het jaaroverzicht van de broker.
                    </td>
                  </tr>
                )}
                {vals.data?.valuations.map((v) => (
                  <tr key={v.id}>
                    <td>{longDate(v.date)}</td>
                    <td>
                      {v.source}
                      {v.documentSender ? ` · ${v.documentSender} ${v.documentYear}` : ''}
                    </td>
                    <td className="r num">{formatCents(v.valueCents)}</td>
                    <td>
                      <button className="btn danger sm" type="button" onClick={() => remove(v.id)}>
                        Verwijderen
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form className="grid2" onSubmit={addValuation}>
            <label className="field">
              <span className="flabel">Datum</span>
              <input className="ctl" type="date" value={date} required onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span className="flabel">Waarde</span>
              <input className="ctl amt" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="field">
              <span className="flabel">Bron</span>
              <select className="ctl" value={source} onChange={(e) => setSource(e.target.value as Valuation['source'])}>
                <option value="jaaropgave">Jaaroverzicht</option>
                <option value="handmatig">Handmatig</option>
                <option value="export">Export van de broker</option>
              </select>
            </label>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" type="submit" disabled={busy || parsed === null || parsed === undefined || parsed < 0 || !date}>
                Waarde opslaan
              </button>
            </div>
          </form>
          <span className="label">Eén waarde per datum; een nieuwe op dezelfde datum vervangt de oude. Voor box 3 telt de waarde op 1 januari (of 31 december daarvoor).</span>
        </>
      )}
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

interface PeriodsResponse {
  periods: { accountId: string; iban: string | null; name: string | null; openedOn: string | null; closedOn: string | null }[];
  firstSeen: { iban: string | null; name: string; from: string }[];
}

const nlDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * When the account was opened and closed. Decides per tax year whether it counts in box 3 (it must
 * exist on 1 January), whether a jaaroverzicht is needed, and whether a late start in the history is a gap.
 */
function AccountPeriodCard({ a }: { a: AccountView }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['account-periods'], queryFn: () => get<PeriodsResponse>('/api/hb/accounts/periods') });
  const cur = q.data?.periods.find((p) => p.accountId === a.id);
  const iban = a.iban?.replace(/\s+/g, '').toUpperCase() ?? null;
  const seen = q.data?.firstSeen.find((f) => (iban && f.iban ? f.iban === iban : f.name.toLowerCase() === a.name.toLowerCase()));
  const [opened, setOpened] = useState<string | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openedV = opened ?? cur?.openedOn ?? '';
  const closedV = closed ?? cur?.closedOn ?? '';
  const dirty = openedV !== (cur?.openedOn ?? '') || closedV !== (cur?.closedOn ?? '');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      await put(`/api/hb/accounts/${a.id}/period`, { openedOn: openedV || null, closedOn: closedV || null, iban: a.iban, name: a.name });
      setOpened(null);
      setClosed(null);
      setMsg('Opgeslagen. De benodigde stukken en box 3 volgen deze datums.');
      await Promise.all([qc.invalidateQueries({ queryKey: ['account-periods'] }), qc.invalidateQueries({ queryKey: ['ib-prefill'] }), qc.invalidateQueries({ queryKey: ['ib-required'] })]);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Geopend en opgeheven</h2>
        <span className="src calc">Voor de aangifte (box 3 en stukken)</span>
      </div>
      <form className="stack" style={{ gap: 12 }} onSubmit={save}>
        <div className="grid2">
          <label className="field">
            <span className="flabel">Geopend op</span>
            <input className="ctl" type="date" value={openedV} onChange={(e) => setOpened(e.target.value)} />
            <span className="label">Leeg: bestond al vóór de jaren in de app. Geopend na 1 januari: dat jaar niet in box 3.</span>
          </label>
          <label className="field">
            <span className="flabel">Opgeheven op</span>
            <input className="ctl" type="date" value={closedV} onChange={(e) => setClosed(e.target.value)} />
            <span className="label">Leeg: nog open. Een opgeheven rekening telt nog mee in de jaren waarin hij op 1 januari bestond.</span>
          </label>
        </div>
        {seen && !cur?.openedOn && (
          <span className="label">
            Eerste transactie in de historie: {nlDay(seen.from)}.{' '}
            <button className="btn sm ghost" type="button" onClick={() => setOpened(seen.from)}>
              Als openingsdatum gebruiken
            </button>{' '}
            Alleen als de rekening toen echt geopend is; de historie kan ook later beginnen.
          </span>
        )}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn sm" type="submit" disabled={!dirty}>
            Opslaan
          </button>
          {msg && <span className="label">{msg}</span>}
          {error && <span className="bad">{error}</span>}
        </div>
      </form>
    </section>
  );
}

/** Which periods the ledger holds for this account, and the way to add earlier ones (bank file). */
function CoverageCard({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['coverage', id],
    queryFn: () => get<{ ranges: { from: string; to: string }[]; imports: { from: string; to: string; source: string; added: number; importedAt: string }[]; linkStart: string }>(`/api/hb/accounts/${id}/coverage`),
  });
  if (!q.data) return null;
  const r = q.data.ranges;
  const text = (x: { from: string; to: string }) => (x.to >= '9999' ? `vanaf ${nlDay(x.from)}` : `${nlDay(x.from)} t/m ${nlDay(x.to)}`);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Transacties in het huishoudboekje</h2>
        <Link className="btn sm ghost" to={`/bankkoppelingen?rekening=${id}#upload`}>
          Bankbestand uploaden
        </Link>
      </div>
      <span>{r.map(text).join(' · ')}</span>
      {q.data.imports.length > 0 && (
        <ul className="plain">
          {q.data.imports.map((x, i) => (
            <li key={i} className="label">
              {text(x)}: {x.added} toegevoegd uit {x.source}
            </li>
          ))}
        </ul>
      )}
      <span className="label">Ontbreekt een periode (bijvoorbeeld van vóór de bankkoppeling op {nlDay(q.data.linkStart)})? Upload de transacties van je bank; de app voegt alleen toe wat er nog niet is.</span>
    </section>
  );
}
