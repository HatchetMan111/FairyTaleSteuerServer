/** API-Typen der Steuererklärung (Ausschnitt der von der Oberfläche genutzten Antworten). */

export interface EntityCapabilities {
  taxFiling?: boolean;
  vatReturn?: boolean;
  incomeTax?: boolean;
  tradeTax?: boolean;
  electronicFiling?: boolean;
  taxAccount?: boolean;
  taxForecast?: boolean;
  taxDeadlines?: boolean;
}

export interface EntityMeta {
  id: string;
  name: string;
  kind: string;
  hasElster: boolean;
  hasEst: boolean;
  taxModule?: string;
  capabilities?: EntityCapabilities;
  years: number[];
  defaultYear: number;
  accountCount: number;
  demo?: boolean;
}

export interface Meta {
  entities: EntityMeta[];
  defaultEntity?: string | null;
  paperlessUrl?: string | null;
  assistant: boolean;
  assistantOffered: boolean;
}

export interface HomeAccount {
  name: string;
  initials: string;
  balance: number;
  source: string;
}

export interface HomeTask {
  title: string;
  sub: string;
  tone?: string;
  kind?: string;
  ref?: string;
  handlung?: {
    id?: string;
    label?: string;
    target?: { art?: string; dialog?: string; ref?: string };
  };
}

export interface HomeModel {
  year: number;
  kpis: {
    income: number;
    expense: number;
    profit: number;
    tax: { total: number; label: string };
  };
  profitSparkline?: number[];
  monthly?: {
    labels: string[];
    income: number[];
    expense: number[];
  };
  categories?: Array<{ name: string; amount: number }>;
  liquidity?: {
    now: number;
    series?: number[];
    accounts: HomeAccount[];
  };
  tasks?: HomeTask[];
}

export interface ReceiptInfo {
  docId: number | null;
  title: string | null;
  invoiceNumber: string | null;
  net: number | null;
  gross: number | null;
  vat: number | null;
}

export interface MatchedRule {
  id?: string;
  label?: string;
  art?: string;
  auffang?: boolean;
}

export interface TxRow {
  id: string;
  accountKey: string;
  bookingDate: string;
  counterparty: string;
  purpose?: string;
  amount: number;
  kind: string;
  source: string;
  category: string;
  kz?: string;
  rule?: string;
  matchedRule?: MatchedRule;
  counterpartyIban?: string;
  net: number;
  vat: number;
  gross: number;
  receipt: ReceiptInfo | null;
  account?: string;
  raw?: Record<string, unknown>;
  included?: boolean;
}

export interface EuerTotals {
  incomeNet: number;
  outputVat: number;
  expenseNet: number;
  inputVat: number;
  profit: number;
  vatPayable: number;
  nachtraeglichNet?: number;
}

export interface EuerCoverage {
  transactions: number;
  classifiedByDocument: number;
  classifiedByRule: number;
  classifiedByManual: number;
  unclassified?: Array<{
    id: string;
    bookingDate: string;
    amount: number;
    counterparty: string;
    purpose?: string;
  }>;
  activeFrom?: string;
  activeTo?: string;
  outsidePeriod?: unknown[];
}

export interface TransactionsResponse {
  year: number;
  rows: TxRow[];
  totals: EuerTotals;
  coverage: EuerCoverage;
  aufgabe: TxRow[];
}

export interface AggregateRow {
  category: string;
  bucket: string;
  kz: string;
  kind: string;
  count: number;
  net: number;
  vat: number;
  gross: number;
}

export interface EuerResponse {
  aggregate: {
    year: number;
    basis: string;
    adjustmentsApplied: boolean;
    income: AggregateRow[];
    expenses: AggregateRow[];
    neutral: AggregateRow[];
    totals: EuerTotals;
    coverage: EuerCoverage;
    reverseCharge?: {
      abs1Base: number;
      abs1Tax: number;
      abs2Base: number;
      abs2Tax: number;
      deductibleVat: number;
      count: number;
    };
  };
  kennzahlen: Array<{
    kz: string;
    label: string;
    kind: string;
    amount: number;
  }>;
}

export interface DmsDocument {
  id: string;
  dms: string;
  title: string;
  correspondent: string | null;
  documentType: string | null;
  direction: string | null;
  created: string | null;
  added: string | null;
  tags: string[];
  invoiceNumber: string | null;
  net: number | null;
  gross: number | null;
  vat: number | null;
  linkedTxIds: string[];
  mimeType: string | null;
  pageCount: number | null;
  ocrText: string | null;
  ocrSource: string | null;
  aiNote: string | null;
  paymentStatus: string | null;
  dueDate: string | null;
  amountToPay: number | null;
  invoiceKind: string | null;
  invoiceKindReason: string | null;
  category: string | null;
  ruleOrigin: string | null;
  origin: string | null;
}

export interface DocumentsResponse {
  dmsKind: 'builtin' | 'paperless' | string;
  documents: DmsDocument[];
}

export interface WizardStep {
  id: string;
  title: string;
  tab?: string;
  status: 'ok' | 'warn' | 'blocked' | 'info' | string;
  headline: string;
  details: string[];
  actions?: Array<{ label: string; view: string }>;
}

export interface WizardForm {
  form: 'euer' | 'uste' | 'gewst' | 'feststellung' | 'est' | string;
  title: string;
  figures: Array<{ label: string; value: string }>;
  canExport: boolean;
  blockedReason?: string;
}

export interface WizardEstTheme {
  key: string;
  title: string;
  amount: number;
  impact: number;
  status: string;
  hint: string;
  items: Array<{ label: string; value: string }>;
}

export interface WizardPlan {
  entityId: string;
  year: number;
  ready: boolean;
  steps: WizardStep[];
  forms: WizardForm[];
  summary?: {
    primary: { label: string; amount: number; kind: 'payment' | 'refund' | string };
    context: string;
    secondary: Array<{ label: string; amount: number }>;
  };
  est?: {
    waterfall: Array<{ label: string; value: string; emphasis?: string }>;
    themes: WizardEstTheme[];
  };
}

export interface CrossCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error' | 'info' | string;
  detail: string;
  expected?: number;
  actual?: number;
  delta?: number;
}

export interface CrossChecksResponse {
  checks: CrossCheck[];
  summary: {
    ok: number;
    warn: number;
    error: number;
    info: number;
    status: string;
    clean: boolean;
  };
}

export interface UsteAggregate {
  year: number;
  net_19: number;
  lieferungenSonstLeistungen_19?: number;
  wertabgabeLieferung_19?: number;
  wertabgabeSonstige_19?: number;
  net_7: number;
  net_0: number;
  vat_out: number;
  vat_in: number;
  vatPayable: number;
  prepaidVat: number;
  closingBalance: number;
}

export interface GewstReport {
  result: {
    sumHinzurechnungen: number;
    sumKuerzungen: number;
    gewerbeertrag: number;
    gewerbeertragRounded: number;
    freibetrag: number;
    bemessungsgrundlage: number;
    steuermesszahl: number;
    messbetrag: number;
    gewerbesteuer: number;
  };
}

export interface FeststellungReport {
  result: {
    year: number;
    totalProfit: number;
    festgestellteEinkuenfte: number;
    aufgabegewinn: number;
    einkuenfteGesamt: number;
    allocations: Array<{
      gesellschafter: { id?: string; name: string; steuerId?: string; quote?: number };
      laufenderAnteil: number;
      sonderbetriebsausgaben: number;
      profitShare: number;
      aufgabegewinnAnteil: number;
      gesamtAnteil?: number;
    }>;
  };
}

export interface UstvaQuarter {
  quarter: number;
  aggregate: {
    net_19: number;
    net_7: number;
    vat_out: number;
    vat_in: number;
    outgoing_count: number;
    incoming_count: number;
    reverseCharge?: {
      abs1Base: number;
      abs1Tax: number;
      abs2Base: number;
      abs2Tax: number;
      deductibleVat: number;
      count: number;
    };
  };
  zahllast: number;
  outgoing: unknown[];
  incoming: unknown[];
  missingBmfRates: Array<{ id: number; currency: string; month: string }>;
}

export interface AccountConnection {
  accountKey: string;
  source: string;
  count: number;
  firstDate: string | null;
  lastDate: string | null;
  totalIn: number;
  totalOut: number;
  net: number;
  ref: string;
  entityId?: string;
  entityName?: string;
  live: boolean;
  lastSyncedAt?: string;
}

export interface AccountsResponse {
  accounts: AccountConnection[];
  connectors: {
    qonto: { configured: boolean; env: string };
    fints: { accounts: string[] };
  };
}

export interface ImportResult {
  format: string;
  batchId?: string;
  reports?: Array<{
    accountKey: string;
    iban?: string;
    files?: number;
    parsed?: number;
    imported?: number;
    added?: number;
    updated?: number;
    total?: number;
    skippedInWindow?: number;
    note?: string;
  }>;
  enrich?: { matched: number; updated: number; accounts: number };
  rebuilding?: boolean;
}

export interface SyncStatus {
  status: 'idle' | 'running' | 'done' | 'error' | string;
  reports?: Array<{ accountKey: string; added: number; total: number; error?: string }>;
  error?: string;
}

export interface Reconciliation {
  period?: { from: string; to: string };
  store?: {
    total: number;
    matched_to_document: number;
    no_receipt_needed: number;
    receipt_missing: number;
  };
  paperless?: {
    total: number;
    with_store_match: number;
    without_store_match: number;
  };
}

export interface AppSettings {
  assistant: { enabled: boolean };
  mcp: {
    enabled: boolean;
    groups: Record<string, boolean>;
    allowWrite: boolean;
  };
  lernmodus: boolean;
  sync: {
    enabled: boolean;
    invoicesMinutes: number;
    transactionsMinutes: number;
    paperlessMinutes: number;
  };
}

export interface TaxDeadline {
  entityId: string;
  entityName?: string;
  key: string;
  kind: string;
  label: string;
  period?: string;
  dueDate: string;
  daysUntil: number;
  overdue: boolean;
  estimated?: boolean;
  note?: string;
}

export interface DashboardFrist {
  key: string;
  label: string;
  dueDate: string;
  amount: number;
  amountLabel: string;
  status: string;
  note?: string;
}

export interface TaxDashboard {
  year: number;
  fristen: DashboardFrist[];
  load?: { ust: number; gewst: number; total: number };
  einkuenfte: number | null;
  partner?: Array<{ name: string; anteil: number }>;
  estErstattung: number | null;
}

export interface Hinweis {
  key: string;
  level?: string;
  title: string;
  text: string;
  status?: string;
}

export type NotifyFn = (message: string, tone?: 'success' | 'error' | 'info') => void;
