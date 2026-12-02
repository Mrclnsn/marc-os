import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { PageHead } from '../../components/Shell';
import { get } from '../../lib/api';
import type { VergelijkingKey, YearsResponse } from '../../lib/types';

export function useYears() {
  return useQuery({ queryKey: ['ib-years'], queryFn: () => get<YearsResponse>('/api/hb/ib/years') });
}

export function useYear(): number {
  const { year } = useParams();
  return Number(year);
}

export type AangifteTab = 'voorinvullen' | 'invoer' | 'documenten' | 'historie' | 'rapport' | 'onderneming' | 'zelf-invullen';

/** Whether a year starts before the ledger, so its first months come from the old history. */
export function hasHistory(year: number, ledgerStart: string | undefined): boolean {
  return Boolean(ledgerStart && `${year}-01-01` < ledgerStart);
}

/** Page head shared by the Aangifte pages: year picker and the tabs. */
export function AangifteHead({ year, tab, confirmLeave }: { year: number; tab: AangifteTab; confirmLeave?: () => boolean }) {
  const years = useYears();
  const navigate = useNavigate();
  const supported = years.data?.supported ?? [year];
  const status = years.data?.years.find((y) => y.year === year)?.status;
  return (
    <PageHead kicker={`Inkomstenbelasting · belastingjaar${status === 'ingediend' ? ' · ingediend' : ''}`} title={`Aangifte ${year}`}>
      <Link
        className="btn sm ghost"
        to="/aangifte"
        onClick={(e) => {
          if (confirmLeave && !confirmLeave()) e.preventDefault();
        }}
      >
        ← Alle jaren
      </Link>
      <select
        className="ctl strong"
        aria-label="Belastingjaar"
        value={year}
        onChange={(e) => {
          if (confirmLeave && !confirmLeave()) return;
          navigate(`/aangifte/${e.target.value}/${tab}`);
        }}
      >
        {supported.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      <nav className="tabs" aria-label="Aangifte">
        {(
          [
            ['voorinvullen', '1 Voorinvullen'],
            ['invoer', '2 Aanvullen'],
            ['rapport', '3 Rapport en proef'],
            ['zelf-invullen', 'Wat vul je zelf in'],
            ...(years.data?.onderneming?.includes(year) ? ([['onderneming', 'Onderneming']] as const) : []),
            ['documenten', 'Documenten'],
            ...(hasHistory(year, years.data?.ledgerStart) ? ([['historie', 'Historie']] as const) : []),
          ] as const
        ).map(([t, label]) => (
          <NavLink key={t} to={`/aangifte/${year}/${t}`} onClick={(e) => confirmLeave && !confirmLeave() && e.preventDefault()}>
            {label}
          </NavLink>
        ))}
      </nav>
    </PageHead>
  );
}

/** Where on the input page each compared line comes from (for "Invoer aanpassen" links). */
export const SOURCE_ANCHOR: Record<VergelijkingKey, string> = {
  loon: 'inkomen',
  belastbareWinst: 'inkomen',
  eigenWoningForfait: 'woning',
  eigenWoningKosten: 'woning',
  hillenAftrek: 'woning',
  eigenWoningSaldo: 'woning',
  giftenAftrek: 'aftrek',
  zorgkostenAftrek: 'aftrek',
  lijfrenteAftrek: 'overig',
  alimentatie: 'overig',
  box3Banktegoeden: 'box3',
  box3OverigeBezittingen: 'box3',
  box3Schulden: 'box3',
  box3Rendementsgrondslag: 'box3',
  box3Grondslag: 'box3',
  box3Voordeel: 'box3',
  box3Belasting: 'box3',
  dividendbelasting: 'dividend',
};

/** A hint per compared line: what to check when it differs. */
export const DIFF_HINT: Record<VergelijkingKey, string> = {
  loon: 'Controleer het fiscaal loon (kolom 14 of "loon voor de loonheffing") op elke jaaropgave; het aangifteprogramma vult dit vooraf in.',
  belastbareWinst: 'Controleer de fiscale winst uit de jaarcijfers, het urencriterium (zelfstandigenaftrek) en of het aangifteprogramma posten meeneemt die de app niet rekent (investeringsaftrek, bijtelling auto).',
  eigenWoningForfait: 'Controleer de WOZ-waarde (peildatum 1 januari van het jaar ervoor) en het aantal dagen dat de woning hoofdverblijf was.',
  eigenWoningKosten: 'Controleer de betaalde rente op de jaaropgave van de geldverstrekker (soms zijn er twee leningdelen of twee jaaropgaven) en de overige kosten.',
  hillenAftrek: 'De Hillen-aftrek volgt uit forfait min kosten en het percentage van het jaar. Controleer eerst forfait en kosten.',
  eigenWoningSaldo: 'Volgt uit forfait, kosten en Hillen. Los eerst die verschillen op.',
  giftenAftrek: 'Controleer het drempelinkomen, de eenmalige giften (alleen ANBI) en de periodieke giften.',
  zorgkostenAftrek: 'De app rekent de verhoging (40% of 113%) niet mee. Controleer ook het drempelinkomen en de vergoedingen.',
  lijfrenteAftrek: 'Controleer de premie en de jaarruimte/reserveringsruimte.',
  alimentatie: 'Controleer de betaalde partneralimentatie.',
  box3Banktegoeden: 'Controleer de saldi op 1 januari per jaaropgave, en het aandeel bij gezamenlijke rekeningen.',
  box3OverigeBezittingen: 'Controleer de waarde van beleggingen en overige bezittingen op 1 januari.',
  box3Schulden: 'Controleer de schulden op 1 januari (de eigenwoningschuld hoort in box 1).',
  box3Rendementsgrondslag: 'Volgt uit bezittingen en schulden. Los eerst die verschillen op.',
  box3Grondslag: 'Rendementsgrondslag min heffingsvrij vermogen. Controleer of je het hele jaar een fiscale partner had.',
  box3Voordeel: 'Controleer de percentages van het forfaitaire rendement en de afronding in params.ts.',
  box3Belasting: 'Volgt uit het voordeel en het tarief van het jaar.',
  dividendbelasting: 'Controleer het jaaroverzicht van de broker: alleen Nederlandse dividendbelasting telt als voorheffing, niet de buitenlandse bronbelasting.',
};
