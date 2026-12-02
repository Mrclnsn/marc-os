import { z } from 'zod';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/index';
import { ondernemingAangifte } from './aangifte-onderneming';
import type { IbReport } from './calculate';
import { getInputs } from './service';

/**
 * "Wat vul je zelf in": the end product Marc lays next to the online aangifte. Per onderdeel of the
 * aangifteprogramma (in its order) the fields with the amount or answer from the app, and per field
 * whether the Belastingdienst fills it in beforehand (then the app's amount is only a check) or the
 * user has to fill it in (then the app gives the amount and its source).
 *
 * Herkomst follows the portal as seen in Marc's concept 2025 (architectuur, "Wat de portal vraagt").
 */

export type Herkomst = 'vooraf' | 'zelf' | 'vraag';
export type Status = 'klaar' | 'ontbreekt' | 'controleren';

export interface ZelfItem {
  veld: string;
  /** Whole euros, or null for an answer in words. */
  euro: number | null;
  antwoord: string | null;
  herkomst: Herkomst;
  bron: string;
  status: Status;
  /** Where in the app to change it. */
  link?: string;
}
export interface ZelfOnderdeel {
  key: string;
  titel: string;
  /** Short explanation shown under the title. */
  uitleg?: string;
  items: ZelfItem[];
}
export interface ZelfInvullen {
  year: number;
  onderdelen: ZelfOnderdeel[];
  telling: { zelf: number; vooraf: number; ontbreekt: number };
}

/** General data of the own business: entered once, used every year. */
export const OndernemingGegevens = z.object({
  naam: z.string().max(200).default(''),
  kvk: z.string().regex(/^(\d{8})?$/).default(''),
  adres: z.string().max(300).default(''),
  rechtsvorm: z.enum(['eenmanszaak', 'vof', 'maatschap', 'cv', 'anders']).default('eenmanszaak'),
  branche: z.string().max(200).default(''),
  begindatum: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(''),
  /** Boekjaar gelijk aan het kalenderjaar. */
  kalenderjaar: z.boolean().default(true),
});
export type OndernemingGegevens = z.infer<typeof OndernemingGegevens>;

export async function getOndernemingGegevens(ctx: AppContext): Promise<OndernemingGegevens> {
  try {
    return OndernemingGegevens.parse(JSON.parse(await getSetting(ctx.db, 'onderneming_gegevens') ?? '{}'));
  } catch {
    return OndernemingGegevens.parse({});
  }
}
export async function setOndernemingGegevens(ctx: AppContext, raw: unknown): Promise<OndernemingGegevens> {
  const g = OndernemingGegevens.parse(raw);
  await setSetting(ctx.db, 'onderneming_gegevens', JSON.stringify(g));
  return g;
}

const e = (cents: number | null | undefined) => (cents === null || cents === undefined ? null : Math.floor(cents / 100));
const ja = (b: boolean) => (b ? 'Ja' : 'Nee');

export async function zelfInvullen(ctx: AppContext, year: number, r: IbReport): Promise<ZelfInvullen> {
  const { inputs } = await getInputs(ctx, year);
  const out: ZelfOnderdeel[] = [];
  const base = `/aangifte/${year}`;

  // Partner
  const p = inputs.partner;
  const partnerSoort = inputs.fiscalPartner ? 'heel-jaar' : p.soort;
  out.push({
    key: 'partner',
    titel: 'Partner',
    uitleg: 'Het aangifteprogramma vraagt of je een echtgenoot of huisgenoot had; daarna volgt het fiscaal partnerschap.',
    items: [
      {
        veld: 'Fiscaal partner in dit jaar',
        euro: null,
        antwoord: partnerSoort === 'geen' ? 'Nee' : partnerSoort === 'heel-jaar' ? 'Ja, het hele jaar' : `Een deel van het jaar${p.vanaf ? ` vanaf ${dmy(p.vanaf)}` : ''}${p.tot ? ` tot ${dmy(p.tot)}` : ''}`,
        herkomst: 'vraag',
        bron: 'Aanvullen → Algemeen',
        status: 'klaar',
        link: `${base}/invoer#algemeen`,
      },
      ...(partnerSoort !== 'geen'
        ? [{ veld: 'Verdeling gemeenschappelijke posten (jouw deel)', euro: null, antwoord: `${p.verdelingPct}%`, herkomst: 'zelf' as const, bron: 'Aanvullen → Algemeen', status: (p.inkomen === null ? 'controleren' : 'klaar') as Status, link: `${base}/invoer#algemeen` }]
        : []),
    ],
  });

  // Vooraf ingevulde gegevens: loon (check only)
  out.push({
    key: 'vooraf',
    titel: 'Vooraf ingevulde gegevens',
    uitleg: 'Deze bedragen zet de Belastingdienst er al in. De app toont haar eigen bedrag alleen ter controle.',
    items: r.inkomen.loon.length
      ? r.inkomen.loon.flatMap((l) => [
          { veld: `Loon ${l.omschrijving}`, euro: e(l.bedrag), antwoord: null, herkomst: 'vooraf' as const, bron: 'jaaropgave', status: 'controleren' as const, link: `${base}/invoer#inkomen` },
          { veld: `Ingehouden loonheffing ${l.omschrijving}`, euro: e(l.loonheffing), antwoord: null, herkomst: 'vooraf' as const, bron: 'jaaropgave', status: 'controleren' as const, link: `${base}/invoer#inkomen` },
        ])
      : [{ veld: 'Loon en uitkeringen', euro: null, antwoord: 'Geen loon ingevoerd', herkomst: 'vooraf', bron: 'Aanvullen → Inkomen', status: 'controleren', link: `${base}/invoer#inkomen` }],
  });

  // Kinderen
  out.push({
    key: 'kinderen',
    titel: 'Persoonlijke gegevens kinderen',
    items: inputs.kinderen.length
      ? inputs.kinderen.map((k) => ({ veld: `${k.naam}, geboren ${dmy(k.geboortedatum)}`, euro: null, antwoord: `${k.zesMaandenOpAdres ? 'minstens 6 maanden op je adres' : 'korter dan 6 maanden op je adres'}${k.coOuderschap ? ', co-ouderschap' : ''}`, herkomst: 'zelf' as const, bron: 'Aanvullen → Algemeen', status: 'klaar' as const, link: `${base}/invoer#algemeen` }))
      : [{ veld: 'Kind geboren na ' + (year - 19), euro: null, antwoord: 'Nee', herkomst: 'vraag', bron: 'Aanvullen → Algemeen', status: 'klaar', link: `${base}/invoer#algemeen` }],
  });

  // Onderneming
  const ond = await ondernemingAangifte(ctx, year);
  const g = await getOndernemingGegevens(ctx);
  if (ond.available || r.onderneming) {
    const items: ZelfItem[] = [
      { veld: 'Naam onderneming', euro: null, antwoord: g.naam || ond.administration || null, herkomst: 'zelf', bron: g.naam ? 'Onderneming → gegevens' : 'Moneybird', status: g.naam || ond.administration ? 'klaar' : 'ontbreekt', link: `${base}/onderneming#gegevens` },
      { veld: 'KvK-nummer', euro: null, antwoord: g.kvk || null, herkomst: 'zelf', bron: 'Onderneming → gegevens', status: g.kvk ? 'klaar' : 'ontbreekt', link: `${base}/onderneming#gegevens` },
      { veld: 'Boekhoudsoftware stuurt de winstgegevens', euro: null, antwoord: 'Nee (zelf invullen)', herkomst: 'vraag', bron: 'Moneybird', status: 'klaar' },
    ];
    out.push({ key: 'onderneming', titel: 'Onderneming', items });
    if (ond.available && ond.wv) {
      out.push({
        key: 'wv',
        titel: 'Gegevens onderneming — winst-en-verliesrekening',
        uitleg: 'Vul de fiscale bedragen in; velden die niet genoemd worden zijn 0.',
        items: [
          ...ond.wv.sections.flatMap((s) => s.fields.filter((f) => f.euro !== 0).map((f) => ({ veld: `${s.title}: ${f.label}`, euro: f.euro, antwoord: null, herkomst: 'zelf' as const, bron: f.sources.map((x) => x.name).join(', ') || 'Moneybird', status: f.sources.some((x) => x.how === 'soort en naam') ? ('controleren' as const) : ('klaar' as const), link: `${base}/onderneming` }))),
          { veld: 'Saldo winst-en-verliesrekening', euro: ond.wv.saldo, antwoord: null, herkomst: 'zelf', bron: 'som van de velden', status: Math.abs(ond.wv.saldo - ond.wv.moneybird) <= 2 ? 'klaar' : 'controleren', link: `${base}/onderneming` },
        ],
      });
    }
    if (ond.available && ond.balans) {
      const b = ond.balans;
      out.push({
        key: 'balans',
        titel: 'Gegevens onderneming — balans',
        uitleg: 'Activa: boekwaarde einde boekjaar. Ondernemingsvermogen: begin én einde boekjaar.',
        items: [
          ...b.activa.groups.flatMap((gr) => gr.fields.filter((f) => f.end !== 0).map((f) => ({ veld: `Activa: ${f.label} (einde boekjaar)`, euro: f.end, antwoord: null, herkomst: 'zelf' as const, bron: f.sources.map((x) => x.name).join(', '), status: 'klaar' as const, link: `${base}/onderneming` }))),
          { veld: 'Totaal activa', euro: b.activa.end, antwoord: null, herkomst: 'zelf', bron: 'som', status: 'klaar' },
          ...b.passiva.groups.flatMap((gr) =>
            gr.fields
              .filter((f) => f.end !== 0 || f.begin !== 0)
              .flatMap((f) =>
                gr.group === 'Eigen vermogen' || gr.group === 'Fiscale reserves'
                  ? [
                      { veld: `Passiva: ${f.label} (begin boekjaar)`, euro: f.begin, antwoord: null, herkomst: 'zelf' as const, bron: f.sources.map((x) => x.name).join(', '), status: 'klaar' as const, link: `${base}/onderneming` },
                      { veld: `Passiva: ${f.label} (einde boekjaar)`, euro: f.end, antwoord: null, herkomst: 'zelf' as const, bron: f.sources.map((x) => x.name).join(', '), status: 'klaar' as const, link: `${base}/onderneming` },
                    ]
                  : [{ veld: `Passiva: ${f.label} (einde boekjaar)`, euro: f.end, antwoord: null, herkomst: 'zelf' as const, bron: f.sources.map((x) => x.name).join(', '), status: 'klaar' as const, link: `${base}/onderneming` }],
              ),
          ),
          { veld: 'Totaal passiva', euro: b.passiva.end, antwoord: null, herkomst: 'zelf', bron: 'som', status: Math.abs(b.activa.end - b.passiva.end) <= 3 ? 'klaar' : 'controleren' },
        ],
      });
    }
    if (ond.available) {
      const items: ZelfItem[] = [];
      if (ond.kia) items.push({ veld: 'Kleinschaligheidsinvesteringsaftrek: investeringen', euro: ond.kia.investeringen, antwoord: ond.kia.investeringen ? null : 'Geen', herkomst: 'zelf', bron: 'Moneybird-activa', status: 'klaar', link: `${base}/onderneming` });
      if (ond.prive) {
        const p = ond.prive;
        const viaMb = p.splitsing === 'moneybird';
        const status = viaMb && p.verschil === 0 ? ('klaar' as const) : ('controleren' as const);
        items.push({ veld: 'Privéonttrekkingen in geld', euro: p.onttrekkingen, antwoord: null, herkomst: 'zelf', bron: viaMb ? 'Moneybird: privérekeningen (onttrekkingen)' : 'vermogensvergelijking (EV begin + winst − EV eind), alleen het saldo', status, link: `${base}/onderneming` });
        items.push({ veld: 'Overige privéstortingen', euro: p.stortingen, antwoord: null, herkomst: 'zelf', bron: viaMb ? 'Moneybird: privérekeningen (stortingen)' : 'vermogensvergelijking, alleen het saldo', status, link: `${base}/onderneming` });
        if (ond.prive.bijtellingAuto) items.push({ veld: 'Privégebruik auto van de zaak', euro: ond.prive.bijtellingAuto, antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → correcties', status: 'klaar' });
      }
      if (ond.nietAftrekbaar) for (const n of ond.nietAftrekbaar.regels) items.push({ veld: `Niet-aftrekbaar: ${n.omschrijving}`, euro: n.euro, antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → correcties', status: 'klaar', link: `${base}/invoer#inkomen` });
      if (ond.reserves) for (const x of ond.reserves.regels) items.push({ veld: `Toelaatbare reserve ${x.label}: ${x.mutatie >= 0 ? 'toevoeging' : 'afname'}`, euro: Math.abs(x.mutatie), antwoord: null, herkomst: 'zelf', bron: 'balans', status: 'klaar' });
      if (ond.winst) items.push({ veld: 'Fiscale winst (uitkomst winstberekening)', euro: e(ond.winst.winst), antwoord: null, herkomst: 'zelf', bron: 'berekend', status: 'controleren', link: `${base}/onderneming` });
      if (items.length) out.push({ key: 'winstberekening', titel: 'Gegevens onderneming — KIA, privé, niet-aftrekbaar, winstberekening', items });
    }
    const o = r.onderneming;
    out.push({
      key: 'ondernemersaftrek',
      titel: 'Ondernemersaftrek',
      items: [
        { veld: 'Minimaal 1.225 uur gewerkt in de onderneming', euro: null, antwoord: o ? `${ja(o.urencriterium)}${o.uren !== null ? ` (${o.uren} uur geregistreerd)` : ''}` : null, herkomst: 'vraag', bron: 'Aanvullen → Onderneming', status: o ? 'klaar' : 'ontbreekt', link: `${base}/invoer#inkomen` },
        { veld: 'Startersaftrek', euro: null, antwoord: ja(inputs.onderneming.starter), herkomst: 'vraag', bron: 'Aanvullen → Onderneming', status: 'klaar', link: `${base}/invoer#inkomen` },
        ...(o ? [{ veld: 'Belastbare winst (ter controle; rekent het programma zelf)', euro: e(o.belastbareWinst), antwoord: null, herkomst: 'vooraf' as const, bron: 'berekend', status: 'controleren' as const }] : []),
      ],
    });
  }

  // Inkomsten
  const ink: ZelfItem[] = [];
  for (const w of inputs.inkomen.overigeWerkzaamheden) ink.push({ veld: `Resultaat overige werkzaamheden: ${w.omschrijving}`, euro: Math.floor(w.opbrengst - w.kosten), antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → Inkomen', status: 'klaar', link: `${base}/invoer#inkomen` });
  if (inputs.inkomen.alimentatieOntvangen) ink.push({ veld: 'Ontvangen partneralimentatie', euro: Math.floor(inputs.inkomen.alimentatieOntvangen), antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → Inkomen', status: 'klaar', link: `${base}/invoer#inkomen` });
  for (const l of inputs.inkomen.overig) ink.push({ veld: l.omschrijving, euro: Math.floor(l.bedrag), antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → Inkomen', status: 'klaar', link: `${base}/invoer#inkomen` });
  out.push({ key: 'inkomsten', titel: 'Inkomsten', uitleg: 'Loon en uitkeringen staan al vooraf ingevuld; hier alleen wat je zelf invult.', items: ink.length ? ink : [{ veld: 'Inkomsten naast loon en onderneming', euro: null, antwoord: 'Geen', herkomst: 'vraag', bron: 'Aanvullen → Inkomen', status: 'klaar', link: `${base}/invoer#inkomen` }] });

  // Woningen
  const ew = r.eigenWoning;
  const ewIn = inputs.eigenWoning;
  out.push({
    key: 'woning',
    titel: 'Woningen en andere onroerende zaken',
    items: ew
      ? [
          { veld: 'WOZ-waarde (peildatum 1 januari vorig jaar)', euro: e(ew.wozWaarde), antwoord: null, herkomst: 'vooraf', bron: 'WOZ-beschikking', status: ew.wozWaarde === null ? 'ontbreekt' : 'controleren', link: `${base}/invoer#woning` },
          { veld: 'Hoofdverblijf het hele jaar', euro: null, antwoord: ewIn.dagen === null ? 'Ja' : `${ewIn.dagen} dagen`, herkomst: 'zelf', bron: 'Aanvullen → Eigen woning', status: 'klaar', link: `${base}/invoer#woning` },
          { veld: 'Eigendomsdeel', euro: null, antwoord: `${ewIn.eigendomPct}%`, herkomst: 'zelf', bron: 'Aanvullen → Eigen woning', status: 'klaar', link: `${base}/invoer#woning` },
        ]
      : [{ veld: 'Eigen woning', euro: null, antwoord: 'Nee', herkomst: 'vraag', bron: 'Aanvullen → Eigen woning', status: 'klaar', link: `${base}/invoer#woning` }],
  });

  // Bankrekeningen en andere bezittingen
  const SUB: Record<string, string> = { crypto: 'Crypto', contant: 'Contant geld', uitgeleend: 'Uitgeleend geld en vorderingen', groen: 'Groene beleggingen', 'buitenlandse-rekening': 'Buitenlandse bankrekening', kapitaalverzekering: 'Kapitaalverzekering', onroerend: 'Onroerende zaak (box 3)', belegging: 'Beleggingen', bankrekening: 'Bankrekening', overig: 'Overige bezittingen' };
  const bez: ZelfItem[] = [];
  for (const l of r.box3.regels.filter((x) => x.soort === 'bank' || x.soort === 'overig')) {
    const nl = l.bron === 'firefly' && (l.iban ?? '').toUpperCase().startsWith('NL');
    const manualZelf = l.bron === 'handmatig' && l.subsoort && !['bankrekening', 'belegging'].includes(l.subsoort);
    const herkomst: Herkomst = nl || (l.bron === 'handmatig' && !manualZelf) ? 'vooraf' : 'zelf';
    bez.push({
      veld: `${l.subsoort ? `${SUB[l.subsoort] ?? l.subsoort}: ` : ''}${l.omschrijving}${l.aandeelPct < 100 ? ` (aandeel ${l.aandeelPct}%)` : ''} — waarde 1 januari`,
      euro: e(l.saldo),
      antwoord: null,
      herkomst,
      bron: l.bron === 'firefly' ? 'huishoudboekje' : l.bron === 'waardering' ? 'waardering' : 'handmatig',
      status: herkomst === 'vooraf' ? 'controleren' : 'klaar',
      link: `${base}/invoer#box3`,
    });
  }
  if (!bez.length) bez.push({ veld: 'Bankrekeningen en andere bezittingen op 1 januari', euro: null, antwoord: 'Nog niets ingevoerd', herkomst: 'vooraf', bron: 'Aanvullen → Box 3', status: 'controleren', link: `${base}/invoer#box3` });
  out.push({ key: 'bezittingen', titel: 'Bankrekeningen en andere bezittingen', uitleg: 'Nederlandse rekeningen en de meeste beleggingen staan vooraf ingevuld. Buitenlandse rekeningen, crypto, contant geld en uitgeleend geld vul je zelf in.', items: bez });

  // Schulden
  const sch = r.box3.regels.filter((x) => x.soort === 'schuld').map((l) => ({ veld: `${l.subsoort ? `${SUB[l.subsoort] ?? l.subsoort}: ` : ''}${l.omschrijving} — 1 januari`, euro: e(l.saldo), antwoord: null, herkomst: (l.bron === 'firefly' ? 'vooraf' : 'zelf') as Herkomst, bron: l.bron === 'firefly' ? 'huishoudboekje' : 'handmatig', status: 'controleren' as Status, link: `${base}/invoer#box3` }));
  if (ew) sch.unshift({ veld: 'Betaalde hypotheekrente', euro: e(ew.renteGebruikt), antwoord: null, herkomst: 'vooraf', bron: ew.renteBron === 'jaaropgave' ? 'jaaropgave' : 'huishoudboekje', status: 'controleren', link: `${base}/invoer#woning` });
  if (ewIn.financieringskosten) sch.push({ veld: 'Aftrekbare financieringskosten eigen woning', euro: Math.floor(ewIn.financieringskosten), antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → Eigen woning', status: 'klaar', link: `${base}/invoer#woning` });
  out.push({ key: 'schulden', titel: 'Hypotheken en andere schulden', items: sch.length ? sch : [{ veld: 'Schulden', euro: null, antwoord: 'Geen', herkomst: 'vraag', bron: 'Aanvullen → Box 3', status: 'klaar', link: `${base}/invoer#box3` }] });

  // Uitgaven
  const uit: ZelfItem[] = [];
  const gf = r.giften;
  if (gf.eenmaligTotaal) uit.push({ veld: 'Giften: eenmalige giften aan ANBI’s (totaal)', euro: e(gf.eenmaligTotaal), antwoord: null, herkomst: 'zelf', bron: 'transacties en historie', status: 'klaar', link: `${base}/voorinvullen#giften` });
  if (gf.periodiek) uit.push({ veld: 'Giften: periodieke giften', euro: e(gf.periodiek), antwoord: null, herkomst: 'zelf', bron: 'Aanvullen → Giften', status: 'klaar', link: `${base}/invoer#aftrek` });
  const zk = r.zorgkosten;
  if (zk.totaal) uit.push({ veld: 'Specifieke zorgkosten (niet vergoed)', euro: e(zk.totaal), antwoord: null, herkomst: 'zelf', bron: 'declaratieoverzicht en transacties', status: zk.drempel === null ? 'controleren' : 'klaar', link: `${base}/voorinvullen#zorg` });
  const lr = r.lijfrente;
  if (lr.totaal) uit.push({ veld: 'Lijfrentepremie', euro: e(lr.totaal), antwoord: null, herkomst: 'zelf', bron: 'transacties', status: lr.ruimte === null ? 'controleren' : 'klaar', link: `${base}/invoer#lijfrente` });
  if (r.alimentatie.totaalEuro) uit.push({ veld: 'Betaalde partneralimentatie', euro: r.alimentatie.totaalEuro, antwoord: null, herkomst: 'zelf', bron: 'transacties', status: 'klaar', link: `${base}/invoer#overig` });
  out.push({ key: 'uitgaven', titel: 'Uitgaven', uitleg: 'Vul de bedragen in; het aangifteprogramma past de drempels zelf toe.', items: uit.length ? uit : [{ veld: 'Aftrekbare uitgaven', euro: null, antwoord: 'Geen', herkomst: 'vraag', bron: 'Voorinvullen', status: 'klaar' }] });

  // Aanvullende vragen
  out.push({
    key: 'aanvullend',
    titel: 'Aanvullende vragen',
    items: [{ veld: 'Voorlopige aanslag', euro: null, antwoord: 'Staat vooraf ingevuld', herkomst: 'vooraf', bron: 'Belastingdienst', status: 'controleren' }],
  });

  const all = out.flatMap((o) => o.items);
  return {
    year,
    onderdelen: out,
    telling: { zelf: all.filter((i) => i.herkomst !== 'vooraf').length, vooraf: all.filter((i) => i.herkomst === 'vooraf').length, ontbreekt: all.filter((i) => i.status === 'ontbreekt').length },
  };
}

function dmy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}-${Number(m)}-${y}`;
}
