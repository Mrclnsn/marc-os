import { formatCents, formatEuros } from '../money';
import type { IbReport } from './calculate';

/**
 * Turns a report into labelled sections, shared by the Excel and Word exports,
 * so both show the same lines in the same order.
 */
export type Value = { kind: 'cents'; v: number } | { kind: 'euro'; v: number } | { kind: 'text'; v: string } | { kind: 'pct'; v: number };
export interface Row {
  label: string;
  value: Value | null;
  emphasis?: 'subtotal' | 'total';
  note?: string;
}
export interface Section {
  title: string;
  rows: Row[];
}

// `|| 0` turns −0 into 0 so nothing shows as "€ -0,00".
const c = (v: number): Value => ({ kind: 'cents', v: v || 0 });
const e = (v: number): Value => ({ kind: 'euro', v: v || 0 });
const txt = (v: string): Value => ({ kind: 'text', v });
const open = txt('nog invullen');

export function fmt(v: Value | null): string {
  if (!v) return '';
  switch (v.kind) {
    case 'cents':
      return formatCents(v.v);
    case 'euro':
      return formatEuros(v.v);
    case 'pct':
      return `${v.v.toLocaleString('nl-NL', { maximumFractionDigits: 3 })}%`;
    case 'text':
      return v.v;
  }
}

export function sections(r: IbReport): Section[] {
  const out: Section[] = [];

  // Box 1 income
  const inc: Row[] = [];
  for (const l of r.inkomen.loon) inc.push({ label: `Loon/uitkering: ${l.omschrijving}`, value: c(l.bedrag), note: l.loonheffing ? `ingehouden loonheffing ${formatCents(l.loonheffing)}` : undefined });
  const o = r.onderneming;
  if (o?.correcties) {
    const k = o.correcties;
    inc.push({ label: 'Commerciële winst (jaarcijfers)', value: c(k.commercieleWinst) });
    if (k.gemengdeKosten) {
      inc.push({
        label: `Gemengde kosten niet aftrekbaar (${k.gemengdMethode === '80' ? '20% van' : 'drempel over'} ${formatCents(k.gemengdeKosten)})`,
        value: c(k.gemengdBijtelling),
        note: `andere methode: ${formatCents(k.gemengdAlternatief)}`,
      });
    }
    if (k.bijtellingAuto) inc.push({ label: 'Bijtelling privégebruik auto', value: c(k.bijtellingAuto) });
    for (const l of k.overige) inc.push({ label: `Correctie: ${l.omschrijving}`, value: c(l.bedrag) });
    if (k.investeringsaftrek) {
      inc.push({ label: k.investeringsaftrekBron === 'kia' ? `Kleinschaligheidsinvesteringsaftrek (investeringen ${formatCents(k.investeringen)})` : 'Investeringsaftrek', value: c(-k.investeringsaftrek) });
    }
  }
  if (o) {
    inc.push({ label: 'Fiscale winst uit onderneming', value: c(o.winst), emphasis: o.correcties ? 'subtotal' : undefined });
    inc.push({ label: `Zelfstandigenaftrek${o.urencriterium ? '' : ' (urencriterium niet gehaald)'}`, value: c(-o.zelfstandigenaftrek) });
    if (o.startersaftrek) inc.push({ label: 'Startersaftrek', value: c(-o.startersaftrek) });
    inc.push({ label: `MKB-winstvrijstelling (${r.parameters.ondernemer.mkbPct.toLocaleString('nl-NL')}%)`, value: c(-o.mkbWinstvrijstelling) });
  }
  inc.push({ label: o ? 'Belastbare winst uit onderneming' : 'Winst uit onderneming', value: r.inkomen.winstUitOnderneming !== null ? c(r.inkomen.winstUitOnderneming) : open, emphasis: o ? 'subtotal' : undefined });
  for (const l of r.inkomen.overig) inc.push({ label: l.omschrijving, value: c(l.bedrag) });
  inc.push({ label: 'Totaal bekend inkomen box 1 (vóór aftrekposten)', value: c(r.inkomen.totaalBekend), emphasis: 'subtotal' });
  out.push({ title: 'Box 1 — inkomen uit werk en woning', rows: inc });

  // Eigen woning
  if (r.eigenWoning) {
    const ew = r.eigenWoning;
    out.push({
      title: 'Box 1 — eigen woning',
      rows: [
        { label: 'WOZ-waarde', value: ew.wozWaarde !== null ? c(ew.wozWaarde) : open },
        { label: 'Eigenwoningforfait', value: ew.forfait !== null ? c(ew.forfait) : open },
        { label: `Betaalde hypotheekrente (${ew.renteBron === 'jaaropgave' ? 'jaaropgave' : 'Firefly, tag ib-hypotheekrente'})`, value: c(ew.renteGebruikt), note: ew.renteBron === 'jaaropgave' && ew.renteFirefly ? `Firefly: ${formatCents(ew.renteFirefly)}` : undefined },
        { label: 'Overige aftrekbare kosten', value: c(ew.overigeKosten) },
        { label: 'Aftrek wegens geen of geringe eigenwoningschuld (Hillen)', value: c(ew.hillenAftrek) },
        { label: 'Saldo eigen woning (+ bijtelling / − aftrek)', value: ew.saldoEuro !== null ? e(ew.saldoEuro) : open, emphasis: 'subtotal' },
      ],
    });
  }

  // Inkomensvoorzieningen + alimentatie
  const lr = r.lijfrente;
  const jr = lr.rekenhulp;
  if (lr.totaal || r.alimentatie.totaalEuro || jr.jaarruimte !== null) {
    const rows: Row[] = [];
    if (lr.totaal || jr.jaarruimte !== null) {
      rows.push({ label: 'Lijfrentepremie (transacties, tag ib-lijfrente)', value: c(lr.firefly) });
      if (lr.extra) rows.push({ label: 'Lijfrentepremie (handmatig)', value: c(lr.extra) });
      if (jr.premiegrondslag !== null) {
        rows.push({ label: `Premiegrondslag (inkomen ${r.year - 1}${jr.inkomenBron === 'vorig jaar' ? ', uit de invoer van vorig jaar' : ''} min franchise)`, value: c(jr.premiegrondslag) });
        rows.push({ label: 'Factor A (UPO vorig jaar)', value: jr.factorA !== null ? c(jr.factorA) : open });
        rows.push({ label: `Jaarruimte (${r.parameters.lijfrente.pct}% − ${r.parameters.lijfrente.factorAMultiplier.toLocaleString('nl-NL')} × factor A)`, value: jr.jaarruimte !== null ? c(jr.jaarruimte) : open });
        if (jr.onbenut) rows.push({ label: 'Reserveringsruimte (onbenut eerdere jaren, tot het maximum)', value: c(jr.reserveringBruikbaar) });
      }
      rows.push({
        label: `Ruimte voor aftrek${lr.ruimteBron === 'handmatig' ? ' (ingevuld bedrag)' : lr.ruimteBron === 'rekenhulp' ? ' (rekenhulp)' : ''}`,
        value: lr.ruimte !== null ? c(lr.ruimte) : open,
      });
      rows.push({ label: 'Aftrekbare lijfrentepremie', value: e(lr.aftrekEuro), emphasis: 'subtotal' });
      if (jr.nietBenut) rows.push({ label: 'Onbenutte jaarruimte (voor latere reserveringsruimte)', value: c(jr.nietBenut) });
    }
    if (r.alimentatie.totaalEuro) rows.push({ label: 'Betaalde partneralimentatie', value: e(r.alimentatie.totaalEuro), emphasis: 'subtotal' });
    out.push({ title: 'Box 1 — inkomensvoorzieningen en alimentatie', rows });
  }

  // Giften
  const g = r.giften;
  out.push({
    title: 'Persoonsgebonden aftrek — giften',
    rows: [
      { label: 'Eenmalige giften (transacties, tag ib-gift)', value: c(g.eenmaligFirefly), note: histNote(r, 'ib-gift') },
      { label: 'Eenmalige giften (handmatig)', value: c(g.eenmaligExtra) },
      { label: 'Totaal eenmalige giften', value: c(g.eenmaligTotaal) },
      { label: 'Drempel (1% drempelinkomen, min. € 60)', value: g.drempel !== null ? c(g.drempel) : open },
      { label: 'Maximum (10% drempelinkomen)', value: g.maximum !== null ? c(g.maximum) : open },
      { label: 'Aftrekbaar deel eenmalige giften', value: g.aftrekEenmalig !== null ? c(g.aftrekEenmalig) : open },
      { label: 'Periodieke giften (volledig aftrekbaar)', value: c(g.periodiek) },
      { label: 'Giftenaftrek', value: g.aftrekEuro !== null ? e(g.aftrekEuro) : open, emphasis: 'subtotal' },
    ],
  });

  // Zorgkosten
  const z = r.zorgkosten;
  out.push({
    title: 'Persoonsgebonden aftrek — specifieke zorgkosten',
    rows: [
      { label: 'Zorgkosten (transacties, tag ib-zorgkosten)', value: c(z.firefly), note: histNote(r, 'ib-zorgkosten') },
      { label: 'Zorgkosten (handmatig)', value: c(z.extra) },
      { label: 'Ontvangen vergoedingen', value: c(-z.vergoed) },
      { label: 'Totaal', value: c(z.totaal) },
      { label: 'Drempel', value: z.drempel !== null ? c(z.drempel) : open },
      { label: 'Aftrek specifieke zorgkosten', value: z.aftrekEuro !== null ? e(z.aftrekEuro) : open, emphasis: 'subtotal' },
    ],
  });

  // Dividend (voorheffing)
  const d = r.dividend;
  if (d.bruto || d.belasting) {
    out.push({
      title: 'Voorheffingen — dividend',
      rows: [
        { label: 'Brutodividend (transacties, tag ib-dividend)', value: c(d.brutoFirefly) },
        ...(d.extraBruto ? [{ label: 'Brutodividend (handmatig)', value: c(d.extraBruto) }] : []),
        { label: 'Ingehouden dividendbelasting (tag ib-dividendbelasting)', value: c(d.belastingFirefly) },
        ...(d.extraBelasting ? [{ label: 'Ingehouden dividendbelasting (handmatig)', value: c(d.extraBelasting) }] : []),
        { label: 'Te verrekenen dividendbelasting', value: e(d.belastingEuro), emphasis: 'subtotal' as const },
      ],
    });
  }

  // Box 3
  const b = r.box3;
  const p = r.parameters.box3;
  const b3: Row[] = [];
  for (const l of b.regels) {
    const share = l.aandeelPct < 100 ? ` (aandeel ${l.aandeelPct}%)` : '';
    const soort = l.soort === 'schuld' ? 'Schuld' : l.soort === 'overig' ? 'Overige bezitting' : l.soort === 'uitsluiten' ? 'Niet in box 3' : 'Bank';
    const bron = l.bron === 'handmatig' ? ' — handmatig' : l.bron === 'waardering' ? ' — waardering' : '';
    b3.push({ label: `${soort}: ${l.omschrijving}${share}${bron}`, value: c(l.soort === 'uitsluiten' ? l.saldo : l.telt), note: l.soort === 'uitsluiten' ? 'telt niet mee' : undefined });
  }
  b3.push(
    { label: 'Banktegoeden', value: c(b.bank), emphasis: 'subtotal' },
    { label: 'Overige bezittingen', value: c(b.overig), emphasis: 'subtotal' },
    { label: 'Schulden', value: c(b.schulden), emphasis: 'subtotal' },
    { label: 'Drempel schulden', value: c(b.schuldendrempel) },
    { label: 'Aftrekbare schulden', value: c(b.aftrekbareSchulden) },
    { label: `Rendement banktegoeden (${p.bankPct.toLocaleString('nl-NL')}%)`, value: c(b.rendementBank) },
    { label: `Rendement overige bezittingen (${p.overigPct.toLocaleString('nl-NL')}%)`, value: c(b.rendementOverig) },
    { label: `Rendement schulden (${p.schuldPct.toLocaleString('nl-NL')}%)`, value: c(-b.rendementSchulden) },
    { label: 'Belastbaar rendement', value: c(b.belastbaarRendement) },
    { label: 'Rendementsgrondslag', value: e(b.rendementsgrondslagEuro) },
    { label: 'Heffingsvrij vermogen', value: e(b.heffingsvrijEuro) },
    { label: 'Grondslag sparen en beleggen', value: e(b.grondslagEuro) },
    { label: 'Aandeel in de rendementsgrondslag', value: { kind: 'pct', v: b.aandeelPct } },
    { label: 'Voordeel uit sparen en beleggen', value: e(b.voordeelEuro), emphasis: 'subtotal' },
    { label: `Belasting box 3 (${p.tariefPct}%)`, value: e(b.belastingEuro), emphasis: 'total' },
  );
  if (b.werkelijkOntvangen) b3.push({ label: 'Werkelijk ontvangen rente en dividend (tags ib-box3-rente, ib-dividend; ter info)', value: c(b.werkelijkOntvangen) });
  out.push({ title: `Box 3 — sparen en beleggen (peildatum ${dmy(b.peildatum)})`, rows: b3 });

  // Proof: documents per input field
  if (r.documenten.totaal || r.documenten.zonderDocument.length) {
    const rows: Row[] = r.documenten.perVeld.map((p) => ({ label: p.label, value: txt(p.namen.join('; ')) }));
    for (const z of r.documenten.zonderDocument) rows.push({ label: z.label, value: txt('geen document') });
    out.push({ title: 'Onderbouwing — documenten bij de aangifte', rows });
  }

  return out;
}

export function dmy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}-${Number(m)}-${y}`;
}

const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
export function longDate(d: Date): string {
  const parts = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return `${get('day')} ${MONTHS[get('month') - 1]} ${get('year')}`;
}

export function coverageText(r: IbReport): string {
  const h = r.historie?.periode.from && r.historie.periode.to ? ` IB-posten over ${dmy(r.historie.periode.from)} t/m ${dmy(r.historie.periode.to)} uit de oude administratie (bevestigd per post).` : '';
  if (!r.coverage) return `Firefly bevat geen gegevens over ${r.year}; de bedragen komen uit de handmatige invoer.${h}`;
  if (r.coverageComplete) return `Banktransacties over heel ${r.year} uit het huishoudboekje (Firefly III).`;
  return `Banktransacties uit het huishoudboekje over ${dmy(r.coverage.from)} t/m ${dmy(r.coverage.to)}; de rest van ${r.year} uit de handmatige invoer.${h}`;
}

/** "waarvan € x uit de historie" for a tag, if any. */
function histNote(r: IbReport, tag: keyof NonNullable<IbReport['historie']>['perTag']): string | undefined {
  const h = r.historie?.perTag[tag];
  return h ? `waarvan ${formatCents(h.cents)} uit de historie (${h.aantal} posten)` : undefined;
}
