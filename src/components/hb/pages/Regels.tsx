import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Notice, PageHead } from '../components/Shell';
import { api, errorText, get, post, put } from '../lib/api';
import { shortDate, useMeta } from '../lib/hooks';
import { formatSigned } from '../lib/money';

interface FfTrigger {
  type: string;
  value: string;
  prohibited?: boolean;
  active?: boolean;
}
interface FfAction {
  type: string;
  value: string | null;
  active?: boolean;
}
interface Rule {
  id: string;
  groupId: string;
  title: string;
  active: boolean;
  strict: boolean;
  stopProcessing: boolean;
  trigger: string;
  triggers: FfTrigger[];
  actions: FfAction[];
  hitsThisMonth: number | null;
}
interface RulesResponse {
  appGroupId: string | null;
  groups: { id: string; title: string; active: boolean }[];
  rules: Rule[];
}
interface TestResult {
  count: number;
  changes: number;
  evaluable: boolean;
  unknown: string[];
  examples: { date: string; counterparty: string | null; description: string; cents: number; category: string | null; newCategory: string | null }[];
}

// ---- mapping between Firefly triggers/actions and the simple editor rows ----------------

type Field = 'tegenpartij' | 'iban' | 'omschrijving' | 'bedrag' | 'soort' | 'firefly';
type Op = 'is' | 'bevat' | 'begint' | 'meer' | 'minder' | 'precies';
interface Cond {
  field: Field;
  op: Op;
  value: string;
  not: boolean;
  /** Original Firefly trigger for rows the editor does not know (kept unchanged). */
  raw?: FfTrigger;
}
type ActKind = 'set_category' | 'add_tag' | 'set_budget' | 'set_description' | 'firefly';
interface Act {
  kind: ActKind;
  value: string;
  raw?: FfAction;
}

const FIELD_LABEL: Record<Field, string> = {
  tegenpartij: 'Tegenpartij',
  iban: 'Tegenrekeningnummer (IBAN)',
  omschrijving: 'Omschrijving',
  bedrag: 'Bedrag',
  soort: 'Soort transactie',
  firefly: 'Overig (Firefly)',
};
const OPS: Record<Field, Op[]> = {
  tegenpartij: ['is', 'bevat', 'begint'],
  iban: ['is'],
  omschrijving: ['is', 'bevat', 'begint'],
  bedrag: ['meer', 'minder', 'precies'],
  soort: ['is'],
  firefly: ['is'],
};
const OP_LABEL: Record<Op, string> = { is: 'is', bevat: 'bevat', begint: 'begint met', meer: 'groter dan', minder: 'kleiner dan', precies: 'precies' };
const TYPE_LABEL: Record<string, string> = { withdrawal: 'Uitgave', deposit: 'Inkomst', transfer: 'Overschrijving' };
const ACT_LABEL: Record<ActKind, string> = { set_category: 'Zet categorie', add_tag: 'Voeg tag toe', set_budget: 'Zet budget', set_description: 'Wijzig omschrijving', firefly: 'Overig (Firefly)' };

function fromTrigger(t: FfTrigger): Cond {
  const not = Boolean(t.prohibited);
  const m = /^(?:(destination|source)_)?account_(is|contains|starts)$/.exec(t.type);
  if (m) return { field: 'tegenpartij', op: m[2] === 'contains' ? 'bevat' : m[2] === 'starts' ? 'begint' : 'is', value: t.value, not };
  if (/^(?:(destination|source)_)?account_nr_is$/.test(t.type)) return { field: 'iban', op: 'is', value: t.value, not };
  const d = /^description_(is|contains|starts)$/.exec(t.type);
  if (d) return { field: 'omschrijving', op: d[1] === 'contains' ? 'bevat' : d[1] === 'starts' ? 'begint' : 'is', value: t.value, not };
  const a = /^amount_(more|less|exactly)$/.exec(t.type);
  if (a) return { field: 'bedrag', op: a[1] === 'more' ? 'meer' : a[1] === 'less' ? 'minder' : 'precies', value: t.value, not };
  if (t.type === 'transaction_type') return { field: 'soort', op: 'is', value: t.value.toLowerCase(), not };
  return { field: 'firefly', op: 'is', value: `${t.type}: ${t.value}`, not, raw: t };
}

function toTriggers(conds: Cond[]): FfTrigger[] {
  const kind = conds.find((c) => c.field === 'soort' && !c.not)?.value;
  const side = kind === 'withdrawal' ? 'destination_' : kind === 'deposit' ? 'source_' : '';
  return conds.map((c) => {
    if (c.raw) return c.raw;
    const prohibited = c.not;
    switch (c.field) {
      case 'tegenpartij': {
        // Firefly has no "account_starts"; without a transaction type that falls back to "contains".
        const op = c.op === 'bevat' ? 'contains' : c.op === 'begint' ? (side ? 'starts' : 'contains') : 'is';
        return { type: `${side}account_${op}`, value: c.value.trim(), prohibited };
      }
      case 'iban':
        return { type: `${side}account_nr_is`, value: c.value.replace(/\s+/g, '').toUpperCase(), prohibited };
      case 'omschrijving':
        return { type: `description_${c.op === 'bevat' ? 'contains' : c.op === 'begint' ? 'starts' : 'is'}`, value: c.value.trim(), prohibited };
      case 'bedrag':
        return { type: `amount_${c.op === 'meer' ? 'more' : c.op === 'minder' ? 'less' : 'exactly'}`, value: c.value.replace(',', '.').trim(), prohibited };
      case 'soort':
        return { type: 'transaction_type', value: c.value, prohibited };
      default:
        return { type: 'description_contains', value: c.value, prohibited };
    }
  });
}

function fromAction(a: FfAction): Act {
  if (a.type === 'set_category' || a.type === 'add_tag' || a.type === 'set_budget' || a.type === 'set_description') return { kind: a.type, value: a.value ?? '' };
  return { kind: 'firefly', value: `${a.type}${a.value ? `: ${a.value}` : ''}`, raw: a };
}
const toActions = (acts: Act[]): FfAction[] => acts.map((a) => a.raw ?? { type: a.kind, value: a.value.trim() });

function summary(r: { triggers: FfTrigger[]; actions: FfAction[]; strict: boolean }): string {
  const conds = r.triggers.map(fromTrigger).filter((c) => c.field !== 'soort');
  const when = conds
    .map((c) => (c.field === 'firefly' ? c.value : `${FIELD_LABEL[c.field]}${c.not ? ' niet' : ''} ${OP_LABEL[c.op]} “${c.value}”`))
    .join(r.strict ? ' en ' : ' of ');
  const then = r.actions
    .map(fromAction)
    .map((a) => (a.kind === 'set_category' ? a.value : a.kind === 'add_tag' ? `+ ${a.value}` : a.kind === 'set_budget' ? `budget ${a.value}` : a.value))
    .join(', ');
  return `${when || 'Elke transactie'} → ${then}`;
}

interface Draft {
  id: string | null;
  title: string;
  strict: boolean;
  stopProcessing: boolean;
  active: boolean;
  groupId: string | null;
  conds: Cond[];
  acts: Act[];
}

const emptyDraft = (): Draft => ({
  id: null,
  title: '',
  strict: true,
  stopProcessing: false,
  active: true,
  groupId: null,
  conds: [{ field: 'tegenpartij', op: 'bevat', value: '', not: false }],
  acts: [{ kind: 'set_category', value: '' }],
});

const draftOf = (r: Rule): Draft => ({
  id: r.id,
  title: r.title,
  strict: r.strict,
  stopProcessing: r.stopProcessing,
  active: r.active,
  groupId: r.groupId,
  conds: r.triggers.map(fromTrigger),
  acts: r.actions.map(fromAction),
});

export function Regels() {
  const qc = useQueryClient();
  const meta = useMeta();
  const rulesQ = useQuery({ queryKey: ['rules'], queryFn: () => get<RulesResponse>('/api/hb/rules') });
  const budgetsQ = useQuery({ queryKey: ['budgets', 'names'], queryFn: () => get<{ budgets: { name: string }[] }>('/api/hb/budgets'), staleTime: 5 * 60_000 });
  const [search, setSearch] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const rules = rulesQ.data?.rules ?? [];
  const filtered = rules.filter((r) => !search.trim() || `${r.title} ${summary(r)}`.toLowerCase().includes(search.trim().toLowerCase()));
  const groups = (rulesQ.data?.groups ?? []).map((g) => ({ ...g, rules: filtered.filter((r) => r.groupId === g.id) })).filter((g) => g.rules.length);

  useEffect(() => {
    if (draft || !rules.length) return;
    const first = rules[0]!;
    setSelId(first.id);
    setDraft(draftOf(first));
  }, [rules, draft]);

  const pick = (r: Rule) => {
    setSelId(r.id);
    setDraft(draftOf(r));
    setError(null);
    setMsg(null);
  };

  const refresh = () => qc.invalidateQueries({ queryKey: ['rules'] });

  const toggle = async (r: Rule) => {
    try {
      await api(`/api/hb/rules/${r.id}`, { method: 'PATCH', body: { active: !r.active } });
      await refresh();
      if (draft?.id === r.id) setDraft({ ...draft, active: !r.active });
    } catch (err) {
      setError(errorText(err));
    }
  };

  const save = async () => {
    if (!draft) return;
    setError(null);
    setMsg(null);
    const conds = draft.conds.filter((c) => c.raw || c.value.trim());
    const acts = draft.acts.filter((a) => a.raw || a.value.trim());
    if (!draft.title.trim()) return setError('Geef de regel een naam.');
    if (!conds.length || !acts.length) return setError('Een regel heeft minstens één voorwaarde en één actie nodig.');
    const body = {
      title: draft.title.trim(),
      strict: draft.strict,
      stopProcessing: draft.stopProcessing,
      active: draft.active,
      triggers: toTriggers(conds),
      actions: toActions(acts),
      ...(draft.groupId ? { groupId: draft.groupId } : {}),
    };
    try {
      if (draft.id) {
        await put(`/api/hb/rules/${draft.id}`, body);
        setMsg('Regel opgeslagen.');
      } else {
        const r = await post<{ id: string }>('/api/hb/rules', body);
        setDraft({ ...draft, id: r.id });
        setSelId(r.id);
        setMsg('Regel aangemaakt in de groep Huishoudboekje-app.');
      }
      await refresh();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const remove = async () => {
    if (!draft?.id || !window.confirm(`Regel “${draft.title}” verwijderen? Dit kan niet ongedaan worden.`)) return;
    try {
      await api(`/api/hb/rules/${draft.id}`, { method: 'DELETE' });
      setDraft(null);
      setSelId(null);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <PageHead kicker="Firefly-regels · draaien op elke nieuwe transactie" title="Regels">
        <input className="ctl" type="search" aria-label="Zoek een regel" placeholder="Zoek een regel" style={{ minWidth: 220, width: 'auto' }} value={search} onChange={(e) => setSearch(e.target.value)} />
        <button
          className="btn"
          type="button"
          onClick={() => {
            setSelId(null);
            setDraft(emptyDraft());
            setMsg(null);
            setError(null);
          }}
        >
          + Nieuwe regel
        </button>
      </PageHead>

      {rulesQ.isError && <Notice kind="bad">{errorText(rulesQ.error)}</Notice>}

      <div className="row" style={{ alignItems: 'flex-start' }}>
        <section className="card" style={{ flex: '1 1 360px', padding: 0, gap: 0, overflow: 'hidden' }} aria-label="Regels">
          {rulesQ.isPending && <div className="spinner" style={{ padding: 16 }}>Laden…</div>}
          {rulesQ.data && !rules.length && <div className="empty" style={{ padding: 16 }}>Nog geen regels. Maak er een met “Nieuwe regel” of via “Altijd zo” bij Beoordelen.</div>}
          {groups.map((g) => (
            <div key={g.id}>
              <div className="grp">
                {g.title} · {g.rules.length}
              </div>
              {g.rules.map((r) => (
                <div key={r.id} className={`rr ${r.id === selId ? 'on' : ''} ${r.active ? '' : 'off'}`}>
                  <button type="button" className="pick" onClick={() => pick(r)} aria-current={r.id === selId}>
                    <span className="t">{r.title}</span>
                    <span className="label">{summary(r)}</span>
                  </button>
                  <button type="button" className={`sw ${r.active ? 'on' : ''}`} role="switch" aria-checked={r.active} aria-label={`${r.title} aan of uit`} onClick={() => toggle(r)}>
                    <i />
                  </button>
                  <span className="label num" style={{ gridColumn: '1 / -1' }}>
                    {r.active ? '' : 'Uit · '}
                    {r.hitsThisMonth === null ? 'Telt alleen in Firefly' : `${r.hitsThisMonth} keer deze maand`}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </section>

        {draft && (
          <Editor
            key={draft.id ?? 'new'}
            draft={draft}
            setDraft={setDraft}
            categories={meta.data?.categories ?? []}
            ibTags={meta.data?.ibTags ?? []}
            budgets={(budgetsQ.data?.budgets ?? []).map((b) => b.name)}
            groupTitle={rulesQ.data?.groups.find((g) => g.id === (draft.groupId ?? rulesQ.data?.appGroupId))?.title ?? 'Huishoudboekje-app'}
            onSave={save}
            onDelete={remove}
            error={error}
            msg={msg}
            today={meta.data?.today ?? ''}
          />
        )}
      </div>
    </>
  );
}

function Editor({
  draft,
  setDraft,
  categories,
  ibTags,
  budgets,
  groupTitle,
  onSave,
  onDelete,
  error,
  msg,
  today,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  categories: string[];
  ibTags: string[];
  budgets: string[];
  groupTitle: string;
  onSave: () => void;
  onDelete: () => void;
  error: string | null;
  msg: string | null;
  today: string;
}) {
  const [test, setTest] = useState<TestResult | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [range, setRange] = useState({ start: `${today.slice(0, 8)}01`, end: today });
  const [applyMsg, setApplyMsg] = useState<string | null>(null);
  const qc = useQueryClient();

  const setCond = (i: number, patch: Partial<Cond>) => setDraft({ ...draft, conds: draft.conds.map((c, j) => (j === i ? { ...c, ...patch, raw: patch.field ? undefined : c.raw } : c)) });
  const setAct = (i: number, patch: Partial<Act>) => setDraft({ ...draft, acts: draft.acts.map((a, j) => (j === i ? { ...a, ...patch, raw: patch.kind ? undefined : a.raw } : a)) });
  const tagOptions = useMemo(() => ibTags, [ibTags]);

  const runTest = async () => {
    setTestErr(null);
    try {
      const conds = draft.conds.filter((c) => c.raw || c.value.trim());
      setTest(await post<TestResult>('/api/hb/rules/test', { triggers: toTriggers(conds), actions: toActions(draft.acts.filter((a) => a.raw || a.value.trim())), strict: draft.strict }));
    } catch (err) {
      setTestErr(errorText(err));
    }
  };

  const apply = async () => {
    if (!draft.id) return;
    setApplyMsg(null);
    try {
      await post(`/api/hb/rules/${draft.id}/apply`, range);
      setApplyMsg(`Firefly past de regel toe op ${shortDate(range.start)} t/m ${shortDate(range.end)}. Ververs Transacties over een paar seconden.`);
      await qc.invalidateQueries({ queryKey: ['transactions'] });
    } catch (err) {
      setApplyMsg(errorText(err));
    }
  };

  return (
    <section className="card" style={{ flex: '2 1 520px', gap: 22 }} aria-label="Regel bewerken">
      <div className="field">
        <label htmlFor="rname" className="label" style={{ fontWeight: 400 }}>
          Naam van de regel
        </label>
        <input id="rname" className="ctl" value={draft.title} maxLength={255} placeholder="Bijvoorbeeld: Albert Heijn → Boodschappen" style={{ minHeight: 48, fontSize: 22, fontWeight: 700, color: 'var(--nacht)' }} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="card-head" style={{ alignItems: 'center' }}>
          <h3 style={{ fontSize: 17 }}>Als</h3>
          <select className="ctl" style={{ width: 'auto', minHeight: 40 }} aria-label="Combinatie" value={draft.strict ? 'all' : 'any'} onChange={(e) => setDraft({ ...draft, strict: e.target.value === 'all' })}>
            <option value="all">alle voorwaarden kloppen</option>
            <option value="any">één van de voorwaarden klopt</option>
          </select>
        </div>
        {draft.conds.map((c, i) => (
          <div className="condrow" key={i}>
            <select className="ctl" aria-label="Veld" value={c.field} onChange={(e) => {
              const field = e.target.value as Field;
              setCond(i, { field, op: OPS[field][0]!, value: field === 'soort' ? 'withdrawal' : '' });
            }}>
              {(Object.keys(FIELD_LABEL) as Field[]).filter((f) => f !== 'firefly' || c.field === 'firefly').map((f) => (
                <option key={f} value={f}>
                  {FIELD_LABEL[f]}
                </option>
              ))}
            </select>
            <select className="ctl" aria-label="Vergelijking" value={`${c.not ? 'not-' : ''}${c.op}`} disabled={c.field === 'firefly'} onChange={(e) => {
              const v = e.target.value;
              setCond(i, { not: v.startsWith('not-'), op: v.replace(/^not-/, '') as Op });
            }}>
              {OPS[c.field].map((o) => (
                <option key={o} value={o}>
                  {OP_LABEL[o]}
                </option>
              ))}
              {OPS[c.field].map((o) => (
                <option key={`not-${o}`} value={`not-${o}`}>
                  niet {OP_LABEL[o]}
                </option>
              ))}
            </select>
            {c.field === 'soort' ? (
              <select className="ctl" aria-label="Waarde" value={c.value} onChange={(e) => setCond(i, { value: e.target.value })}>
                {Object.entries(TYPE_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            ) : (
              <input className="ctl num" aria-label="Waarde" value={c.value} disabled={c.field === 'firefly'} inputMode={c.field === 'bedrag' ? 'decimal' : undefined} placeholder={c.field === 'bedrag' ? '0,00' : ''} onChange={(e) => setCond(i, { value: e.target.value })} />
            )}
            <button className="xbtn" type="button" aria-label="Voorwaarde verwijderen" onClick={() => setDraft({ ...draft, conds: draft.conds.filter((_, j) => j !== i) })}>
              ×
            </button>
          </div>
        ))}
        <button className="btn ghost sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setDraft({ ...draft, conds: [...draft.conds, { field: 'omschrijving', op: 'bevat', value: '', not: false }] })}>
          + Voorwaarde
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ fontSize: 17 }}>Dan</h3>
        {draft.acts.map((a, i) => (
          <div className="condrow act" key={i}>
            <select className="ctl" aria-label="Actie" value={a.kind} onChange={(e) => setAct(i, { kind: e.target.value as ActKind, value: '' })}>
              {(Object.keys(ACT_LABEL) as ActKind[]).filter((k) => k !== 'firefly' || a.kind === 'firefly').map((k) => (
                <option key={k} value={k}>
                  {ACT_LABEL[k]}
                </option>
              ))}
            </select>
            {a.kind === 'set_category' ? (
              <select className="ctl" aria-label="Categorie" value={a.value} onChange={(e) => setAct(i, { value: e.target.value })}>
                <option value="">Kies…</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : a.kind === 'set_budget' ? (
              <select className="ctl" aria-label="Budget" value={a.value} onChange={(e) => setAct(i, { value: e.target.value })}>
                <option value="">Kies…</option>
                {budgets.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input className="ctl" aria-label="Waarde" list={a.kind === 'add_tag' ? 'ibtags' : undefined} value={a.value} disabled={a.kind === 'firefly'} onChange={(e) => setAct(i, { value: e.target.value })} />
              </>
            )}
            <button className="xbtn" type="button" aria-label="Actie verwijderen" onClick={() => setDraft({ ...draft, acts: draft.acts.filter((_, j) => j !== i) })}>
              ×
            </button>
          </div>
        ))}
        <datalist id="ibtags">
          {tagOptions.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <button className="btn ghost sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setDraft({ ...draft, acts: [...draft.acts, { kind: 'add_tag', value: '' }] })}>
          + Actie
        </button>
        <label className="check" style={{ fontSize: 14 }}>
          <input type="checkbox" checked={draft.stopProcessing} onChange={(e) => setDraft({ ...draft, stopProcessing: e.target.checked })} />
          Stop met andere regels als deze regel past
        </label>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 18, background: 'var(--parel)', borderRadius: 8 }}>
        <div className="card-head" style={{ alignItems: 'center' }}>
          <h3 style={{ fontSize: 17 }}>Testen</h3>
          <button className="btn ghost sm" type="button" onClick={runTest}>
            Test op bestaande transacties
          </button>
        </div>
        {testErr && <span className="bad">{testErr}</span>}
        {test && (
          <>
            <span style={{ fontSize: 14 }} aria-live="polite">
              {!test.evaluable && `Deze voorwaarden kan alleen Firefly toetsen (${test.unknown.join(', ')}). `}
              <b className="num">{test.count}</b> {test.count === 1 ? 'transactie zou passen' : 'transacties zouden passen'}, {test.changes ? `${test.changes} krijgt een andere categorie` : 'geen ervan wijzigt'}.
            </span>
            {test.examples.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', background: 'var(--wit)', borderRadius: 6 }}>
                {test.examples.map((x, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 14px', borderBottom: '1px solid var(--parel)', fontSize: 14 }}>
                    <span>
                      <span className="label num">{shortDate(x.date)}</span> · {x.counterparty ?? x.description}
                    </span>
                    <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <span className="label">{x.newCategory ? `${x.category ?? 'zonder'} → ${x.newCategory}` : x.category ?? 'zonder categorie'}</span>
                      <span className="num">{formatSigned(x.cents)}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {applyOpen && draft.id && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', padding: 16, border: '1.5px solid var(--nacht)', borderRadius: 8 }}>
          <div className="field">
            <label htmlFor="ap-s">Van</label>
            <input id="ap-s" className="ctl" type="date" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="ap-e">Tot en met</label>
            <input id="ap-e" className="ctl" type="date" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} />
          </div>
          <button className="btn" type="button" onClick={apply}>
            Toepassen
          </button>
          <span className="label" style={{ flexBasis: '100%' }}>
            Firefly voert de opgeslagen regel uit op de bestaande transacties in deze periode. Sla wijzigingen eerst op.
          </span>
          {applyMsg && <span style={{ flexBasis: '100%' }}>{applyMsg}</span>}
        </div>
      )}

      {error && <Notice kind="bad">{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', paddingTop: 16, borderTop: '1px solid var(--parel)' }}>
        <button className="btn" type="button" onClick={onSave}>
          {draft.id ? 'Opslaan' : 'Regel aanmaken'}
        </button>
        {draft.id && (
          <button className="btn ghost" type="button" onClick={() => setApplyOpen((o) => !o)} aria-expanded={applyOpen}>
            Toepassen op periode…
          </button>
        )}
        {draft.id && (
          <button className="btn danger" type="button" onClick={onDelete}>
            Verwijderen
          </button>
        )}
        <span className="label" style={{ marginLeft: 'auto' }}>
          Groep: {groupTitle}
        </span>
      </div>
    </section>
  );
}
