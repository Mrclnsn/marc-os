import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { EuroField, EuroInput } from '../../components/EuroInput';
import { LinesEditor } from '../../components/LinesEditor';
import { Notice } from '../../components/Shell';
import { del, errorText, get, post, put } from '../../lib/api';
import { formatCents, formatEuro } from '../../lib/money';
import type { AccountSoort, AssetKind, AssetSubkind, DocumentsResponse, FireflyAccount, IbReport, InputsResponse, ManualAsset, TaxYearInputs } from '../../lib/types';
import { AangifteHead, useYear } from './common';

/** A manual box 3 line as edited on screen; `id` is undefined until saved. */
interface AssetDraft {
  key: string;
  id?: number;
  kind: AssetKind;
  description: string;
  amount: number;
  sharePct: number;
  note: string | null;
  subkind: AssetSubkind | null;
}

/** As the online aangifte lists possessions and debts; decides vooraf ingevuld or zelf invullen. */
const SUBKIND_LABEL: Record<AssetSubkind, string> = {
  bankrekening: 'Nederlandse bankrekening',
  'buitenlandse-rekening': 'Buitenlandse bankrekening',
  belegging: 'Beleggingen',
  groen: 'Groene beleggingen',
  crypto: 'Crypto',
  contant: 'Contant geld',
  uitgeleend: 'Uitgeleend geld, vorderingen',
  kapitaalverzekering: 'Kapitaalverzekering',
  onroerend: 'Onroerende zaak (niet eigen woning)',
  overig: 'Overige bezitting',
  studieschuld: 'Studieschuld (DUO)',
  consumptief: 'Consumptief krediet',
  'andere-schuld': 'Andere schuld',
};
const SUBKINDS_FOR: Record<AssetKind, AssetSubkind[]> = {
  bank: ['bankrekening', 'buitenlandse-rekening', 'contant'],
  overig: ['belegging', 'groen', 'crypto', 'uitgeleend', 'kapitaalverzekering', 'onroerend', 'overig'],
  schuld: ['studieschuld', 'consumptief', 'andere-schuld'],
  uitsluiten: [],
};

const KIND_LABEL: Record<AssetKind, string> = { bank: 'Banktegoed', overig: 'Overige bezitting', schuld: 'Schuld', uitsluiten: 'Niet in box 3 (lijfrente)' };
let keySeq = 0;
const newKey = () => `n${++keySeq}`;

const fromServer = (a: ManualAsset): AssetDraft => ({
  key: `s${a.id}`,
  id: a.id,
  kind: a.kind,
  description: a.description,
  amount: a.amount_cents / 100,
  sharePct: a.share_pct,
  note: a.note,
  subkind: a.subkind ?? null,
});
const toBody = (a: AssetDraft) => ({ kind: a.kind, description: a.description.trim() || 'Zonder omschrijving', amount: a.amount, sharePct: a.sharePct, note: a.note || null, subkind: a.subkind && SUBKINDS_FOR[a.kind].includes(a.subkind) ? a.subkind : null });

/** Lines need a description for the backend; fill in an empty one rather than refusing to save. */
function sanitize(i: TaxYearInputs): TaxYearInputs {
  const fix = <T extends { omschrijving: string }>(ls: T[]) => ls.map((l) => ({ ...l, omschrijving: l.omschrijving.trim() || 'Zonder omschrijving' }));
  return {
    ...i,
    inkomen: { ...i.inkomen, loon: fix(i.inkomen.loon), overig: fix(i.inkomen.overig), overigeWerkzaamheden: fix(i.inkomen.overigeWerkzaamheden ?? []) },
    kinderen: (i.kinderen ?? []).filter((k) => k.geboortedatum).map((k) => ({ ...k, naam: k.naam.trim() || 'Kind' })),
    giften: { ...i.giften, extraEenmalig: fix(i.giften.extraEenmalig) },
    zorgkosten: { ...i.zorgkosten, extra: fix(i.zorgkosten.extra) },
    onderneming: { ...i.onderneming, correcties: { ...i.onderneming.correcties, overige: fix(i.onderneming.correcties.overige) } },
  };
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Invoer() {
  const year = useYear();
  // A fresh component per year, so no draft leaks from one year into another.
  return <InvoerYear key={year} year={year} />;
}

function InvoerYear({ year }: { year: number }) {
  const qc = useQueryClient();
  const inputsQ = useQuery({ queryKey: ['ib-inputs', year], queryFn: () => get<InputsResponse>(`/api/hb/ib/${year}/inputs`) });
  const assetsQ = useQuery({ queryKey: ['ib-assets', year], queryFn: () => get<{ assets: ManualAsset[] }>(`/api/hb/ib/${year}/assets`) });
  const docsQ = useQuery({ queryKey: ['ib-documents', year], queryFn: () => get<DocumentsResponse>(`/api/hb/ib/${year}/documents`) });
  const docs = (fields: string[]) => <DocLink year={year} fields={fields} perField={docsQ.data?.perField} />;

  const [draft, setDraft] = useState<TaxYearInputs | null>(null);
  const [assets, setAssets] = useState<AssetDraft[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // (Re)load the draft when the year changes or after saving.
  useEffect(() => {
    if (inputsQ.data && !dirty) {
      setDraft(inputsQ.data.inputs);
      setSavedAt(inputsQ.data.updatedAt);
    }
  }, [inputsQ.data, dirty]);
  useEffect(() => {
    if (assetsQ.data && !dirty) setAssets(assetsQ.data.assets.map(fromServer));
  }, [assetsQ.data, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Links like /aangifte/2025/invoer#woning: scroll to the part once it is on screen.
  const { hash } = useLocation();
  const loaded = draft !== null && assets !== null;
  useEffect(() => {
    if (loaded && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [loaded, hash]);

  // Live preview of the calculation with what is on screen (nothing is stored).
  const previewBody = useMemo(() => (draft && assets ? { inputs: sanitize(draft), assets: assets.map(toBody) } : null), [draft, assets]);
  const debounced = useDebounced(previewBody, 350);
  const preview = useQuery({
    queryKey: ['ib-preview', year, debounced],
    queryFn: () => post<IbReport>(`/api/hb/ib/${year}/calculate`, debounced),
    enabled: debounced !== null,
    placeholderData: (prev) => prev,
    staleTime: 0,
  });
  const r = preview.data;

  const update = (fn: (d: TaxYearInputs) => TaxYearInputs) => {
    setDraft((d) => (d ? fn(d) : d));
    setDirty(true);
  };
  const updateAssets = (fn: (a: AssetDraft[]) => AssetDraft[]) => {
    setAssets((a) => (a ? fn(a) : a));
    setDirty(true);
  };

  const save = async () => {
    if (!draft || !assets) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await put<{ inputs: TaxYearInputs }>(`/api/hb/ib/${year}/inputs`, sanitize(draft));
      // Sync the manual assets: delete removed rows, update changed ones, create new ones.
      const server = assetsQ.data?.assets ?? [];
      const keep = new Set(assets.filter((a) => a.id).map((a) => a.id));
      for (const s of server) if (!keep.has(s.id)) await del(`/api/hb/ib/assets/${s.id}`);
      for (const a of assets) {
        if (a.id) {
          const s = server.find((x) => x.id === a.id);
          const changed = !s || JSON.stringify(toBody(fromServer(s))) !== JSON.stringify(toBody(a));
          if (changed) await put(`/api/hb/ib/assets/${a.id}`, toBody(a));
        } else {
          await post(`/api/hb/ib/${year}/assets`, toBody(a));
        }
      }
      setDraft(res.inputs);
      // Refetch first, then leave edit mode, so the screen switches straight to the stored state.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['ib-inputs', year] }),
        qc.invalidateQueries({ queryKey: ['ib-assets', year] }),
        qc.invalidateQueries({ queryKey: ['ib-report', year] }),
        qc.invalidateQueries({ queryKey: ['ib-years'] }),
      ]);
      setDirty(false);
    } catch (err) {
      setSaveError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const confirmLeave = () => !dirty || window.confirm('Er zijn niet-opgeslagen wijzigingen. Toch weggaan?');

  if (inputsQ.isError || assetsQ.isError) {
    return (
      <>
        <AangifteHead year={year} tab="invoer" />
        <Notice kind="bad">{errorText(inputsQ.error ?? assetsQ.error)}</Notice>
      </>
    );
  }
  if (!draft || !assets) {
    return (
      <>
        <AangifteHead year={year} tab="invoer" />
        <div className="spinner">Laden…</div>
      </>
    );
  }

  const d = draft;
  const fireflyPart = r?.coverage ? `Het huishoudboekje dekt ${r.coverageComplete ? `heel ${year}` : `${nlDate(r.coverage.from)} t/m ${nlDate(r.coverage.to)}`}.` : null;

  // Progress per part (for the step list on the left).
  const steps = [
    { id: 'algemeen', label: 'Algemeen', done: d.drempelinkomen !== null },
    { id: 'inkomen', label: 'Inkomen', done: (d.onderneming.correcties.commercieleWinst !== null || d.onderneming.winst !== null || d.inkomen.winstUitOnderneming !== null) && d.inkomen.loon.length > 0 },
    { id: 'woning', label: 'Eigen woning', done: !d.eigenWoning.heeftEigenWoning || (d.eigenWoning.wozWaarde !== null && d.eigenWoning.renteJaaropgave !== null) },
    { id: 'box3', label: `Box 3 op 1 januari`, done: assets.length > 0 || Boolean(r?.box3.bronFirefly) },
    { id: 'aftrek', label: 'Giften en zorgkosten', done: d.drempelinkomen !== null },
    { id: 'lijfrente', label: 'Lijfrente', done: !((r?.lijfrente.totaal ?? 0) > 0) || r?.lijfrente.ruimte != null },
    { id: 'dividend', label: 'Dividend', done: !r || !(r.dividend.bruto > 0 && r.dividend.belasting === 0) },
    { id: 'overig', label: 'Overig', done: true },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  const b3 = summarizeAssets(assets);

  return (
    <>
      <AangifteHead year={year} tab="invoer" confirmLeave={confirmLeave} />

      <Notice>
        Stap 2 van 3: vul aan wat niet uit de koppelingen en uploads kwam. Begin bij <Link to={`/aangifte/${year}/voorinvullen`}>Voorinvullen</Link> als je dat nog niet deed; daar
        neem je saldi, werkgevers en de winst uit Moneybird met één klik over.
      </Notice>
      {r && !r.coverage && (
        <Notice>
          Voor {year} staan er geen transacties in het huishoudboekje (start {nlDate(r.ledgerStart)}). Alles op deze pagina komt uit de jaaropgaven en je eigen invoer. Vanaf 2027
          vult de app saldi en aangifteposten zelf in.
        </Notice>
      )}
      {r?.coverage && !r.coverageComplete && (
        <Notice>
          {fireflyPart} Vul de rest van het jaar aan uit de jaaropgaven. Bevestigde posten uit het huishoudboekje staan bij elk onderdeel en tellen vanzelf mee.
        </Notice>
      )}
      {r?.historie && (
        <Notice kind={r.historie.open > 0 ? 'warn' : undefined}>
          Historie uit de oude administratie{r.historie.periode.from && r.historie.periode.to ? ` (${nlDate(r.historie.periode.from)} t/m ${nlDate(r.historie.periode.to)})` : ''}: {r.historie.bevestigd} posten
          bevestigd en meegeteld{r.historie.open > 0 ? `, ${r.historie.open} nog te beoordelen` : ''}. <Link to={`/aangifte/${year}/historie`}>Naar Historie</Link>
        </Notice>
      )}

      <div className="row" style={{ alignItems: 'flex-start' }}>
        <nav className="card stepnav" style={{ flex: '1 1 220px', maxWidth: 280, padding: 16, gap: 8, position: 'sticky', top: 16 }} aria-label="Onderdelen">
          <span className="label" style={{ padding: '0 12px' }}>
            {steps.length} onderdelen · {doneCount} klaar
          </span>
          <div className="steps">
            {steps.map((s, i) => (
              <a key={s.id} href={`#${s.id}`}>
                <span className={`ck ${s.done ? 'done' : 'todo'}`} aria-hidden="true">
                  {s.done ? '✓' : i + 1}
                </span>
                {s.label}
                <span className="sr-only">{s.done ? ' (klaar)' : ' (nog niet klaar)'}</span>
              </a>
            ))}
          </div>
        </nav>

        <div className="stack" style={{ flex: '999 1 520px', minWidth: 0 }}>
          {/* ---- Algemeen ---- */}
          <section className="card" id="algemeen">
            <div className="card-head">
              <h2>Algemeen</h2><span className="pill vraag">Vragen beantwoorden</span>
              <span className="src">Aangifte en jaaropgaven</span>
              {docs(['algemeen.drempelinkomen'])}
            </div>
            <div className="grid2">
              <EuroField
                label="Drempelinkomen"
                nullable
                value={d.drempelinkomen}
                onChange={(v) => update((x) => ({ ...x, drempelinkomen: v }))}
                hint="Verzamelinkomen vóór persoonsgebonden aftrek (samen met je partner). Nodig voor giften en zorgkosten."
              />
              <div className="field">
                <label htmlFor="partner">Fiscaal partner in {year}</label>
                <select
                  id="partner"
                  className="ctl"
                  value={d.fiscalPartner ? 'heel-jaar' : d.partner.soort}
                  onChange={(e) => {
                    const soort = e.target.value as TaxYearInputs['partner']['soort'];
                    update((x) => ({ ...x, fiscalPartner: soort === 'heel-jaar', partner: { ...x.partner, soort } }));
                  }}
                >
                  <option value="geen">Nee</option>
                  <option value="heel-jaar">Ja, het hele jaar</option>
                  <option value="deel">Een deel van het jaar</option>
                </select>
                <span className="label">Echtgenoot, geregistreerd partner, of huisgenoot met wie je bijvoorbeeld een kind of een eigen woning hebt.</span>
              </div>
              {d.partner.soort === 'deel' && !d.fiscalPartner && (
                <>
                  <div className="field">
                    <label htmlFor="p-van">Partner vanaf</label>
                    <input id="p-van" type="date" className="ctl" value={d.partner.vanaf ?? ''} onChange={(e) => update((x) => ({ ...x, partner: { ...x.partner, vanaf: e.target.value || null } }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="p-tot">Partner tot</label>
                    <input id="p-tot" type="date" className="ctl" value={d.partner.tot ?? ''} onChange={(e) => update((x) => ({ ...x, partner: { ...x.partner, tot: e.target.value || null } }))} />
                  </div>
                </>
              )}
              {(d.fiscalPartner || d.partner.soort !== 'geen') && (
                <>
                  <EuroField label="Inkomen partner box 1 (optioneel)" nullable value={d.partner.inkomen} onChange={(v) => update((x) => ({ ...x, partner: { ...x.partner, inkomen: v } }))} hint="Om de gemeenschappelijke posten gunstig te verdelen" />
                  <div className="field">
                    <label htmlFor="p-verd">Jouw deel van de gemeenschappelijke posten (%)</label>
                    <input id="p-verd" type="number" min={0} max={100} className="ctl amt" value={d.partner.verdelingPct} onChange={(e) => { const v = Number(e.target.value); if (v >= 0 && v <= 100) update((x) => ({ ...x, partner: { ...x.partner, verdelingPct: v } })); }} />
                    <span className="label">Eigen woning, box 3-grondslag en persoonsgebonden aftrek</span>
                  </div>
                </>
              )}
              <div className="field">
                <span className="flabel">Situatie</span>
                <label className="check">
                  <input type="checkbox" checked={d.aowLeeftijd} onChange={(e) => update((x) => ({ ...x, aowLeeftijd: e.target.checked }))} />
                  AOW-leeftijd bereikt op 1 januari
                </label>
              </div>
            </div>
            <Kinderen year={year} kinderen={d.kinderen} onChange={(kinderen) => update((x) => ({ ...x, kinderen }))} />
          </section>

          {/* ---- Inkomen ---- */}
          <section className="card" id="inkomen">
            <div className="card-head">
              <h2>Inkomen</h2><span className="pill vooraf">Loon vooraf ingevuld</span><span className="pill zelf">Onderneming en overig zelf invullen</span>
              <span className="src">Jaaropgave en bedrijfsadministratie</span>
              {docs(['inkomen.loon', 'inkomen.winst', 'inkomen.overig'])}
            </div>
            <span className="flabel">Winst uit onderneming (Marc Lonsain Consultancy)</span>
            <MoneybirdFetch
              year={year}
              onTake={(winst, uren) =>
                update((x) => ({ ...x, onderneming: { ...x.onderneming, uren: uren ?? x.onderneming.uren, correcties: { ...x.onderneming.correcties, commercieleWinst: winst } } }))
              }
            />
            <Correcties d={d} r={r} update={update} />
            <div className="grid2">
              {d.onderneming.correcties.commercieleWinst === null ? (
                <EuroField
                  label="Of: fiscale winst direct invullen"
                  nullable
                  allowNegative
                  value={d.onderneming.winst}
                  onChange={(v) => update((x) => ({ ...x, onderneming: { ...x.onderneming, winst: v } }))}
                  hint="Als je de correcties al zelf hebt verwerkt; vóór ondernemersaftrek en MKB-winstvrijstelling"
                />
              ) : (
                <Computed label="Fiscale winst" value={r?.onderneming?.correcties ? formatCents(r.onderneming.correcties.fiscaleWinst) : '…'} hint="Commerciële winst plus de correcties hierboven" />
              )}
              <div className="field">
                <span className="flabel">Aftrek</span>
                <label className="check">
                  <input type="checkbox" checked={d.onderneming.urencriterium} onChange={(e) => update((x) => ({ ...x, onderneming: { ...x.onderneming, urencriterium: e.target.checked } }))} />
                  Urencriterium gehaald (1.225 uur, en meer uren dan in loondienst)
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={d.onderneming.starter}
                    disabled={!d.onderneming.urencriterium}
                    onChange={(e) => update((x) => ({ ...x, onderneming: { ...x.onderneming, starter: e.target.checked } }))}
                  />
                  Startersaftrek (max. 3 keer in de eerste 5 jaar)
                </label>
              </div>
              <div className="field">
                <label htmlFor="uren">Uren aan de onderneming</label>
                <input
                  id="uren"
                  className="ctl amt"
                  type="number"
                  min={0}
                  max={8784}
                  placeholder="Uit de urenregistratie"
                  value={d.onderneming.uren ?? ''}
                  onChange={(e) => {
                    const v = e.target.value === '' ? null : Math.round(Number(e.target.value));
                    if (v === null || (v >= 0 && v <= 8784)) update((x) => ({ ...x, onderneming: { ...x.onderneming, uren: v } }));
                  }}
                />
                <span className="label">Ter onderbouwing van het urencriterium</span>
              </div>
              <Computed
                label="Ondernemersaftrek"
                value={r?.onderneming ? formatCents(r.onderneming.ondernemersaftrek) : '—'}
                hint={r?.onderneming ? `Zelfstandigenaftrek ${formatCents(r.onderneming.zelfstandigenaftrek)}${r.onderneming.startersaftrek ? `, startersaftrek ${formatCents(r.onderneming.startersaftrek)}` : ''}` : undefined}
              />
              <Computed label="MKB-winstvrijstelling" value={r?.onderneming ? formatCents(r.onderneming.mkbWinstvrijstelling) : '—'} hint="12,7% van de winst na ondernemersaftrek" />
              <Computed label="Belastbare winst uit onderneming" value={r?.inkomen.winstUitOnderneming != null ? formatCents(r.inkomen.winstUitOnderneming) : '—'} />
              {d.onderneming.winst === null && d.onderneming.correcties.commercieleWinst === null && (
                <EuroField
                  label="Of: belastbare winst direct invullen"
                  nullable
                  allowNegative
                  value={d.inkomen.winstUitOnderneming}
                  onChange={(v) => update((x) => ({ ...x, inkomen: { ...x.inkomen, winstUitOnderneming: v } }))}
                  hint="Alleen als je de aftrekposten zelf al hebt uitgerekend"
                />
              )}
              <div className="field">
                <span className="flabel">Totaal bekend inkomen box 1</span>
                <div className="ctl readonly num">{r ? formatCents(r.inkomen.totaalBekend) : '…'}</div>
                <span className="label">Ter informatie; de app rekent geen schijven of heffingskortingen.</span>
              </div>
            </div>
            <div className="field">
              <span className="flabel">Loon en uitkeringen</span>
              <LinesEditor
                lines={d.inkomen.loon}
                onChange={(loon) => update((x) => ({ ...x, inkomen: { ...x.inkomen, loon } }))}
                make={() => ({ omschrijving: '', bedrag: 0, loonheffing: 0 })}
                addLabel="Jaaropgave loon of uitkering"
                placeholder="Werkgever of uitkeringsinstantie"
                extra={{ key: 'loonheffing', label: 'Loonheffing' }}
              />
            </div>
            <div className="field">
              <span className="flabel">Overig inkomen box 1</span>
              <LinesEditor
                lines={d.inkomen.overig}
                onChange={(overig) => update((x) => ({ ...x, inkomen: { ...x.inkomen, overig } }))}
                make={() => ({ omschrijving: '', bedrag: 0 })}
                addLabel="Overig inkomen"
                placeholder="Bijvoorbeeld een buitenlands inkomen"
              />
            </div>
            <OverigeWerkzaamheden lines={d.inkomen.overigeWerkzaamheden} onChange={(overigeWerkzaamheden) => update((x) => ({ ...x, inkomen: { ...x.inkomen, overigeWerkzaamheden } }))} />
            <div className="grid2">
              <EuroField label="Ontvangen partneralimentatie" value={d.inkomen.alimentatieOntvangen} onChange={(v) => update((x) => ({ ...x, inkomen: { ...x.inkomen, alimentatieOntvangen: v ?? 0 } }))} hint="Geen kinderalimentatie" />
            </div>
          </section>

          {/* ---- Eigen woning ---- */}
          <section className="card" id="woning">
            <div className="card-head">
              <h2>Eigen woning</h2><span className="pill vooraf">WOZ en rente vooraf ingevuld — ter controle</span>
              <span className="src">WOZ-beschikking en jaaropgave hypotheek</span>
              {docs(['woning.woz', 'woning.rente', 'woning.overig'])}
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={d.eigenWoning.heeftEigenWoning}
                onChange={(e) => update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, heeftEigenWoning: e.target.checked } }))}
              />
              Eigen woning als hoofdverblijf in {year}
            </label>
            {d.eigenWoning.heeftEigenWoning && (
              <div className="grid2">
                <EuroField
                  label={`WOZ-waarde (peildatum 1-1-${year - 1})`}
                  nullable
                  value={d.eigenWoning.wozWaarde}
                  onChange={(v) => update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, wozWaarde: v } }))}
                />
                <EuroField
                  label="Betaalde hypotheekrente"
                  nullable
                  value={d.eigenWoning.renteJaaropgave}
                  onChange={(v) => update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, renteJaaropgave: v } }))}
                  hint={
                    r?.eigenWoning && r.eigenWoning.renteFirefly
                      ? `Uit het huishoudboekje: ${formatCents(r.eigenWoning.renteFirefly)}. Leeg = dat bedrag.`
                      : 'Van de jaaropgave van de geldverstrekker'
                  }
                />
                <EuroField
                  label="Overige aftrekbare kosten"
                  value={d.eigenWoning.overigeKosten}
                  onChange={(v) => update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, overigeKosten: v ?? 0 } }))}
                  hint="Bijvoorbeeld erfpacht"
                />
                <EuroField
                  label="Financieringskosten (jaar van afsluiten)"
                  value={d.eigenWoning.financieringskosten}
                  onChange={(v) => update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, financieringskosten: v ?? 0 } }))}
                  hint="Advies- en bemiddelingskosten, taxatie, notaris hypotheekakte, NHG"
                />
                <div className="field">
                  <label htmlFor="eig">Eigendomsdeel (%)</label>
                  <input id="eig" type="number" min={1} max={100} className="ctl amt" value={d.eigenWoning.eigendomPct} onChange={(e) => { const v = Number(e.target.value); if (v > 0 && v <= 100) update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, eigendomPct: v } })); }} />
                  <span className="label">Het forfait telt naar jouw deel</span>
                </div>
                <DaysField value={d.eigenWoning.dagen} onChange={(v) => update((x) => ({ ...x, eigenWoning: { ...x.eigenWoning, dagen: v } }))} />
                <Computed label="Eigenwoningforfait" value={r?.eigenWoning?.forfait != null ? formatCents(r.eigenWoning.forfait) : '—'} hint={`Berekend uit de WOZ-waarde en de parameters ${year}`} />
                <Computed
                  label="Saldo eigen woning"
                  value={r?.eigenWoning?.saldoEuro != null ? formatEuro(r.eigenWoning.saldoEuro) : '—'}
                  hint={r?.eigenWoning?.hillenAftrek ? `Na Hillen-aftrek van ${formatCents(r.eigenWoning.hillenAftrek)}` : 'Negatief is aftrek'}
                />
              </div>
            )}
          </section>

          {/* ---- Box 3 ---- */}
          <section className="card outlined" id="box3">
            <div className="card-head">
              <h2>Box 3: bezittingen en schulden op 1 januari {year}</h2>
              <span className="src">{r?.box3.bronFirefly ? 'Huishoudboekje en handmatig' : 'Jaaropgaven banken'}</span>
              {docs(['box3.bank', 'box3.overig', 'box3.schuld'])}
            </div>
            {r?.box3.bronFirefly && <FireflyAccounts year={year} draft={d} update={update} />}
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Bezitting of schuld</th>
                    <th scope="col">Soort</th>
                    <th scope="col" className="r">
                      Aandeel
                    </th>
                    <th scope="col" className="r">
                      Waarde 1 jan
                    </th>
                    <th scope="col">
                      <span className="sr-only">Acties</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {assets.length === 0 && (
                    <tr>
                      <td colSpan={5} className="empty">
                        Nog niets ingevoerd. Voeg per rekening het saldo op 1 januari toe, uit de jaaropgave van de bank.
                      </td>
                    </tr>
                  )}
                  {assets.map((a) => (
                    <AssetRow
                      key={a.key}
                      a={a}
                      onChange={(patch) => updateAssets((all) => all.map((x) => (x.key === a.key ? { ...x, ...patch } : x)))}
                      onDelete={() => updateAssets((all) => all.filter((x) => x.key !== a.key))}
                    />
                  ))}
                  {assets.length > 0 && (
                    <>
                      <tr className="sub">
                        <td colSpan={3}>Banktegoeden</td>
                        <td className="r num">{formatCents(b3.bank)}</td>
                        <td />
                      </tr>
                      {b3.overig !== 0 && (
                        <tr className="sub">
                          <td colSpan={3}>Overige bezittingen</td>
                          <td className="r num">{formatCents(b3.overig)}</td>
                          <td />
                        </tr>
                      )}
                      {b3.schuld !== 0 && (
                        <tr className="sub">
                          <td colSpan={3}>Schulden</td>
                          <td className="r num">{formatCents(b3.schuld)}</td>
                          <td />
                        </tr>
                      )}
                      {b3.uitsluiten !== 0 && (
                        <tr className="sub">
                          <td colSpan={3}>Niet in box 3 (telt niet mee)</td>
                          <td className="r num">{formatCents(b3.uitsluiten)}</td>
                          <td />
                        </tr>
                      )}
                    </>
                  )}
                  {r && (
                    <tr className="tot">
                      <td colSpan={3}>Rendementsgrondslag (bezittingen min aftrekbare schulden)</td>
                      <td className="r num">{formatEuro(r.box3.rendementsgrondslagEuro)}</td>
                      <td />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <button type="button" className="btn ghost sm" onClick={() => updateAssets((a) => [...a, { key: newKey(), kind: 'bank', description: '', amount: 0, sharePct: 100, note: null, subkind: null }])}>
                + Banktegoed
              </button>
              <button type="button" className="btn ghost sm" onClick={() => updateAssets((a) => [...a, { key: newKey(), kind: 'overig', description: '', amount: 0, sharePct: 100, note: null, subkind: null }])}>
                + Overige bezitting
              </button>
              <button type="button" className="btn ghost sm" onClick={() => updateAssets((a) => [...a, { key: newKey(), kind: 'schuld', description: '', amount: 0, sharePct: 100, note: null, subkind: null }])}>
                + Schuld
              </button>
              <button type="button" className="btn ghost sm" onClick={() => updateAssets((a) => [...a, { key: newKey(), kind: 'uitsluiten', description: '', amount: 0, sharePct: 100, note: null, subkind: null }])}>
                + Lijfrente (niet in box 3)
              </button>
              <span className="label">
                Bij een gezamenlijke rekening vul je het aandeel in procenten in. De eigenwoningschuld hoort niet in box 3. Beleggingen: de waarde op 1 januari uit het jaaroverzicht van
                de broker, als overige bezitting.
              </span>
            </div>
            {r && (
              <div className="grid2">
                <Computed label="Grondslag sparen en beleggen" value={formatEuro(r.box3.grondslagEuro)} />
                <Computed label="Voordeel uit sparen en beleggen" value={formatEuro(r.box3.voordeelEuro)} />
                <Computed label="Belasting box 3" value={formatEuro(r.box3.belastingEuro)} />
              </div>
            )}
          </section>

          {/* ---- Giften en zorgkosten ---- */}
          <section className="card" id="aftrek">
            <div className="card-head">
              <h2>Giften en zorgkosten</h2><span className="pill zelf">Zelf invullen</span>
              <span className="src calc">
                {r?.coverageComplete ? 'Uit het huishoudboekje en handmatig' : r?.historie ? 'Huishoudboekje, historie en handmatig' : `Huishoudboekje vanaf ${r ? nlDate(r.ledgerStart) : '…'}, de rest handmatig`}
              </span>
              {docs(['giften', 'zorgkosten'])}
            </div>
            <div className="grid2">
              <EuroField
                label="Periodieke giften"
                value={d.giften.periodiek}
                onChange={(v) => update((x) => ({ ...x, giften: { ...x.giften, periodiek: v ?? 0 } }))}
                hint="Met schriftelijke overeenkomst voor minstens 5 jaar; volledig aftrekbaar"
              />
              <Computed label="Eenmalige giften uit het huishoudboekje" value={r ? formatCents(r.giften.eenmaligFirefly) : '…'} hint={histHint(r, 'ib-gift')} />
            </div>
            <div className="field">
              <span className="flabel">Eenmalige giften (handmatig erbij)</span>
              <LinesEditor
                lines={d.giften.extraEenmalig}
                onChange={(extraEenmalig) => update((x) => ({ ...x, giften: { ...x.giften, extraEenmalig } }))}
                make={() => ({ omschrijving: '', bedrag: 0 })}
                addLabel="Gift"
                placeholder="ANBI en datum"
              />
            </div>
            <div className="grid2">
              <Computed
                label="Giftenaftrek"
                value={r?.giften.aftrekEuro != null ? formatEuro(r.giften.aftrekEuro) : 'Drempelinkomen nodig'}
                hint={r?.giften.drempel != null ? `Drempel ${formatCents(r.giften.drempel)} voor eenmalige giften` : undefined}
              />
            </div>
            <hr style={{ border: 0, borderTop: '1px solid var(--parel)', margin: 0, width: '100%' }} />
            <div className="grid2">
              <Computed label="Zorgkosten uit het huishoudboekje" value={r ? formatCents(r.zorgkosten.firefly) : '…'} hint={histHint(r, 'ib-zorgkosten')} />
              <EuroField
                label="Ontvangen vergoedingen"
                value={d.zorgkosten.vergoed}
                onChange={(v) => update((x) => ({ ...x, zorgkosten: { ...x.zorgkosten, vergoed: v ?? 0 } }))}
                hint="Van de zorgverzekeraar; gaat van het totaal af"
              />
            </div>
            <div className="field">
              <span className="flabel">Specifieke zorgkosten (handmatig erbij)</span>
              <LinesEditor
                lines={d.zorgkosten.extra}
                onChange={(extra) => update((x) => ({ ...x, zorgkosten: { ...x.zorgkosten, extra } }))}
                make={() => ({ omschrijving: '', bedrag: 0 })}
                addLabel="Zorgkosten"
                placeholder="Bijvoorbeeld tandarts (niet vergoed)"
              />
            </div>
            <div className="grid2">
              <Computed
                label="Aftrek specifieke zorgkosten"
                value={r?.zorgkosten.aftrekEuro != null ? formatEuro(r.zorgkosten.aftrekEuro) : 'Drempelinkomen nodig'}
                hint={r?.zorgkosten.drempel != null ? `Drempel ${formatCents(r.zorgkosten.drempel)}; zonder de verhoging van 40%/113%` : undefined}
              />
            </div>
          </section>

          {/* ---- Lijfrente ---- */}
          <section className="card" id="lijfrente">
            <div className="card-head">
              <h2>Lijfrente</h2>
              <span className="src calc">Rekenhulp jaarruimte</span>
              {docs(['lijfrente.premie', 'lijfrente.factorA', 'lijfrente.ruimte'])}
            </div>
            <div className="grid2">
              <Computed label="Premie uit het huishoudboekje" value={r ? formatCents(r.lijfrente.firefly) : '…'} hint={histHint(r, 'ib-lijfrente')} />
              <EuroField
                label="Premie (handmatig erbij)"
                value={d.lijfrente.extra}
                onChange={(v) => update((x) => ({ ...x, lijfrente: { ...x.lijfrente, extra: v ?? 0 } }))}
                hint="Bijvoorbeeld van de jaaropgave van de verzekeraar of de bank"
              />
            </div>
            <span className="flabel">Jaarruimte {year}</span>
            <div className="grid2">
              <EuroField
                label={`Inkomen ${year - 1} voor de premiegrondslag`}
                nullable
                value={d.lijfrente.rekenhulp.inkomenVorigJaar}
                onChange={(v) => update((x) => ({ ...x, lijfrente: { ...x.lijfrente, rekenhulp: { ...x.lijfrente.rekenhulp, inkomenVorigJaar: v } } }))}
                hint={
                  d.lijfrente.rekenhulp.inkomenVorigJaar === null && r?.lijfrente.rekenhulp.inkomenBron === 'vorig jaar'
                    ? `Leeg = uit de invoer van ${year - 1}: ${formatCents(r.lijfrente.rekenhulp.inkomen ?? 0)}`
                    : 'Belastbare winst (na ondernemersaftrek en MKB-winstvrijstelling) + loon + resultaat overige werkzaamheden'
                }
              />
              <EuroField
                label={`Factor A (UPO over ${year - 1})`}
                nullable
                value={d.lijfrente.rekenhulp.factorA}
                onChange={(v) => update((x) => ({ ...x, lijfrente: { ...x.lijfrente, rekenhulp: { ...x.lijfrente.rekenhulp, factorA: v } } }))}
                hint="0 als je geen pensioen opbouwde via een werkgever"
              />
              <EuroField
                label="Onbenutte jaarruimte eerdere jaren"
                value={d.lijfrente.rekenhulp.onbenut}
                onChange={(v) => update((x) => ({ ...x, lijfrente: { ...x.lijfrente, rekenhulp: { ...x.lijfrente.rekenhulp, onbenut: v ?? 0 } } }))}
                hint={r ? `Reserveringsruimte: niet-benutte jaarruimte van de 10 jaren hiervoor, max. ${formatCents(r.lijfrente.rekenhulp.maxReservering)} per jaar` : undefined}
              />
              <Computed
                label="Premiegrondslag"
                value={r?.lijfrente.rekenhulp.premiegrondslag != null ? formatCents(r.lijfrente.rekenhulp.premiegrondslag) : '—'}
                hint="Inkomen (tot de aftoppingsgrens) min de AOW-franchise"
              />
              <Computed
                label="Jaarruimte"
                value={r?.lijfrente.rekenhulp.jaarruimte != null ? formatCents(r.lijfrente.rekenhulp.jaarruimte) : 'Inkomen en factor A nodig'}
                hint="30% van de premiegrondslag min 6,27 × factor A"
              />
              <Computed
                label="Bruikbare reserveringsruimte"
                value={r ? formatCents(r.lijfrente.rekenhulp.reserveringBruikbaar) : '…'}
                hint="Alleen voor premie boven de jaarruimte"
              />
              <EuroField
                label="Of: vast bedrag jaar- + reserveringsruimte"
                nullable
                value={d.lijfrente.ruimte}
                onChange={(v) => update((x) => ({ ...x, lijfrente: { ...x.lijfrente, ruimte: v } }))}
                hint="Uit het Hulpmiddel lijfrentepremie van de Belastingdienst; gaat vóór de rekenhulp"
              />
              <Computed
                label="Aftrekbare lijfrentepremie"
                value={r ? formatEuro(r.lijfrente.aftrekEuro) : '…'}
                hint={
                  r?.lijfrente.rekenhulp.nietBenut
                    ? `Onbenut in ${year}: ${formatCents(r.lijfrente.rekenhulp.nietBenut)} (telt later als reserveringsruimte)`
                    : r?.lijfrente.ruimteBron === 'handmatig'
                      ? 'Begrensd door het vaste bedrag'
                      : undefined
                }
              />
            </div>
            <span className="label">Een lijfrenterekening of -verzekering voeg je bij box 3 toe als "Lijfrente (niet in box 3)": de waarde staat in het overzicht, maar telt niet mee.</span>
          </section>

          {/* ---- Dividend ---- */}
          <section className="card" id="dividend">
            <div className="card-head">
              <h2>Dividend en dividendbelasting</h2>
              <span className="src">Jaaroverzicht broker</span>
              {docs(['dividend'])}
            </div>
            <div className="grid2">
              <Computed label="Dividend uit het huishoudboekje" value={r ? formatCents(r.dividend.brutoFirefly) : '…'} />
              <Computed label="Dividendbelasting uit het huishoudboekje" value={r ? formatCents(r.dividend.belastingFirefly) : '…'} />
              <EuroField
                label="Brutodividend (handmatig erbij)"
                value={d.dividend.extraBruto}
                onChange={(v) => update((x) => ({ ...x, dividend: { ...x.dividend, extraBruto: v ?? 0 } }))}
                hint="Ter informatie: box 3 rekent met de waarde op 1 januari"
              />
              <EuroField
                label="Ingehouden dividendbelasting (handmatig erbij)"
                value={d.dividend.extraBelasting}
                onChange={(v) => update((x) => ({ ...x, dividend: { ...x.dividend, extraBelasting: v ?? 0 } }))}
                hint="Alleen Nederlandse dividendbelasting; buitenlandse bronbelasting niet"
              />
              <Computed label="Te verrekenen dividendbelasting" value={r ? formatEuro(r.dividend.belastingEuro) : '…'} hint="Voorheffing in de aangifte" />
            </div>
          </section>

          {/* ---- Overig ---- */}
          <section className="card" id="overig">
            <div className="card-head">
              <h2>Overig</h2>
              {docs(['alimentatie'])}
            </div>
            <div className="grid2">
              <EuroField
                label="Partneralimentatie (handmatig erbij)"
                value={d.alimentatie.extra}
                onChange={(v) => update((x) => ({ ...x, alimentatie: { extra: v ?? 0 } }))}
                hint={r?.alimentatie.firefly ? `Plus ${formatCents(r.alimentatie.firefly)} uit het huishoudboekje` : undefined}
              />
            </div>
            <NotesField value={d.notities} onChange={(notities) => update((x) => ({ ...x, notities }))} />
          </section>

          <div className="savebar">
            <button className="btn" type="button" onClick={save} disabled={saving || !dirty}>
              {saving ? 'Opslaan…' : 'Opslaan'}
            </button>
            <Link className="btn ghost" to={`/aangifte/${year}/rapport`} onClick={(e) => !confirmLeave() && e.preventDefault()}>
              Naar rapport en proef →
            </Link>
            {saveError && (
              <span className="bad" role="alert">
                {saveError}
              </span>
            )}
            {preview.isError && <span className="bad">Voorbeeldberekening: {errorText(preview.error)}</span>}
            <span className="label">{dirty ? 'Niet opgeslagen wijzigingen' : savedAt ? `Laatst opgeslagen ${savedText(savedAt)}` : 'Nog niets opgeslagen'}</span>
          </div>
        </div>
      </div>
    </>
  );
}

/** From the commercial profit (accounts) to the fiscal profit: the corrections Moneybird does not make. */
function Correcties({ d, r, update }: { d: TaxYearInputs; r: IbReport | undefined; update: (fn: (d: TaxYearInputs) => TaxYearInputs) => void }) {
  const c = d.onderneming.correcties;
  const k = r?.onderneming?.correcties ?? null;
  const set = (patch: Partial<TaxYearInputs['onderneming']['correcties']>) => update((x) => ({ ...x, onderneming: { ...x.onderneming, correcties: { ...x.onderneming.correcties, ...patch } } }));
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="grid2">
        <EuroField
          label="Commerciële winst (jaarcijfers)"
          nullable
          allowNegative
          value={c.commercieleWinst}
          onChange={(v) => set({ commercieleWinst: v })}
          hint="Nettowinst van de winst-en-verliesrekening (Moneybird). De app maakt er met de correcties de fiscale winst van."
        />
      </div>
      {c.commercieleWinst !== null && (
        <>
          <span className="flabel">Fiscale correcties</span>
          <div className="grid2">
            <EuroField
              label="Gemengde kosten in de boekhouding"
              value={c.gemengdeKosten}
              onChange={(v) => set({ gemengdeKosten: v ?? 0 })}
              hint="Eten en drinken, representatie, congressen, studiereizen (totaal geboekt)"
            />
            <div className="field">
              <label htmlFor="gemengd-methode">Methode gemengde kosten</label>
              <select id="gemengd-methode" className="ctl" value={c.gemengdMethode} onChange={(e) => set({ gemengdMethode: e.target.value as typeof c.gemengdMethode })}>
                <option value="gunstigst">Gunstigste van de twee</option>
                <option value="80">80% aftrekbaar (20% bijtellen)</option>
                <option value="drempel">Drempel (eerste deel niet aftrekbaar)</option>
              </select>
              <span className="label">Per jaar kies je één methode.</span>
            </div>
            <Computed
              label="Niet aftrekbaar deel"
              value={k ? formatCents(k.gemengdBijtelling) : '…'}
              hint={k && k.gemengdeKosten ? `${k.gemengdMethode === '80' ? '20%-regeling' : 'Drempel'}; de andere methode geeft ${formatCents(k.gemengdAlternatief)}` : undefined}
            />
            <EuroField label="Bijtelling privégebruik auto" value={c.bijtellingAuto} onChange={(v) => set({ bijtellingAuto: v ?? 0 })} hint="Auto van de zaak met meer dan 500 privékilometers" />
            <EuroField
              label="Investeringen in bedrijfsmiddelen"
              value={c.investeringen}
              onChange={(v) => set({ investeringen: v ?? 0 })}
              hint="Voor de kleinschaligheidsinvesteringsaftrek: bedrijfsmiddelen van € 450 of meer per stuk"
            />
            <EuroField
              label="Of: investeringsaftrek zelf"
              nullable
              value={c.investeringsaftrek}
              onChange={(v) => set({ investeringsaftrek: v })}
              hint={k?.investeringsaftrekBron === 'kia' ? `KIA volgens de app: ${formatCents(k.investeringsaftrek)}` : 'Bijv. met energie- of milieu-investeringsaftrek; gaat vóór de KIA'}
            />
          </div>
          <div className="field">
            <span className="flabel">Overige correcties (+ bijtellen, − aftrekken)</span>
            <LinesEditor
              lines={c.overige}
              allowNegative
              onChange={(overige) => set({ overige })}
              make={() => ({ omschrijving: '', bedrag: 0 })}
              addLabel="Correctie"
              placeholder="Bijv. boete, privédeel telefoon, desinvesteringsbijtelling"
            />
          </div>
        </>
      )}
    </div>
  );
}

function summarizeAssets(assets: AssetDraft[]) {
  const sum = (k: AssetDraft['kind']) => assets.filter((a) => a.kind === k).reduce((t, a) => t + Math.round(a.amount * 100 * (a.sharePct / 100)), 0);
  return { bank: sum('bank'), overig: sum('overig'), schuld: sum('schuld'), uitsluiten: sum('uitsluiten') };
}

interface MoneybirdResult {
  administration: { name: string };
  profitLoss: { revenue: number; expenses: number; netProfit: number; lines: { group: string; name: string; cents: number }[] };
  hours: { total: number; entries: number } | null;
}

/** Fetches the year's profit and hours from Moneybird; Marc takes them over with one click. */
function MoneybirdFetch({ year, onTake }: { year: number; onTake: (winst: number, uren: number | null) => void }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['moneybird-status'], queryFn: () => get<{ configured: boolean; administration?: string; error?: string }>('/api/hb/ib/moneybird/status'), staleTime: 300_000 });
  const [res, setRes] = useState<MoneybirdResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!status.data?.configured) return null;
  const fetchIt = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await post<MoneybirdResult>(`/api/hb/ib/${year}/moneybird/import`, {}));
      await Promise.all([qc.invalidateQueries({ queryKey: ['ib-documents', year] }), qc.invalidateQueries({ queryKey: ['ib-required', year] })]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="notice" style={{ flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn ghost sm" type="button" disabled={busy} onClick={fetchIt}>
          {busy ? 'Ophalen…' : `Ophalen uit Moneybird${status.data.administration ? ` (${status.data.administration})` : ''}`}
        </button>
        <span className="label">Winst-en-verliesrekening en uren {year}; het rapport komt ook bij Documenten.</span>
      </div>
      {status.data.error && <span className="bad">{status.data.error}</span>}
      {error && <span className="bad">{error}</span>}
      {res && (
        <div className="stack" style={{ gap: 6 }}>
          <span>
            Omzet {formatCents(res.profitLoss.revenue)} · kosten {formatCents(res.profitLoss.expenses)} · <b>nettowinst {formatCents(res.profitLoss.netProfit)}</b>
            {res.hours ? ` · ${res.hours.total.toLocaleString('nl-NL')} uur (${res.hours.entries} registraties)` : ' · geen uren in Moneybird'}
          </span>
          <span className="label">
            Moneybird geeft de commerciële winst. Pas hem zo nodig aan naar de fiscale winst (bijtelling privégebruik auto, beperkt aftrekbare kosten zoals 80% van
            representatie, investeringsaftrek).
          </span>
          <div>
            <button className="btn sm" type="button" onClick={() => onTake(res.profitLoss.netProfit / 100, res.hours ? Math.round(res.hours.total) : null)}>
              Overnemen in de invoer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "waarvan € x uit de historie (n)" under a total from the IB tags. */
function histHint(r: IbReport | undefined, tag: string): string | undefined {
  const h = r?.historie?.perTag[tag];
  return h ? `Waarvan ${formatCents(h.cents)} uit de historie (${h.aantal} ${h.aantal === 1 ? 'post' : 'posten'})` : undefined;
}

/** Link in a card head to the documents that support it, or a hint that there are none. */
function DocLink({ year, fields, perField }: { year: number; fields: string[]; perField: Record<string, number> | undefined }) {
  if (!perField) return null;
  const n = fields.reduce((t, f) => t + (perField[f] ?? 0), 0);
  return (
    <Link className={`doclink${n ? '' : ' none'}`} to={`/aangifte/${year}/documenten`}>
      {n ? `${n} ${n === 1 ? 'document' : 'documenten'}` : 'Geen document'}
    </Link>
  );
}

function AssetRow({ a, onChange, onDelete }: { a: AssetDraft; onChange: (p: Partial<AssetDraft>) => void; onDelete: () => void }) {
  return (
    <tr>
      <td style={{ minWidth: 220 }}>
        <input className="ctl sm" value={a.description} placeholder="Bijvoorbeeld Rabo privé (jaaropgave)" aria-label="Omschrijving" maxLength={200} onChange={(e) => onChange({ description: e.target.value })} />
      </td>
      <td>
        <select className="ctl sm" value={a.kind} aria-label="Soort" onChange={(e) => onChange({ kind: e.target.value as AssetDraft['kind'], subkind: null })}>
          {(Object.keys(KIND_LABEL) as AssetDraft['kind'][]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        {SUBKINDS_FOR[a.kind].length > 0 && (
          <select className="ctl sm" style={{ marginTop: 4 }} value={a.subkind ?? ''} aria-label="Soort in de aangifte" onChange={(e) => onChange({ subkind: (e.target.value || null) as AssetSubkind | null })}>
            <option value="">Soort in de aangifte…</option>
            {SUBKINDS_FOR[a.kind].map((k) => (
              <option key={k} value={k}>
                {SUBKIND_LABEL[k]}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="r">
        <input
          className="ctl sm amt"
          style={{ maxWidth: 80 }}
          type="number"
          min={1}
          max={100}
          step="any"
          value={a.sharePct}
          aria-label="Aandeel in procenten"
          onChange={(e) => {
            const v = Number(e.target.value);
            if (v > 0 && v <= 100) onChange({ sharePct: v });
          }}
        />
      </td>
      <td className="r">
        <EuroInput className="sm" value={a.amount} aria-label="Waarde op 1 januari" onChange={(v) => onChange({ amount: v ?? 0 })} />
      </td>
      <td>
        <button type="button" className="btn danger sm" onClick={onDelete} aria-label={`${a.description || 'Regel'} verwijderen`}>
          Verwijderen
        </button>
      </td>
    </tr>
  );
}

/** Firefly accounts on the reference date, with their box 3 classification (from IB 2027 on). */
function FireflyAccounts({ year, draft, update }: { year: number; draft: TaxYearInputs; update: (fn: (d: TaxYearInputs) => TaxYearInputs) => void }) {
  const q = useQuery({ queryKey: ['ib-accounts', year], queryFn: () => get<{ date: string; accounts: FireflyAccount[] }>(`/api/hb/ib/${year}/accounts`) });
  const kindsQ = useQuery({ queryKey: ['account-kinds'], queryFn: () => get<{ kinds: Record<string, AccountSoort> }>('/api/hb/accounts/kinds') });
  const kinds = kindsQ.data?.kinds ?? {};
  if (q.isPending) return <div className="spinner">Rekeningen laden…</div>;
  if (q.isError) return <Notice kind="bad">{errorText(q.error)}</Notice>;
  const set = (id: string, patch: Partial<{ soort: AssetKind; aandeel: number }>, fallback: AssetKind) =>
    update((x) => {
      const cur = x.box3.rekeningen[id] ?? { soort: fallback, aandeel: 100 };
      return { ...x, box3: { rekeningen: { ...x.box3.rekeningen, [id]: { ...cur, ...patch } } } };
    });
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Rekening</th>
            <th scope="col">Telt als</th>
            <th scope="col" className="r">
              Aandeel
            </th>
            <th scope="col" className="r">
              Saldo {nlDate(q.data.date)}
            </th>
          </tr>
        </thead>
        <tbody>
          {q.data.accounts.map((a) => {
            const fallback = a.type.startsWith('liabilit')
              ? a.liabilityType === 'mortgage'
                ? 'uitsluiten'
                : 'schuld'
              : kinds[a.id] === 'belegging'
                ? 'overig'
                : kinds[a.id] === 'lijfrente'
                  ? 'uitsluiten'
                  : 'bank';
            const cls = draft.box3.rekeningen[a.id] ?? { soort: fallback, aandeel: 100 };
            return (
              <tr key={a.id}>
                <td>
                  <b style={{ color: 'var(--nacht)' }}>{a.name}</b>
                </td>
                <td>
                  <select className="ctl sm" value={cls.soort} aria-label={`Soort ${a.name}`} onChange={(e) => set(a.id, { soort: e.target.value as typeof cls.soort }, fallback)}>
                    <option value="bank">Banktegoed</option>
                    <option value="overig">Overige bezitting</option>
                    <option value="schuld">Schuld</option>
                    <option value="uitsluiten">Niet in box 3</option>
                  </select>
                </td>
                <td className="r">
                  <input
                    className="ctl sm amt"
                    style={{ maxWidth: 80 }}
                    type="number"
                    min={1}
                    max={100}
                    step="any"
                    value={cls.aandeel}
                    aria-label={`Aandeel ${a.name}`}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (v > 0 && v <= 100) set(a.id, { aandeel: v }, fallback);
                    }}
                  />
                </td>
                <td className="r num">{formatEuro(Number(a.balance), { cents: true })}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Computed({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="field">
      <span className="flabel">{label}</span>
      <div className="ctl readonly num" aria-live="polite">
        {value}
      </div>
      {hint && <span className="label">{hint}</span>}
    </div>
  );
}

function DaysField({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Dagen hoofdverblijf</label>
      <input
        id={id}
        className="ctl amt"
        type="number"
        min={1}
        max={366}
        placeholder="Heel het jaar"
        value={value ?? ''}
        onChange={(e) => {
          const v = e.target.value === '' ? null : Math.round(Number(e.target.value));
          if (v === null || (v >= 1 && v <= 366)) onChange(v);
        }}
      />
      <span className="label">Alleen invullen bij verhuizing in dat jaar</span>
    </div>
  );
}

function NotesField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="field">
      <label htmlFor={id}>Notities</label>
      <textarea ref={ref} id={id} className="ctl" maxLength={5000} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function nlDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}-${Number(m)}-${y}`;
}

function savedText(sqlite: string): string {
  // SQLite datetime('now') is UTC without a zone.
  const dt = new Date(sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`);
  return dt.toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function Kinderen({ year, kinderen, onChange }: { year: number; kinderen: TaxYearInputs['kinderen']; onChange: (k: TaxYearInputs['kinderen']) => void }) {
  return (
    <div className="field">
      <span className="flabel">Kinderen geboren na {year - 19}</span>
      {kinderen.map((k, i) => (
        <div key={i} className="inline-form" style={{ alignItems: 'center' }}>
          <input className="ctl sm" aria-label="Naam" value={k.naam} placeholder="Naam" onChange={(e) => onChange(kinderen.map((x, j) => (j === i ? { ...x, naam: e.target.value } : x)))} />
          <input className="ctl sm" type="date" aria-label="Geboortedatum" value={k.geboortedatum} onChange={(e) => onChange(kinderen.map((x, j) => (j === i ? { ...x, geboortedatum: e.target.value } : x)))} />
          <label className="check">
            <input type="checkbox" checked={k.zesMaandenOpAdres} onChange={(e) => onChange(kinderen.map((x, j) => (j === i ? { ...x, zesMaandenOpAdres: e.target.checked } : x)))} />
            Minstens 6 maanden op je adres
          </label>
          <label className="check">
            <input type="checkbox" checked={k.coOuderschap} onChange={(e) => onChange(kinderen.map((x, j) => (j === i ? { ...x, coOuderschap: e.target.checked } : x)))} />
            Co-ouderschap
          </label>
          <button type="button" className="btn danger sm" onClick={() => onChange(kinderen.filter((_, j) => j !== i))}>
            Verwijderen
          </button>
        </div>
      ))}
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...kinderen, { naam: '', geboortedatum: '', zesMaandenOpAdres: true, coOuderschap: false }])}>
        + Kind
      </button>
      <span className="label">Voor de vragen over kinderen en de inkomensafhankelijke combinatiekorting (kind jonger dan 12; die berekent de Belastingdienst).</span>
    </div>
  );
}

function OverigeWerkzaamheden({ lines, onChange }: { lines: TaxYearInputs['inkomen']['overigeWerkzaamheden']; onChange: (l: TaxYearInputs['inkomen']['overigeWerkzaamheden']) => void }) {
  return (
    <div className="field">
      <span className="flabel">Resultaat uit overige werkzaamheden</span>
      {lines.map((l, i) => (
        <div key={i} className="inline-form" style={{ alignItems: 'flex-end' }}>
          <div className="field">
            <label htmlFor={`ow-${i}`}>Omschrijving</label>
            <input id={`ow-${i}`} className="ctl sm" value={l.omschrijving} onChange={(e) => onChange(lines.map((x, j) => (j === i ? { ...x, omschrijving: e.target.value } : x)))} placeholder="Freelance klus, auteursrecht, …" />
          </div>
          <EuroField label="Opbrengst" value={l.opbrengst} onChange={(v) => onChange(lines.map((x, j) => (j === i ? { ...x, opbrengst: v ?? 0 } : x)))} />
          <EuroField label="Kosten" value={l.kosten} onChange={(v) => onChange(lines.map((x, j) => (j === i ? { ...x, kosten: v ?? 0 } : x)))} />
          <button type="button" className="btn danger sm" onClick={() => onChange(lines.filter((_, j) => j !== i))}>
            Verwijderen
          </button>
        </div>
      ))}
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...lines, { omschrijving: '', opbrengst: 0, kosten: 0 }])}>
        + Overige werkzaamheden
      </button>
      <span className="label">Werk buiten je onderneming en buiten loondienst; vul je zelf in.</span>
    </div>
  );
}
