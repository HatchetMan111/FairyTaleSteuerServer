/** Fetch-Helfer & Endpunkt-Wrapper für die JSON-API des Steuer-Backends. */

import type {
  AccountsResponse,
  AppSettings,
  CrossChecksResponse,
  DashboardFrist,
  DocumentsResponse,
  EuerResponse,
  FeststellungReport,
  GewstReport,
  HomeModel,
  ImportResult,
  Meta,
  Reconciliation,
  SyncStatus,
  TaxDashboard,
  TaxDeadline,
  TransactionsResponse,
  UsteAggregate,
  UstvaQuarter,
  WizardPlan,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function parseBody<T>(res: Response, path: string): Promise<T> {
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : res.status === 401
          ? 'Anmeldung erforderlich – bitte Seite neu laden.'
          : res.status === 413
            ? 'Datei ist zu groß für den Upload.'
            : `Anfrage fehlgeschlagen (HTTP ${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  if (body === null) {
    throw new ApiError(`Ungültige Antwort von ${path}.`, res.status);
  }
  return body as T;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('Server nicht erreichbar. Bitte Verbindung prüfen.', 0);
  }
  return parseBody<T>(res, path);
}

export async function apiPost<T>(path: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('Server nicht erreichbar. Bitte Verbindung prüfen.', 0);
  }
  return parseBody<T>(res, path);
}

/** `?entity=…&year=…` */
export function qs(entity: string, year: number): string {
  return `entity=${encodeURIComponent(entity)}&year=${encodeURIComponent(String(year))}`;
}

export function reportPdfUrl(kind: string, entity: string, year: number): string {
  return `/api/${kind}/pdf?${qs(entity, year)}`;
}

export function ustvaXmlUrl(entity: string, year: number, quarter: number): string {
  return `/api/ustva/xml?${qs(entity, year)}&quarter=${encodeURIComponent(String(quarter))}`;
}

export function documentFileUrl(entity: string, year: number, id: string): string {
  return `/api/documents/${encodeURIComponent(id)}/file?${qs(entity, year)}`;
}

export async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export const api = {
  meta: (s?: AbortSignal) => apiGet<Meta>('/api/meta', s),
  home: (entity: string, year: number, s?: AbortSignal) => apiGet<HomeModel>(`/api/home?${qs(entity, year)}`, s),
  transactions: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<TransactionsResponse>(`/api/transactions?${qs(entity, year)}`, s),
  euer: (entity: string, year: number, s?: AbortSignal) => apiGet<EuerResponse>(`/api/euer?${qs(entity, year)}`, s),
  documents: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<DocumentsResponse>(`/api/documents?${qs(entity, year)}`, s),
  uploadDocument: (
    entity: string,
    year: number,
    payload: { filename: string; contentBase64: string; mimeType?: string; linkTxId?: string },
  ) => apiPost<{ ok: boolean; id: string; rebuilding?: boolean }>(`/api/documents?${qs(entity, year)}`, payload),
  linkDocument: (entity: string, documentId: string, txId: string) =>
    apiPost<{ ok: boolean; rebuilding?: boolean }>(
      `/api/documents/${encodeURIComponent(documentId)}/link?entity=${encodeURIComponent(entity)}`,
      { txId },
    ),
  wizard: (entity: string, year: number, s?: AbortSignal) => apiGet<WizardPlan>(`/api/wizard?${qs(entity, year)}`, s),
  crosschecks: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<CrossChecksResponse>(`/api/crosschecks?${qs(entity, year)}`, s),
  uste: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<UsteAggregate>(`/api/uste?${qs(entity, year)}`, s),
  gewst: (entity: string, year: number, s?: AbortSignal) => apiGet<GewstReport>(`/api/gewst?${qs(entity, year)}`, s),
  feststellung: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<FeststellungReport>(`/api/feststellung?${qs(entity, year)}`, s),
  ustva: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<UstvaQuarter[]>(`/api/ustva?${qs(entity, year)}`, s),
  dashboard: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<TaxDashboard>(`/api/dashboard?${qs(entity, year)}`, s),
  reconciliation: (entity: string, year: number, s?: AbortSignal) =>
    apiGet<Reconciliation>(`/api/reconciliation?${qs(entity, year)}`, s),
  deadlines: (s?: AbortSignal) => apiGet<TaxDeadline[]>('/api/steuertermine', s),
  accounts: (s?: AbortSignal) => apiGet<AccountsResponse>('/api/accounts', s),
  importAccount: (payload: { format?: string; filename: string; contentBase64: string; full?: boolean }) =>
    apiPost<ImportResult>('/api/accounts/import', payload),
  rebuildStatus: (s?: AbortSignal) => apiGet<{ status: string; error?: string }>('/api/accounts/rebuild', s),
  syncStart: (account?: string) =>
    apiPost<{ started?: boolean; error?: string }>('/api/accounts/sync', account ? { account } : {}),
  syncStatus: (s?: AbortSignal) => apiGet<SyncStatus>('/api/accounts/sync', s),
  connectQonto: (payload: { login: string; secretKey: string; env?: string; bankAccountId?: string }) =>
    apiPost<{ ok: boolean; env?: string }>('/api/accounts/connect/qonto', payload),
  connectFints: (payload: {
    name: string;
    url: string;
    blz: string;
    user_id: string;
    product_id: string;
    product_version?: string;
    pin: string;
  }) => apiPost<{ ok: boolean; name?: string }>('/api/accounts/connect/fints', payload),
  settings: (s?: AbortSignal) => apiGet<AppSettings>('/api/settings', s),
  saveSettings: (settings: AppSettings) => apiPost<AppSettings>('/api/settings', settings),
};

export type { DashboardFrist };

/** Rebuild-/Job-Status abwarten (max. ~60 s). */
export async function waitForJob(path: string, maxMs = 60000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    const st = await apiGet<{ status: string; error?: string }>(path);
    if (st.status !== 'running') {
      if (st.status === 'error' && st.error) throw new ApiError(st.error, 500);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

/** Cache-Rebuild nach Konto-Import abwarten. */
export function waitForRebuild(maxMs = 60000): Promise<void> {
  return waitForJob('/api/accounts/rebuild', maxMs);
}

/** Cache-Rebuild nach Beleg-Upload/-Verknüpfung abwarten. */
export function waitForDocumentsRebuild(maxMs = 60000): Promise<void> {
  return waitForJob('/api/documents/rebuild', maxMs);
}
