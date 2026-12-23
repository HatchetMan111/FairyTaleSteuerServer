/** Formatierung & kleine Übersetzungshelfer (de-DE). */

const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const EUR_WHOLE = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const NUM = new Intl.NumberFormat('de-DE');
const DATE = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const DATE_MONTH = new Intl.DateTimeFormat('de-DE', { month: 'short', year: 'numeric' });

export function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 1234.5 → „1.234,50 €“; fehlende Werte → „–“. */
export function eur(value: number | null | undefined): string {
  if (!isNum(value)) return '–';
  return EUR.format(value);
}

export function eurWhole(value: number | null | undefined): string {
  if (!isNum(value)) return '–';
  return EUR_WHOLE.format(value);
}

/** Vorzeichenbehaftet mit typografischem Minus: „+3.318,00 €“ / „−1.234,00 €“. */
export function signedEur(value: number | null | undefined): string {
  if (!isNum(value)) return '–';
  const abs = EUR.format(Math.abs(value));
  if (value > 0) return `+${abs}`;
  if (value < 0) return `−${abs}`;
  return abs;
}

/** Kompakte Beträge für enge Stellen (z. B. Diagramm-Achsen). */
export function eurCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1000000) return `${NUM.format(Math.round((value / 1000000) * 10) / 10)} Mio. €`;
  if (abs >= 10000) return `${NUM.format(Math.round(value / 1000))} Tsd. €`;
  return EUR_WHOLE.format(value);
}

export function num(value: number | null | undefined): string {
  if (!isNum(value)) return '–';
  return NUM.format(value);
}

export function pct(value: number, digits = 0): string {
  return `${NUM.format(Number((value * 100).toFixed(digits)))} %`;
}

export function dateDE(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(`${iso.slice(0, 10)}T00:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return DATE.format(d);
}

export function monthYearDE(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(`${iso.slice(0, 10)}T00:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return DATE_MONTH.format(d);
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return `${num(count)} ${count === 1 ? singular : pluralForm}`;
}

export function kindLabel(kind: string): string {
  switch (kind) {
    case 'income':
      return 'Einnahme';
    case 'expense':
      return 'Ausgabe';
    case 'neutral':
      return 'Neutral';
    default:
      return kind;
  }
}

export function sourceLabel(source: string): string {
  switch (source) {
    case 'unclassified':
      return 'Unklassifiziert';
    case 'rule':
      return 'Regel';
    case 'document':
      return 'Beleg';
    case 'manual':
      return 'Manuell';
    default:
      return source || '–';
  }
}

export function entityKindLabel(kind: string): string {
  switch ((kind || '').toLowerCase()) {
    case 'privat':
      return 'Privatperson';
    case 'gbr':
      return 'GbR';
    case 'einzelunternehmen':
    case 'einzel':
      return 'Einzelunternehmen';
    case 'ug':
      return 'UG';
    case 'gmbh':
      return 'GmbH';
    default:
      return kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : 'Entität';
  }
}

export function accountSourceLabel(source: string): string {
  switch (source) {
    case 'qonto':
      return 'Qonto';
    case 'fints':
      return 'FinTS';
    case 'camt':
      return 'CAMT-Datei';
    case 'paypal':
      return 'PayPal';
    case 'amazon':
      return 'Amazon';
    default:
      return source;
  }
}

export function deadlineLabel(daysUntil: number): string {
  if (daysUntil === 0) return 'heute fällig';
  if (daysUntil === 1) return 'morgen fällig';
  if (daysUntil > 1) return `in ${daysUntil} Tagen`;
  if (daysUntil === -1) return 'seit gestern überfällig';
  return `seit ${Math.abs(daysUntil)} Tagen überfällig`;
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'ok':
      return 'Erledigt';
    case 'warn':
      return 'Prüfen';
    case 'blocked':
      return 'Offen';
    case 'info':
      return 'Hinweis';
    case 'done':
      return 'Erledigt';
    case 'open':
      return 'Offen';
    case 'na':
      return 'Nicht relevant';
    default:
      return status;
  }
}

export function directionLabel(direction: string | null): string {
  switch (direction) {
    case 'incoming':
      return 'Eingang';
    case 'outgoing':
      return 'Ausgang';
    default:
      return direction || '–';
  }
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${NUM.format(Number((bytes / 1024).toFixed(1)))} KB`;
  return `${NUM.format(Number((bytes / (1024 * 1024)).toFixed(1)))} MB`;
}

export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

/** URL der klassischen Oberfläche (Standard: ein Port über der neuen Oberfläche). */
export function legacyUiUrl(): string | null {
  try {
    const u = new URL(window.location.href);
    const current = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
    const legacy = current === 443 || current === 80 ? 8081 : current + 1;
    if (!Number.isFinite(legacy) || legacy > 65535) return null;
    u.port = String(legacy);
    u.pathname = '/';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}
