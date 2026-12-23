/**
 * Übersetzungshelfer für Textbausteine, die das Backend auf Englisch liefert
 * (die Web-API bindet keinen gettext-Katalog; nur die Desktop-App tut das).
 * Zahlen, Beträge und Namen bleiben unverändert – übersetzt werden feste Muster.
 */

import { dateDE, eur } from './format';
import type { CrossCheck, HomeTask } from './types';

const CROSSCHECK_LABELS: Record<string, string> = {
  'ustva-vs-uste': 'USt-VA (Σ Quartale) vs. USt-Jahreserklärung',
  'steuerkonto-vs-ust': 'Steuerkonto-Zahlungen vs. erklärte USt',
  'euer-vs-feststellung': 'EÜR-Gewinn vs. Feststellung (aktueller Gewinn)',
  vollstaendigkeit: 'Vollständigkeit der Buchungen',
  'ust-verprobung': 'USt-Plausibilitätsprüfung (Umsatz × Satz vs. erklärte USt)',
  'euer-vs-est': 'EÜR-Gewinn vs. ESt (Einkünfte aus Gewerbebetrieb)',
  vorjahresvergleich: 'Vorjahresvergleich',
};

const FORM_FIGURE_LABELS: Record<string, string> = {
  'Profit (current)': 'Gewinn (aktuell)',
  'USt-Zahllast (year)': 'USt-Zahllast (Jahr)',
  'Revenue 19 %': 'Umsätze 19 %',
  'USt collected': 'Vereinnahmte USt',
  'Total income': 'Gesamteinkünfte',
  'Taxable income (zvE)': 'Zu versteuerndes Einkommen (zvE)',
  'Tariff income tax': 'Tarifliche Einkommensteuer',
  'Tax reduction §35a': 'Steuerermäßigung §35a',
  'Income tax assessed': 'Festzusetzende Einkommensteuer',
  Refund: 'Erstattung',
};

export function translateSummaryLabel(label: string): string {
  const l = label.toLowerCase();
  if (l.includes('refund')) return 'Voraussichtliche Erstattung';
  if (l.includes('payment')) return 'Voraussichtliche Nachzahlung';
  return localizeText(label);
}

export function translateContext(context: string): string {
  return context
    .replace(/^USt closing balance (\d{4})$/, 'USt-Abschluss $1')
    .replace(/^Income tax (\d{4})$/, 'Einkommensteuer $1');
}

export function translateSecondaryLabel(label: string): string {
  switch (label) {
    case 'Profit (EÜR)':
      return 'Gewinn (EÜR)';
    case 'Taxable income (zvE)':
      return 'Zu versteuerndes Einkommen (zvE)';
    case 'Income tax assessed':
      return 'Festzusetzende Einkommensteuer';
    default:
      return label;
  }
}

/** Übersetzt bekannte englische Backend-Muster; Unbekanntes bleibt unverändert. */
export function localizeText(text: string): string {
  if (!text) return text;
  let t = text;

  // ── Geschäftliche Prüfschritte ──────────────────────────────────────────
  t = t.replace(
    /^(\d+) of (\d+) bookings? unclassified — settle before filing\.$/i,
    '$1 von $2 Buchungen sind unklassifiziert – bitte vor der Abgabe klären.',
  );
  t = t.replace(/^via receipt: (\d+) · via rule: (\d+)( · via manual: (\d+))?$/i, (_m, a, b, _all, c) =>
    c !== undefined ? `über Beleg: ${a} · über Regel: ${b} · über manuell: ${c}` : `über Beleg: ${a} · über Regel: ${b}`,
  );
  t = t.replace(/^unclear: /i, 'unklar: ');
  t = t.replace(/^(\d+) adjustments? taken into account\.$/i, (_m, n) =>
    Number(n) === 1 ? '1 Anpassung berücksichtigt.' : `${n} Anpassungen berücksichtigt.`,
  );
  t = t.replace(/^(\d+) forms? ready \(check PDF \+ ERiC XML\)\.$/i, (_m, n) =>
    Number(n) === 1 ? '1 Formular bereit (PDF + ERiC-XML prüfen).' : `${n} Formulare bereit (PDF + ERiC-XML prüfen).`,
  );
  t = t.replace(/^(\d+) of (\d+) forms? cannot be exported\.$/i, '$1 von $2 Formularen können nicht exportiert werden.');
  t = t.replace(/^(\d+) points? to check before filing\.$/i, (_m, n) =>
    Number(n) === 1 ? '1 Punkt vor der Abgabe prüfen.' : `${n} Punkte vor der Abgabe prüfen.`,
  );
  t = t.replace(/^Not ready to file yet — open steps above\.$/i, 'Noch nicht abgabebereit – bitte die offenen Schritte oben bearbeiten.');
  t = t.replace(/^Not ready to file yet\.$/i, 'Noch nicht abgabebereit.');
  t = t.replace(/^Profit \(current\):/i, 'Gewinn (aktuell):');
  t = t.replace(/^USt closing balance:/i, 'USt-Abschluss:');
  t = t.replace(/\(payment\)/g, '(Nachzahlung)').replace(/\(refund\)/g, '(Erstattung)');
  t = t.replace(
    /^Spot-check the classification \(`?elster euer report --detail`?\)\.$/i,
    'Zuordnung stichprobenartig prüfen (elster euer report --detail).',
  );
  t = t.replace(
    /^Reconcile the figures against the prior year \/ the tax adviser’s reference\.$/i,
    'Zahlen mit dem Vorjahr bzw. der Referenz der Steuerberatung abgleichen.',
  );
  t = t.replace(
    /^GewSt-Messbetrag (.+?) \(below the Freibetrag\) — the return is filed all the same\.$/i,
    'GewSt-Messbetrag $1 (unter Freibetrag) – die Erklärung ist dennoch abzugeben.',
  );

  // ── Privates ESt-Prüfblatt ──────────────────────────────────────────────
  t = t.replace(/^Gross wages (.+) recorded\.$/i, 'Bruttoarbeitslohn $1 erfasst.');
  t = t.replace(
    /^Gross wages: (.+) · Lohnsteuer withheld: (.+)$/i,
    'Bruttoarbeitslohn: $1 · einbehaltene Lohnsteuer: $2',
  );
  t = t.replace(
    /^Net plausibility: detected (.+) vs\. expected (.+) \((.+)\)$/i,
    'Netto-Plausibilität: erfasst $1 gegenüber erwartet $2 ($3)',
  );
  t = t.replace(
    /^(\d+) bookings unclassified — assign them to a topic or ignore them\.$/i,
    '$1 Buchungen unklassifiziert – einem Thema zuordnen oder ignorieren.',
  );
  t = t.replace(
    /^Total amount of income (.+) → zvE (.+)\.$/i,
    'Gesamtbetrag der Einkünfte $1 → zvE $2.',
  );
  t = t.replace(
    /^Work-related expenses: itemised (.+) \(above the lump sum (.+)\)\.$/i,
    'Werbungskosten: einzeln $1 (über der Pauschale $2).',
  );
  t = t.replace(
    /^Insurance contributions deductible: (.+) \(retirement (.+) \+ health\/care\/other (.+)\)\.$/i,
    'Abziehbare Vorsorgeaufwendungen: $1 (Rente $2 + Kranken/Pflege/Sonstiges $3).',
  );
  t = t.replace(/^Sonderausgaben \(church tax\/donations\): (.+)$/i, 'Sonderausgaben (Kirchensteuer/Spenden): $1');
  t = t.replace(
    /^agB: (.+) entirely absorbed by the zumutbare Belastung \((.+)\)\.$/i,
    'Außergewöhnliche Belastungen: $1 vollständig durch die zumutbare Belastung ($2) aufgezehrt.',
  );
  t = t.replace(/^§35a reduction: (.+)$/i, 'Steuerermäßigung §35a: $1');
  t = t.replace(
    /^Insurance candidates from bookings: (.+) — sort into basic health\/care vs\. other \(configuration\)\.$/i,
    'Versicherungs-Kandidaten aus Buchungen: $1 – bitte in Basis-Kranken/Pflege und Sonstiges sortieren (Konfiguration).',
  );
  t = t.replace(
    /^ESt 1 A \+ Anlage N \(estimate\).*$/i,
    'ESt 1 A + Anlage N (Schätzung) – PDF und E10-XML exportierbar; Abgabe über ELSTER-Direktabgabe oder das Webformular.',
  );
  t = t.replace(
    /^Points that can make the assessment differ from the estimate\.$/i,
    'Punkte, die die Veranlagung von der Schätzung abweichen lassen können.',
  );
  t = t.replace(
    /^The Finanzamt runs the Günstigerprüfungen: Kindergeld\/Kinderfreibetrag \(§31\), capital income \(§32d \(6\)\) \+ Sparer-Pauschbetrag, the old insurance rule \(§10 \(4a\)\)\.$/i,
    'Das Finanzamt führt die Günstigerprüfungen durch: Kindergeld/Kinderfreibetrag (§31), Kapitalerträge (§32d Abs. 6) + Sparer-Pauschbetrag, Vorsorge-Altregelung (§10 Abs. 4a).',
  );
  t = t.replace(
    /^§35a: an invoice \+ a cashless payment are required \(a bank payment satisfies that\) — keep the receipts\.$/i,
    '§35a: Rechnung und unbare Zahlung sind erforderlich (eine Bankzahlung genügt) – Belege aufbewahren.',
  );
  t = t.replace(
    /^The tax assessment is what binds; these figures are an estimate\.$/i,
    'Verbindlich ist der Steuerbescheid; diese Zahlen sind eine Schätzung.',
  );
  t = t.replace(/^Expected refund: (.+)$/i, 'Voraussichtliche Erstattung: $1');
  t = t.replace(/^Expected additional payment: (.+)$/i, 'Voraussichtliche Nachzahlung: $1');
  t = t.replace(/\bincome tax assessed\b/gi, 'festgesetzte Einkommensteuer');
  t = t.replace(/\bLohnsteuer withheld\b/g, 'einbehaltene Lohnsteuer');
  t = t.replace(/ − withheld /g, ' − einbehalten ');

  // ── Labels in Formularvorschauen ────────────────────────────────────────
  t = t.replace(/\bTaxable income \(zvE\)/g, 'Zu versteuerndes Einkommen (zvE)');
  t = t.replace(/\bTariff income tax\b/g, 'Tarifliche Einkommensteuer');
  t = t.replace(/\bTax reduction §35a\b/g, 'Steuerermäßigung §35a');
  t = t.replace(/\bIncome tax assessed\b/g, 'Festzusetzende Einkommensteuer');
  t = t.replace(/^Refund$/i, 'Erstattung');

  // ── Gegenprüfungen ──────────────────────────────────────────────────────
  t = t.replace(/^Quarterly USt-VA not available\.$/i, 'Quartalsweise USt-VA nicht verfügbar.');
  t = t.replace(
    /^An automatic prior-year comparison \((\d+) ↔ (\d+)\) is not implemented yet — until then, check the prior-year figures by hand \(follow-up\)\.$/i,
    'Ein automatischer Vorjahresvergleich ($1 ↔ $2) ist noch nicht umgesetzt – bitte die Vorjahreszahlen von Hand prüfen.',
  );

  return t;
}

export function localizeStepActionLabel(label: string): string {
  switch (label) {
    case 'Open bookings':
      return 'Buchungen öffnen';
    case 'Open settings':
      return 'Einstellungen öffnen';
    default:
      return localizeText(label);
  }
}

export function localizeCrossCheck(check: CrossCheck): { label: string; detail: string } {
  const label = CROSSCHECK_LABELS[check.id] ?? localizeText(check.label);
  let detail = localizeText(check.detail);
  switch (check.id) {
    case 'euer-vs-feststellung':
      if (check.expected != null && check.actual != null) {
        detail = `EÜR-Gewinn ${eur(check.expected)} · aktueller Gewinn in der Feststellung ${eur(check.actual)} (Δ ${eur(
          check.delta ?? check.actual - check.expected,
        )}).`;
      }
      break;
    case 'vollstaendigkeit':
      if (check.actual != null) {
        detail = `${check.actual} unklassifizierte Buchungen – sie verfälschen Gewinn, USt und alle abgeleiteten Werte. Bitte vor der Abgabe klären.`;
      }
      break;
    case 'ust-verprobung':
      if (check.expected != null && check.actual != null) {
        detail = `USt laut Umsatz: ${eur(check.expected)} · USt laut Erklärung: ${eur(check.actual)} (Δ ${eur(
          check.delta ?? check.actual - check.expected,
        )}).`;
      }
      break;
    case 'euer-vs-est':
      if (/^No ESt declares this profit/i.test(check.detail)) {
        detail =
          'Keine ESt-Erklärung übernimmt diesen Gewinn als Einkünfte aus Gewerbebetrieb. Falls doch, in der ESt-Konfiguration des Jahres `einkuenfte_gewerbe_quelle` setzen – dann wird der Wert hier geprüft.';
      }
      break;
    default:
      break;
  }
  return { label, detail };
}

export function localizeFormTitle(form: string, original: string): string {
  switch (form) {
    case 'euer':
      return 'Anlage EÜR';
    case 'uste':
      return 'USt-Jahreserklärung';
    case 'gewst':
      return 'Gewerbesteuererklärung';
    case 'feststellung':
      return 'Feststellung';
    case 'est':
      return 'ESt 1 A + Anlage N (Schätzung)';
    default:
      return localizeText(original);
  }
}

export function localizeFormFigureLabel(label: string): string {
  return FORM_FIGURE_LABELS[label] ?? localizeText(label);
}

export function localizeHomeTask(task: HomeTask): { title: string; sub: string } {
  const ref = task.ref ?? '';
  let title = task.title;

  if (ref.startsWith('iban-wechsel:')) {
    title = title.replace(
      /^IBAN change at (.+?): probably new bank details$/i,
      'IBAN-Änderung bei $1: möglicherweise neue Bankverbindung',
    );
  } else if (ref === 'beleg-luecke') {
    title = 'Vorsteuer ohne verknüpften Beleg';
  } else if (ref === 'unklassifiziert') {
    title = title.replace(/^(\d+) unclassified bookings?$/i, '$1 unklassifizierte Buchungen');
  } else if (ref === 'doppelzahlung-verdacht') {
    title = title.replace(
      /^(\d+) payments? possibly received twice — clarify before filing$/i,
      (_m, n) =>
        `${n} möglicherweise doppelt erhaltene ${String(n) === '1' ? 'Zahlung' : 'Zahlungen'} – vor Abgabe klären`,
    );
  } else if (ref.startsWith('kontoauszug:')) {
    title = title.replace(
      /^Bank statement (.+?): probably incomplete$/i,
      'Bankauszug $1: möglicherweise unvollständig',
    );
  } else if (ref.startsWith('doppelte-rechnung:')) {
    title = title.replace(/^Duplicate invoice from (.+?)\?$/i, 'Doppelte Rechnung von $1?');
  } else if (ref.startsWith('lieferant-doppelt-bezahlt:')) {
    title = title.replace(
      /^Supplier paid twice\? (.+?), invoice (.+)$/i,
      'Lieferant doppelt bezahlt? $1, Rechnung $2',
    );
  } else if (ref === 'forderung-verjaehrung') {
    title = 'Offene Forderungen stehen kurz vor der Verjährung';
  } else {
    title = localizeText(title);
  }

  let sub = task.sub ?? '';
  const sep = sub.lastIndexOf(' — ');
  if (sep > 0) sub = sub.slice(0, sep);
  sub = sub
    .replace(/^due (\d{4}-\d{2}-\d{2})/, (_m, d: string) => `fällig am ${dateDE(d)}`)
    .replace(/\bInvoice /g, 'Rechnung ')
    .replace(/ too much\b/g, ' zu viel')
    .replace(/\bno\. /g, 'Nr. ')
    .replace(/ and (\d+) more\b/g, ' und $1 weitere')
    .replace(/ and one more\b/g, ' und eine weitere')
    .replace(/ act by (\d{4}-\d{2}-\d{2})/g, (_m, d: string) => ` handeln bis ${dateDE(d)}`)
    .replace(/^Import a bank statement$/i, 'Kontoauszug importieren');

  return { title, sub };
}

const INVOICE_KINDS: Record<string, string> = {
  'sonstige-rechnung': 'Sonstige Rechnung',
  'e-rechnung': 'E-Rechnung',
  rechnung: 'Rechnung',
  gutschrift: 'Gutschrift',
  storno: 'Storno',
  'e-gutschrift': 'E-Gutschrift',
};

export function invoiceKindLabel(kind: string | null): string {
  if (!kind) return '';
  return INVOICE_KINDS[kind] ?? kind.replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function localizeInvoiceKindReason(reason: string | null): string | null {
  if (!reason) return reason;
  if (
    /^PDF without an embedded data set — an “Other invoice”, not an E-Rechnung\.$/i.test(reason) ||
    /^PDF without an embedded data set/i.test(reason)
  ) {
    return 'PDF ohne eingebetteten Datensatz – eine „Sonstige Rechnung“, keine E-Rechnung.';
  }
  return localizeText(reason);
}
