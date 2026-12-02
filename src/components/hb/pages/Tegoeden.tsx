import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EuroField } from '../components/EuroInput';
import { Notice, PageHead } from '../components/Shell';
import { errorText, get, post, put } from '../lib/api';
import { shortDate, useMeta } from '../lib/hooks';
import { formatCents, formatSigned } from '../lib/money';

interface Credit {
  accountId: string;
  name: string;
  issuer: string;
  balanceCents: number;
  expires: string | null;
  daysLeft: number | null;
  last4: string | null;
  note: string | null;
  closed: boolean;
}
interface CashView {
  account: { id: string; name: string; balanceCents: number } | null;
  atm: { groupId: number; journalId: number; date: string; description: string; account: string | null; cents: number }[];
}

/** Contant geld, cadeaukaarten en tegoeden (bouwplan 5.7). */
export function Tegoeden() {
  const qc = useQueryClient();
  const meta = useMeta();
  const credits = useQuery({ queryKey: ['credits'], queryFn: () => get<{ credits: Credit[] }>('/api/hb/credits') });
  const cash = useQuery({ queryKey: ['cash'], queryFn: () => get<CashView>('/api/hb/cash') });
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['credits'] });
    await qc.invalidateQueries({ queryKey: ['cash'] });
    await qc.invalidateQueries({ queryKey: ['accounts'] });
  };
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    setOk(null);
    try {
      await fn();
      await refresh();
      if (done) setOk(done);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  };
  const open = (credits.data?.credits ?? []).filter((c) => !c.closed);
  const closed = (credits.data?.credits ?? []).filter((c) => c.closed);
  const cats = meta.data?.categories ?? [];

  return (
    <>
      <PageHead kicker="Contant geld, cadeaukaarten, waardebonnen, winkeltegoed" title="Tegoeden en kas">
        <button className="btn" type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          Tegoed toevoegen
        </button>
      </PageHead>
      {error && <Notice kind="bad">{error}</Notice>}
      {ok && <Notice>{ok}</Notice>}

      {adding && <CreditForm onSaved={async (b) => { if (await act(() => post('/api/hb/credits', b), 'Tegoed toegevoegd.')) setAdding(false); }} />}

      <h2>Tegoeden</h2>
      {credits.isPending && <div className="spinner">Laden…</div>}
      {credits.data && open.length === 0 && (
        <section className="card">
          <p className="empty">Geen tegoeden. Voeg een cadeaukaart, waardebon of winkeltegoed toe met saldo en vervaldatum. Een pincode of het volledige kaartnummer bewaart de app nooit.</p>
        </section>
      )}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }} aria-label="Tegoeden">
        {open.map((c) => (
          <CreditCard key={c.accountId} c={c} cats={cats} accounts={meta.data?.accounts ?? []} act={act} />
        ))}
      </section>
      {closed.length > 0 && <p className="label">Afgesloten: {closed.map((c) => c.issuer).join(', ')}</p>}

      <h2>Kas</h2>
      <CashCard v={cash.data} cats={cats} act={act} />
    </>
  );
}

function CreditForm({ onSaved }: { onSaved: (b: { issuer: string; balance: number; expires: string | null; last4: string | null; note: string | null }) => void }) {
  const [issuer, setIssuer] = useState('');
  const [balance, setBalance] = useState<number | null>(null);
  const [expires, setExpires] = useState('');
  const [last4, setLast4] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      className="card inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSaved({ issuer, balance: balance ?? 0, expires: expires || null, last4: last4 || null, note: note || null });
      }}
    >
      <div className="field">
        <label htmlFor="c-iss">Uitgever</label>
        <input id="c-iss" className="ctl" value={issuer} onChange={(e) => setIssuer(e.target.value)} required placeholder="bol, VVV, Bijenkorf" />
      </div>
      <EuroField label="Saldo" value={balance} onChange={setBalance} nullable />
      <div className="field">
        <label htmlFor="c-exp">Geldig tot</label>
        <input id="c-exp" type="date" className="ctl" value={expires} onChange={(e) => setExpires(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="c-l4">Laatste 4 cijfers (optioneel)</label>
        <input id="c-l4" className="ctl" inputMode="numeric" maxLength={4} pattern="\d{4}" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))} />
      </div>
      <div className="field">
        <label htmlFor="c-note">Notitie</label>
        <input id="c-note" className="ctl" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button className="btn" type="submit" disabled={!issuer || balance === null}>
        Opslaan
      </button>
      <span className="label" style={{ flexBasis: '100%' }}>
        Nooit een pincode, volledig kaartnummer of beveiligingscode: die blijven op de kaart.
      </span>
    </form>
  );
}

type Act = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;

function CreditCard({ c, cats, accounts, act }: { c: Credit; cats: string[]; accounts: { id: string; name: string }[]; act: Act }) {
  const [mode, setMode] = useState<'none' | 'spend' | 'topup'>('none');
  const [amount, setAmount] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [from, setFrom] = useState('');
  const soon = c.daysLeft !== null && c.daysLeft <= 30 && c.balanceCents > 0;
  return (
    <article className="card" style={{ gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <div className="zi-veld">
          <h2>{c.issuer}</h2>
          <span className="label">
            {c.last4 ? `…${c.last4} · ` : ''}
            {c.expires ? `geldig tot ${shortDate(c.expires)}` : 'geen vervaldatum'}
            {c.note ? ` · ${c.note}` : ''}
          </span>
        </div>
        {soon && <span className="st w">Verloopt over {c.daysLeft} d</span>}
      </div>
      <span className="num" style={{ fontSize: 26, fontWeight: 700, color: 'var(--nacht)' }}>{formatCents(c.balanceCents)}</span>
      {mode === 'none' ? (
        <div className="row-actions">
          <button className="btn sm" type="button" onClick={() => setMode('spend')} disabled={c.balanceCents <= 0}>
            Besteding
          </button>
          <button className="btn ghost sm" type="button" onClick={() => setMode('topup')}>
            Opwaarderen
          </button>
          <button className="btn link" type="button" onClick={() => act(() => put(`/api/hb/credits/${c.accountId}`, { closed: true }), 'Tegoed afgesloten.')}>
            Afsluiten
          </button>
        </div>
      ) : (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = mode === 'spend'
              ? await act(() => post(`/api/hb/credits/${c.accountId}/spend`, { amount, description, category: category || null }), 'Besteding geboekt.')
              : await act(() => post(`/api/hb/credits/${c.accountId}/topup`, { amount, fromAccountId: from || null }), 'Opgewaardeerd.');
            if (ok) setMode('none');
          }}
        >
          <EuroField label="Bedrag" value={amount} onChange={setAmount} nullable />
          {mode === 'spend' ? (
            <>
              <div className="field">
                <label htmlFor={`d-${c.accountId}`}>Omschrijving</label>
                <input id={`d-${c.accountId}`} className="ctl" value={description} onChange={(e) => setDescription(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor={`k-${c.accountId}`}>Categorie</label>
                <select id={`k-${c.accountId}`} className="ctl" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Geen</option>
                  {cats.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor={`f-${c.accountId}`}>Betaald van</label>
              <select id={`f-${c.accountId}`} className="ctl" value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Gekregen (geen betaling)</option>
                {accounts.filter((a) => a.id !== c.accountId).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button className="btn" type="submit" disabled={!amount}>
            Boeken
          </button>
          <button className="btn link" type="button" onClick={() => setMode('none')}>
            Annuleren
          </button>
        </form>
      )}
    </article>
  );
}

function CashCard({ v, cats, act }: { v: CashView | undefined; cats: string[]; act: Act }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [counted, setCounted] = useState<number | null>(null);
  const [start, setStart] = useState<number | null>(0);
  if (!v) return <div className="spinner">Laden…</div>;
  if (!v.account) {
    return (
      <section className="card inline-form">
        <p style={{ flexBasis: '100%' }}>Nog geen kas. Maak een kasrekening om contante uitgaven bij te houden; een opname bij de geldautomaat wordt dan een overboeking naar de kas.</p>
        <EuroField label="Contant geld nu" value={start} onChange={setStart} />
        <button className="btn" type="button" onClick={() => act(() => post('/api/hb/cash', { start: start ?? 0 }), 'Kas aangemaakt.')}>
          Kas aanmaken
        </button>
      </section>
    );
  }
  return (
    <>
      <section className="card" style={{ gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
          <span className="label">{v.account.name}</span>
          <span className="bignum">{formatCents(v.account.balanceCents)}</span>
        </div>
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => post('/api/hb/cash/expense', { amount, description, category: category || null }), 'Contante uitgave geboekt.')) {
              setAmount(null);
              setDescription('');
            }
          }}
        >
          <EuroField label="Contante uitgave" value={amount} onChange={setAmount} nullable />
          <div className="field">
            <label htmlFor="cash-d">Omschrijving</label>
            <input id="cash-d" className="ctl" value={description} onChange={(e) => setDescription(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="cash-k">Categorie</label>
            <select id="cash-k" className="ctl" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Geen</option>
              {cats.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          <button className="btn" type="submit" disabled={!amount || !description}>
            Boeken
          </button>
        </form>
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await act(() => post('/api/hb/cash/count', { counted: counted ?? 0 }), 'Kas geteld; een verschil is geboekt als kasverschil.');
          }}
        >
          <EuroField label="Kas geteld" value={counted} onChange={setCounted} nullable hint="Het verschil met het saldo wordt een boeking “Kasverschil”." />
          <button className="btn ghost" type="submit" disabled={counted === null}>
            Tellen
          </button>
        </form>
      </section>
      {v.atm.length > 0 && (
        <section className="card" style={{ padding: 0, gap: 0 }}>
          <h2 style={{ padding: '18px 20px 6px' }}>Opnames bij de geldautomaat</h2>
          <p className="label" style={{ padding: '0 20px 10px' }}>
            Een opname is geen uitgave: het geld staat daarna in je kas. Zet hem om naar een overboeking.
          </p>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Omschrijving</th>
                  <th>Rekening</th>
                  <th className="r">Bedrag</th>
                  <th>
                    <span className="sr-only">Actie</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {v.atm.map((t) => (
                  <tr key={t.journalId}>
                    <td className="num">{shortDate(t.date)}</td>
                    <td>{t.description}</td>
                    <td>{t.account}</td>
                    <td className="r num">{formatSigned(t.cents, 'withdrawal')}</td>
                    <td>
                      <button className="btn sm" type="button" onClick={() => act(() => post('/api/hb/cash/from-atm', { groupId: t.groupId, journalId: t.journalId }), 'Opname staat nu als overboeking naar de kas.')}>
                        Naar kas
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
