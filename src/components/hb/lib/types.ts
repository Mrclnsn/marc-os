/** Shapes of the backend's IB API (see backend/src/ib). Input in euros, report lines in cents unless named *Euro. */

export interface Line {
  omschrijving: string;
  bedrag: number;
}

export interface Vergelijking {
  eigenWoningForfait?: number;
  eigenWoningKosten?: number;
  hillenAftrek?: number;
  eigenWoningSaldo?: number;
  giftenAftrek?: number;
  zorgkostenAftrek?: number;
  lijfrenteAftrek?: number;
  alimentatie?: number;
  box3Banktegoeden?: number;
  box3OverigeBezittingen?: number;
  box3Schulden?: number;
  box3Rendementsgrondslag?: number;
  box3Grondslag?: number;
  box3Voordeel?: number;
  box3Belasting?: number;
  dividendbelasting?: number;
  loon?: number;
  belastbareWinst?: number;
}
export type VergelijkingKey = keyof Vergelijking;

export interface TaxYearInputs {
  fiscalPartner: boolean;
  partner: { soort: 'geen' | 'heel-jaar' | 'deel'; vanaf: string | null; tot: string | null; inkomen: number | null; verdelingPct: number };
  kinderen: { naam: string; geboortedatum: string; zesMaandenOpAdres: boolean; coOuderschap: boolean }[];
  drempelinkomen: number | null;
  aowLeeftijd: boolean;
  inkomen: {
    loon: (Line & { loonheffing: number })[];
    winstUitOnderneming: number | null;
    overig: Line[];
    overigeWerkzaamheden: { omschrijving: string; opbrengst: number; kosten: number }[];
    alimentatieOntvangen: number;
  };
  onderneming: {
    winst: number | null;
    urencriterium: boolean;
    starter: boolean;
    uren: number | null;
    correcties: {
      commercieleWinst: number | null;
      gemengdeKosten: number;
      gemengdMethode: 'gunstigst' | '80' | 'drempel';
      bijtellingAuto: number;
      investeringen: number;
      investeringsaftrek: number | null;
      overige: Line[];
    };
  };
  eigenWoning: {
    heeftEigenWoning: boolean;
    wozWaarde: number | null;
    dagen: number | null;
    renteJaaropgave: number | null;
    overigeKosten: number;
    financieringskosten: number;
    eigendomPct: number;
  };
  giften: { periodiek: number; extraEenmalig: Line[] };
  zorgkosten: { extra: Line[]; vergoed: number };
  lijfrente: {
    extra: number;
    ruimte: number | null;
    rekenhulp: { inkomenVorigJaar: number | null; factorA: number | null; onbenut: number };
  };
  dividend: { extraBruto: number; extraBelasting: number };
  alimentatie: { extra: number };
  box3: { rekeningen: Record<string, { soort: 'bank' | 'overig' | 'schuld' | 'uitsluiten'; aandeel: number }> };
  vergelijking: Vergelijking;
  notities: string;
}

export interface InputsResponse {
  inputs: TaxYearInputs;
  status: 'open' | 'ingediend';
  updatedAt: string | null;
}

export interface ManualAsset {
  id: number;
  year: number;
  kind: AssetKind;
  description: string;
  amount_cents: number;
  share_pct: number;
  note: string | null;
  subkind?: AssetSubkind | null;
}

export type AssetSubkind = 'bankrekening' | 'buitenlandse-rekening' | 'belegging' | 'groen' | 'crypto' | 'contant' | 'uitgeleend' | 'kapitaalverzekering' | 'onroerend' | 'overig' | 'studieschuld' | 'consumptief' | 'andere-schuld';
export type AssetKind = 'bank' | 'overig' | 'schuld' | 'uitsluiten';

export interface YearsResponse {
  years: { year: number; status: string; updated_at: string; last_report_id: number | null }[];
  supported: number[];
  ledgerStart: string;
  overview: YearOverview[];
  /** Years with a Moneybird fetch (the Onderneming tab). */
  onderneming?: number[];
}

export interface YearOverview {
  year: number;
  state: 'ingediend' | 'klaar' | 'loopt' | 'toekomst';
  started: boolean;
  updatedAt: string | null;
  documents: number;
  lastReportId: number | null;
  opensOn: string;
  deadline: string;
}

export interface CheckItem {
  status: 'ok' | 'todo' | 'let-op';
  tekst: string;
}

export interface ComparisonLine {
  key: VergelijkingKey;
  groep: string;
  post: string;
  toelichting: string;
  berekendEuro: number | null;
  ingediendEuro: number | null;
  verschilEuro: number | null;
  ok: boolean | null;
}

export interface PresentedSection {
  title: string;
  rows: { label: string; value: string; open: boolean; emphasis: 'subtotal' | 'total' | null; note: string | null }[];
}

export interface Box3Line {
  bron: 'firefly' | 'handmatig' | 'waardering';
  omschrijving: string;
  soort: AssetKind;
  saldo: number;
  aandeelPct: number;
  telt: number;
}

export interface TaggedItem {
  journalId: number | null;
  historyId?: number;
  source: 'firefly' | 'historie';
  date: string;
  type: string;
  description: string;
  counterparty: string | null;
  cents: number;
}

export interface IbReport {
  year: number;
  generatedAt: string;
  coverage: { from: string; to: string } | null;
  coverageComplete: boolean;
  ledgerStart: string;
  inkomen: { totaalBekend: number; winstUitOnderneming: number | null; loonheffing: number };
  onderneming: null | {
    correcties: null | {
      commercieleWinst: number;
      gemengdeKosten: number;
      gemengdMethode: '80' | 'drempel';
      gemengdBijtelling: number;
      gemengdAlternatief: number;
      bijtellingAuto: number;
      overigeTotaal: number;
      investeringen: number;
      investeringsaftrek: number;
      investeringsaftrekBron: 'kia' | 'handmatig' | null;
      fiscaleWinst: number;
    };
    winst: number;
    urencriterium: boolean;
    uren: number | null;
    zelfstandigenaftrek: number;
    startersaftrek: number;
    ondernemersaftrek: number;
    nietBenut: number;
    mkbWinstvrijstelling: number;
    belastbareWinst: number;
  };
  eigenWoning: null | {
    wozWaarde: number | null;
    forfait: number | null;
    renteFirefly: number;
    renteGebruikt: number;
    renteBron: 'jaaropgave' | 'firefly';
    hillenAftrek: number;
    saldoEuro: number | null;
  };
  giften: { eenmaligFirefly: number; eenmaligTotaal: number; drempel: number | null; aftrekEuro: number | null };
  zorgkosten: { firefly: number; totaal: number; drempel: number | null; aftrekEuro: number | null };
  lijfrente: {
    firefly: number;
    extra: number;
    totaal: number;
    ruimte: number | null;
    ruimteBron: 'handmatig' | 'rekenhulp' | null;
    rekenhulp: Jaarruimte;
    aftrekEuro: number;
  };
  dividend: { brutoFirefly: number; extraBruto: number; bruto: number; belastingFirefly: number; extraBelasting: number; belasting: number; belastingEuro: number };
  alimentatie: { firefly: number; totaalEuro: number };
  box3: {
    peildatum: string;
    bronFirefly: boolean;
    regels: Box3Line[];
    bank: number;
    overig: number;
    schulden: number;
    rendementsgrondslagEuro: number;
    grondslagEuro: number;
    voordeelEuro: number;
    belastingEuro: number;
    uitgesloten: number;
  };
  documenten: { totaal: number; perVeld: { veld: DocumentField; label: string; namen: string[] }[]; zonderDocument: { veld: DocumentField; label: string }[] };
  historie: null | {
    periode: { from: string | null; to: string | null };
    rekeningen: { name: string; from: string; to: string; count: number }[];
    open: number;
    bevestigd: number;
    afgewezen: number;
    perTag: Record<string, { aantal: number; cents: number }>;
  };
  proef: ComparisonLine[];
  checklist: CheckItem[];
  transacties: Record<string, TaggedItem[]>;
  parameters: { year: number; provisional: string[] };
  sections: PresentedSection[];
}

export interface Jaarruimte {
  inkomen: number | null;
  inkomenBron: 'invoer' | 'vorig jaar' | null;
  premiegrondslag: number | null;
  factorA: number | null;
  jaarruimte: number | null;
  onbenut: number;
  maxReservering: number;
  reserveringBruikbaar: number;
  benutJaarruimte: number;
  benutReservering: number;
  nietBenut: number | null;
}

// ---- documents and history (phase 3b) --------------------------------------------

export type DocumentKind = 'loon' | 'onderneming' | 'bank' | 'belegging' | 'zorg' | 'hypotheek' | 'woz' | 'lijfrente' | 'pensioen' | 'gift' | 'schuld' | 'belastingdienst' | 'overig';
export type DocumentField = string;

export interface TaxDocument {
  id: number;
  year: number;
  kind: DocumentKind;
  sender: string;
  title: string | null;
  filename: string;
  mime: string;
  size: number;
  note: string | null;
  uploaded_at: string;
  slot: string | null;
  fields: DocumentField[];
}

export interface RequiredSlot {
  key: string;
  group: string;
  title: string;
  why: string;
  where: string;
  need: 'nodig' | 'aanbevolen';
  kind: DocumentKind;
  sender: string;
  fields: DocumentField[];
  status: 'aanwezig' | 'ontbreekt' | 'nvt';
  documents: { id: number; filename: string; sender: string }[];
  skipNote: string | null;
}

export interface RequiredResponse {
  situation: { value: Record<string, boolean>; set: Record<string, boolean> };
  situationKeys: { key: string; label: string }[];
  slots: RequiredSlot[];
}

export interface DocumentsMeta {
  kinds: { kind: DocumentKind; label: string; fields: DocumentField[] }[];
  fields: { field: DocumentField; label: string }[];
  maxBytes: number;
}

export interface DocumentsResponse {
  documents: TaxDocument[];
  perField: Record<string, number>;
  missingFromLastYear: { sender: string; kind: DocumentKind }[];
  extracts: Record<string, ExtractSummary>;
}

export interface ExtractSummary {
  status: 'ok' | 'geen-tekst' | 'fout' | 'niet-ondersteund';
  error: string | null;
  warnings: string[];
  type: string | null;
}

export interface DocumentExtract {
  documentId: number;
  status: ExtractSummary['status'];
  error: string | null;
  pages: number | null;
  extractedAt: string;
  result: null | { recognized: { type: string } & Record<string, unknown>; years: number[]; pairs: { label: string; cents: number; page: number }[]; warnings: string[] };
}

export interface HistoryItem {
  id: number;
  year: number;
  ext_key: string;
  date: string;
  type: 'withdrawal' | 'deposit' | 'transfer';
  description: string;
  counterparty: string | null;
  account: string | null;
  amount_cents: number;
  category: string | null;
  suggested_tag: string | null;
  reason: 'tag' | 'trefwoord' | 'tegenpartij' | 'categorie' | 'anbi' | 'zorgverlener' | 'partij' | 'handmatig' | 'taalmodel';
  status: 'open' | 'bevestigd' | 'afgewezen';
  tag: string | null;
  decided_at: string | null;
  /** Why the language model chose this (reason taalmodel). */
  note?: string | null;
}

export interface HistoryResponse {
  import: null | {
    year: number;
    imported_at: string;
    source: string;
    period_from: string | null;
    period_to: string | null;
    accounts: { name: string; from: string; to: string; count: number; bron?: 'dump' | 'bankbestand'; saldo1jan?: number }[];
    candidates: number;
  };
  items: HistoryItem[];
  ledgerStart: string;
  tags: string[];
}

export type AccountSoort = 'betaal' | 'spaar' | 'belegging' | 'lijfrente' | 'zakelijk' | 'kas' | 'tegoed';

export interface Valuation {
  id: number;
  date: string;
  valueCents: number;
  source: 'handmatig' | 'jaaropgave' | 'export';
  documentId: number | null;
  note: string | null;
  documentSender: string | null;
  documentYear: number | null;
}

export interface FireflyAccount {
  id: string;
  name: string;
  type: string;
  role: string | null;
  liabilityType: string | null;
  iban: string | null;
  balance: string;
}

// ---- transactions and review (phase 3) ----------------------------------------

export interface FlatTx {
  groupId: number;
  journalId: number;
  date: string;
  type: string;
  description: string;
  account: string | null;
  accountId: string | null;
  toAccount: string | null;
  toAccountId: string | null;
  counterparty: string | null;
  counterpartyIban: string | null;
  cents: number;
  category: string | null;
  budget: string | null;
  tags: string[];
  notes: string | null;
}

export interface Meta {
  categories: string[];
  missingCategories: string[];
  ibTags: string[];
  accounts: { id: string; name: string; iban: string | null; role: string | null; balance: string }[];
  ledgerStart: string;
  today: string;
}

export interface TransactionsResponse {
  start: string;
  end: string;
  counts: { all: number; none: number; ib: number };
  totals: { inCents: number; outCents: number };
  items: FlatTx[];
}

export type SuggestionSource = 'historie' | 'startlijst' | 'llm' | 'geen';

export interface Suggestion {
  source: SuggestionSource;
  category: string | null;
  ibTag: string | null;
  confidence: string | null;
  reason: string;
  pending: boolean;
  shared: { counterparty: string; description: string; euros: number; kind: string } | null;
  /** Why the language model chose the IB tag, or that it is judging. */
  ibNote?: string | null;
  ibPending?: boolean;
}

export interface QueueItem {
  id: number;
  reasons: ('uncategorized' | 'ib_candidate')[];
  createdAt: string;
  tx: FlatTx;
  suggestion: Suggestion;
}

export interface LlmStatus {
  enabled: boolean;
  skipPersons: boolean;
  keyPresent: boolean;
  model: string;
  limit: number;
  usedToday: number;
  /** Demo environment: suggestions are filled in beforehand, nothing is asked. */
  demo?: boolean;
}

export interface QueueResponse {
  items: QueueItem[];
  stats: { month: string; total: number; automatic: number; automaticPct: number | null };
  llm: LlmStatus;
}

export interface RulePreview {
  triggers: { type: string; value: string }[];
  count: number;
  examples: { date: string; counterparty: string | null; description: string; cents: number; category: string | null }[];
}

export interface StarterEntry {
  id: number;
  cp_key: string;
  name: string;
  iban: string | null;
  kind: 'uitgave' | 'inkomst';
  count: number;
  total_cents: number;
  last_date: string | null;
  category: string | null;
  suggested: string | null;
  reason: string | null;
  person: boolean;
}

export interface AccountView {
  id: string;
  name: string;
  iban: string | null;
  kind: 'asset' | 'liability';
  role: string | null;
  active: boolean;
  balanceCents: number;
  openingCents: number | null;
  openingDate: string | null;
  bank: string | null;
  method: 'psd2' | 'handmatig' | null;
  lastTransaction: string | null;
  firstTransaction: string | null;
  includeNetWorth: boolean;
}

export interface AccountsResponse {
  today: string;
  ledgerStart: string;
  totalCents: number;
  accounts: AccountView[];
  /** Kind per Firefly account id (phase 3b): betaal, spaar, belegging, lijfrente. */
  kinds?: Record<string, AccountSoort>;
}

export interface AccountTransactionsResponse {
  account: AccountView;
  start: string;
  end: string;
  startCents: number;
  endCents: number;
  inCents: number;
  outCents: number;
  items: (FlatTx & { delta: number; balanceAfter: number })[];
}

// ---- Voorinvullen (step 1 of the return) ------------------------------------------------

export interface PrefillItem {
  key: string;
  tag: string;
  date: string;
  description: string;
  counterparty: string | null;
  cents: number;
  source: 'firefly' | 'historie' | 'declaratie';
  counts: boolean;
  note: string | null;
  reviewed: boolean;
  zorg?: ZorgBank;
}

/** An amount read from a document, with the line it came from. */
export interface Found {
  cents: number;
  page: number;
  text: string;
}

export interface ZorgBank {
  status: 'verzekeraar' | 'declaratie' | 'factuur' | 'factuur-nodig';
  regel?: string;
  factuur?: { documentId: number; filename: string; totaalCents: number | null; klopt: boolean | null };
}

export interface ZorgRegel {
  datum: string | null;
  zorgverlener: string | null;
  omschrijving: string | null;
  gedeclareerd: number | null;
  vergoed: number | null;
  eigenRisico: number | null;
  eigenBijdrage: number | null;
  nietVergoed: number | null;
  status?: string | null;
  voorstel: number;
  page: number;
  text: string;
}

export interface DocProposals {
  bank: { documentId: number; sender: string; filename: string; iban: string | null; saldoBegin: Found | null; saldoEind: Found | null; rente: Found | null }[];
  loon: { documentId: number; sender: string; filename: string; werkgever: string | null; loon: Found | null; loonheffing: Found | null }[];
  belegging: { documentId: number; sender: string; filename: string; waardeBegin: Found | null; waardeEind: Found | null; dividend: Found | null; dividendbelasting: Found | null; bronbelasting: Found | null }[];
  zorg: { documentId: number; sender: string; filename: string; verzekeraar: string | null; kolommen: boolean; regels: ZorgRegel[] }[];
  via: { documentId: number; filename: string; posten: { key: string; label: string; section: string | null; cents: number; page: number; text: string }[] }[];
  facturen: { documentId: number; filename: string; itemKey: string; totaal: Found | null }[];
  unread: { documentId: number; filename: string; sender: string; status: string; error: string | null; warnings: string[] }[];
}

export interface PrefillRubriek {
  key: 'onderneming' | 'loon' | 'bank' | 'beleggingen' | 'zorg' | 'lijfrente' | 'giften' | 'woning' | 'schulden' | 'belastingdienst';
  title: string;
  active: boolean;
  bron: string;
  items: PrefillItem[];
  slots: RequiredSlot[];
  open: { slots: number; review: number; proposals: number };
}

export interface PrefillResponse {
  year: number;
  ledgerStart: string;
  situation: { value: Record<string, boolean>; set: Record<string, boolean> };
  history: { periodFrom: string | null; periodTo: string | null; open: number } | null;
  moneybird: {
    configured: boolean;
    year: null | {
      fetchedAt: string;
      administration: string;
      netProfit: number;
      hours: number | null;
      voorstel: {
        gemengd: { cents: number; lines: { name: string; cents: number }[] };
        boetes: { name: string; cents: number }[];
        investeringen: { cents: number; items: { name: string; date: string; cents: number }[]; teKlein: { name: string; cents: number }[] };
        desinvesteringen: { name: string; cents: number }[];
        signalen: string[];
      };
    };
  };
  onderneming: TaxYearInputs['onderneming'];
  banks: { id: string; name: string; iban: string | null; bank: string | null; saldo: number | null; saldoBron: 'bankkoppeling' | 'historie' | 'bankbestand' | 'document' | null; nietInBox3?: boolean; bronDocument?: string | null; ontbreekt?: { from: string; to: string }[]; uitleg: string | null; inBox3: number | null }[];
  bankBalancesFromFirefly: boolean;
  employers: { name: string; cents: number; count: number }[];
  newEmployers: { name: string; cents: number; count: number }[];
  loonLines: string[];
  rubrieken: PrefillRubriek[];
  documenten: DocProposals;
  zorg: { declaraties: { key: string; documentId: number; filename: string; verzekeraar: string | null; regel: ZorgRegel; gekoppeld: string | null }[]; factuurNodig: number; zonderBewijs: number };
}

// --- Aangifte: the Belastingdienst fields for the ondernemer -------------------------------------
export type BdHow = 'eigen keuze' | 'RGS' | 'soort en naam';
export interface BdWvField {
  key: string;
  section: string;
  label: string;
  side: 'baat' | 'last';
  euro: number;
  sources: { ledgerId: string | null; name: string; cents: number; how: BdHow; rgs: string | null }[];
}
export interface BdBalansField {
  key: string;
  side: 'activa' | 'passiva';
  group: string;
  label: string;
  begin: number;
  end: number;
  sources: { ledgerId: string; name: string; begin: number; end: number; how: BdHow; rgs: string | null }[];
}
export interface BdBalansSide {
  groups: { group: string; fields: BdBalansField[] }[];
  begin: number;
  end: number;
}
export interface OndernemingAangifte {
  year: number;
  available: boolean;
  reason?: string;
  administration?: string;
  fetchedAt?: string;
  needsRefetch?: boolean;
  wv?: { sections: { key: string; title: string; fields: BdWvField[]; totaal: number }[]; saldo: number; moneybird: number };
  balans?: null | { activa: BdBalansSide; passiva: BdBalansSide };
  kia?: { investeringen: number; aftrek: number; bron: 'kia' | 'handmatig' | 'geen'; items: { name: string; date: string; euro: number }[]; teKlein: { name: string; euro: number }[] };
  prive?: null | {
    vermogenBegin: number;
    vermogenEind: number;
    winst: number;
    saldo: number;
    onttrekkingen: number;
    stortingen: number;
    splitsing: 'moneybird' | 'saldo';
    verschil: number;
    bijtellingAuto: number;
    priveRekeningen: { name: string; mutatie: number; onttrekking: number; storting: number }[];
  };
  nietAftrekbaar?: { regels: { omschrijving: string; euro: number }[]; totaal: number; ingevuld: boolean };
  reserves?: { regels: { label: string; begin: number; end: number; mutatie: number }[] };
  winst?: null | {
    correcties: null | { commercieleWinst: number; gemengdBijtelling: number; bijtellingAuto: number; overigeTotaal: number; investeringsaftrek: number; fiscaleWinst: number };
    winst: number;
    urencriterium: boolean;
    zelfstandigenaftrek: number;
    startersaftrek: number;
    ondernemersaftrek: number;
    mkbWinstvrijstelling: number;
    belastbareWinst: number;
  };
  ledgers?: { id: string | null; name: string; where: 'wv' | 'balans'; field: string; how: BdHow; rgs: string | null; euro: number }[];
  checks?: { ok: boolean; tekst: string }[];
  fields?: { wv: { key: string; label: string; section: string }[]; balans: { key: string; label: string; group: string }[] };
}
