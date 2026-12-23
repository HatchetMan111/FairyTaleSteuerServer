import { useEffect, useState } from 'react';
import { api, reportPdfUrl, ustvaXmlUrl } from '../lib/api';
import { dateDE, eur, num, pct, signedEur, statusLabel } from '../lib/format';
import {
  localizeCrossCheck,
  localizeFormFigureLabel,
  localizeFormTitle,
  localizeStepActionLabel,
  localizeText,
  translateContext,
  translateSecondaryLabel,
  translateSummaryLabel,
} from '../lib/localize';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import type { EntityMeta, WizardForm, WizardStep } from '../lib/types';
import { Icon, type IconName } from '../components/Icon';
import {
  Badge,
  Button,
  ErrorPanel,
  PageHeader,
  Panel,
  Skeleton,
  StatusIcon,
  buttonClass,
  statusTone,
} from '../components/ui';
import { NoYearState } from './EmptyYear';
import type { NavigateFn } from './Dashboard';

const PDF_KINDS = ['euer', 'uste', 'gewst', 'feststellung'] as const;
type PdfKind = (typeof PDF_KINDS)[number];

function isPdfKind(form: string): form is PdfKind {
  return (PDF_KINDS as readonly string[]).includes(form);
}

function stepTitle(step: WizardStep, isPrivate: boolean): string {
  switch (step.id) {
    case 'vollstaendigkeit':
      return isPrivate ? 'Einkünfte & Lohnsteuerbescheinigung' : 'Vollständigkeit der Buchungen';
    case 'anpassungen':
      return isPrivate ? 'Abzüge & Sonderausgaben' : 'Jahresabschluss-Anpassungen';
    case 'formulare':
      return 'Formularvorschau';
    case 'pruefung':
      return 'Gegenprüfung';
    case 'zusammenfassung':
      return isPrivate ? 'Zusammenfassung' : 'Zusammenfassung & Abgabe';
    default:
      return step.title;
  }
}

function mapActionView(view: string): string | null {
  switch (view) {
    case 'transactions':
    case 'bookings':
      return 'bookings';
    case 'settings':
      return 'settings';
    case 'documents':
      return 'documents';
    case 'review':
    case 'taxes':
      return 'taxes';
    default:
      return null;
  }
}

function formKindShort(form: string): string {
  switch (form) {
    case 'euer':
      return 'EÜR';
    case 'uste':
      return 'USt';
    case 'gewst':
      return 'GewSt';
    case 'feststellung':
      return 'Feststellung';
    case 'est':
      return 'ESt';
    default:
      return form;
  }
}

function statusIconForTheme(status: string): IconName {
  switch (status) {
    case 'done':
      return 'check';
    case 'open':
      return 'alertTriangle';
    case 'na':
      return 'info';
    default:
      return 'info';
  }
}

export function Taxes({
  entity,
  year,
  refreshTick,
  params,
  onRefresh,
  onNavigate,
}: {
  entity: EntityMeta;
  year: number | null;
  refreshTick: number;
  params?: Record<string, string>;
  onRefresh: () => void;
  onNavigate: NavigateFn;
}) {
  useDocumentTitle('Steuer');
  const hasYear = year !== null && entity.years.includes(year);

  if (!hasYear) {
    return (
      <>
        <PageHeader title="Steuer" subtitle={`${entity.name}, noch kein Jahr mit Daten`} onRefresh={onRefresh} />
        <NoYearState entity={entity} onNavigate={onNavigate} icon="tax" title="Noch keine Steuerdaten vorhanden" />
      </>
    );
  }
  return (
    <TaxesView
      entity={entity}
      year={year as number}
      refreshTick={refreshTick}
      params={params}
      onRefresh={onRefresh}
      onNavigate={onNavigate}
    />
  );
}

function TaxesView({
  entity,
  year,
  refreshTick,
  params,
  onRefresh,
  onNavigate,
}: {
  entity: EntityMeta;
  year: number;
  refreshTick: number;
  params?: Record<string, string>;
  onRefresh: () => void;
  onNavigate: NavigateFn;
}) {
  const keyBase = `${entity.id}:${year}:${refreshTick}`;
  const wizard = useAsync(`wizard:${keyBase}`, (s) => api.wizard(entity.id, year, s));
  const checks = useAsync(`checks:${keyBase}`, (s) => api.crosschecks(entity.id, year, s));
  const euer = useAsync(`euer:${keyBase}`, (s) => api.euer(entity.id, year, s));
  const uste = useAsync(`uste:${keyBase}`, entity.hasElster ? (s) => api.uste(entity.id, year, s) : null);
  const gewst = useAsync(`gewst:${keyBase}`, entity.hasElster ? (s) => api.gewst(entity.id, year, s) : null);
  const fest = useAsync(`fest:${keyBase}`, entity.hasElster ? (s) => api.feststellung(entity.id, year, s) : null);
  const ustva = useAsync(`ustva:${keyBase}`, entity.hasElster ? (s) => api.ustva(entity.id, year, s) : null);

  const [showAllEuer, setShowAllEuer] = useState(false);
  const [showChecks, setShowChecks] = useState(false);

  useEffect(() => {
    setShowAllEuer(false);
  }, [entity.id, year]);

  // Sprungmarke aus Dashboard (z. B. ?step=pruefung) – derzeit ohne eigenes Scroll-Ziel, hält den State stabil.
  useEffect(() => {
    if (params?.section === 'checks') setShowChecks(true);
  }, [params?.section]);

  const plan = wizard.data;
  const isPrivate = entity.kind.toLowerCase() === 'privat';
  const ready = !!plan?.ready;
  const agg = euer.data?.aggregate;
  const incomeRows = agg?.income ?? [];
  const expenseRows = agg?.expenses ?? [];
  const visibleIncome = showAllEuer ? incomeRows : incomeRows.slice(0, 4);
  const visibleExpenses = showAllEuer ? expenseRows : expenseRows.slice(0, 4);
  const hiddenCount = Math.max(0, incomeRows.length - 4) + Math.max(0, expenseRows.length - 4);

  const checkSummary = checks.data?.summary;
  const checkCount = checks.data?.checks.length ?? 0;

  return (
    <>
      <PageHeader
        title="Steuer"
        subtitle={`${entity.name} · Steuerjahr ${year}`}
        onRefresh={onRefresh}
        refreshing={wizard.loading || euer.loading}
      />

      <div className="view-stack">
        {/* Readiness-Hero */}
        {wizard.error && !plan ? (
          <ErrorPanel message={wizard.error} onRetry={wizard.reload} />
        ) : !plan ? (
          <Panel>
            <Skeleton lines={4} />
          </Panel>
        ) : (
          <section className={`tax-hero${ready ? ' tax-hero--ready' : ''}`} aria-labelledby="tax-hero-title">
            <div className="tax-hero-main">
              <span className={`tax-hero-badge${ready ? ' is-ready' : ''}`}>
                <StatusIcon status={ready ? 'ok' : 'blocked'} size={17} />
                {ready ? (isPrivate ? 'Berechnung vollständig' : 'Abgabebereit') : 'Noch nicht abgabebereit'}
              </span>
              <h2 id="tax-hero-title">
                {ready
                  ? isPrivate
                    ? 'Die Einkommensteuer-Berechnung ist vollständig.'
                    : 'Alle Prüfschritte sind erledigt.'
                  : 'Vor der Abgabe sind noch Punkte offen.'}
              </h2>
              <p>
                {ready
                  ? isPrivate
                    ? 'Die Berechnung dient als Schätzung. Prüfe die Unterlagen – verbindlich ist der Steuerbescheid.'
                    : 'Die Berechnungen sind vollständig und die Formulare können exportiert werden. Prüfe die Unterlagen und lade die Exporte in Mein ELSTER hoch.'
                  : 'Arbeite die offenen Prüfschritte unten ab. Erst danach sind alle Formulare exportierbar.'}
              </p>
            </div>
            {plan.summary && (
              <div className="tax-hero-result">
                <span className="tax-result-label">{translateSummaryLabel(plan.summary.primary.label)}</span>
                <span
                  className={`tax-result-figure${
                    plan.summary.primary.kind === 'refund' ? ' is-refund' : ' is-payment'
                  }`}
                >
                  {plan.summary.primary.kind === 'refund'
                    ? `+${eur(plan.summary.primary.amount)}`
                    : `−${eur(plan.summary.primary.amount)}`}
                </span>
                <span className="tax-result-context">{translateContext(plan.summary.context)}</span>
                {plan.summary.secondary.length > 0 && (
                  <dl className="tax-result-list">
                    {plan.summary.secondary.map((line) => (
                      <div key={line.label}>
                        <dt>{translateSecondaryLabel(line.label)}</dt>
                        <dd>{eur(line.amount)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
          </section>
        )}

        {/* ESt-Wasserfall + Themen (privat) */}
        {plan?.est && (
          <Panel
            title="Einkommensteuer-Berechnung"
            subtitle="Vom Bruttoarbeitslohn zum zu versteuernden Einkommen (Schätzung)"
          >
            <div className="est-layout">
              <ol className="waterfall">
                {(plan.est.waterfall ?? []).map((row, idx) => (
                  <li
                    key={`${row.label}-${idx}`}
                    className={`waterfall-row${row.emphasis ? ` waterfall-row--${row.emphasis}` : ''}`}
                  >
                    <span className="waterfall-label">{row.label}</span>
                    <span className="waterfall-value">{row.value}</span>
                  </li>
                ))}
              </ol>
              <div className="theme-grid">
                {(plan.est.themes ?? []).map((theme) => (
                  <article key={theme.key} className="theme-card">
                    <header className="theme-card-head">
                      <span className={`theme-icon theme-icon--${theme.status}`} aria-hidden="true">
                        <Icon name={statusIconForTheme(theme.status)} size={16} />
                      </span>
                      <div className="theme-card-title">
                        <h3>{theme.title}</h3>
                        <span>{statusLabel(theme.status)}</span>
                      </div>
                      <strong className="theme-amount">{eur(theme.amount)}</strong>
                    </header>
                    {theme.impact !== 0 && (
                      <p className="theme-impact">Steuerwirkung ca. {eur(theme.impact)}</p>
                    )}
                    <p className="theme-hint">{theme.hint}</p>
                    {theme.items.length > 0 && (
                      <ul className="theme-items">
                        {theme.items.map((item, i) => (
                          <li key={`${item.label}-${i}`}>
                            <span>{item.label}</span>
                            <span>{item.value}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </Panel>
        )}

        {/* Prüfschritte + Gegenprüfung */}
        <div className="tax-two-col">
          <Panel
            title="Prüfschritte"
            subtitle={plan ? (plan.ready ? 'Alles erledigt' : 'Offene Punkte zuerst klären') : undefined}
          >
            {!plan ? (
              <Skeleton lines={5} />
            ) : (
              <ol className="wizard-steps">
                {plan.steps.map((step) => (
                  <li key={step.id} className={`wizard-step wizard-step--${step.status}`}>
                    <StatusIcon status={step.status} size={18} />
                    <div className="wizard-step-body">
                      <div className="wizard-step-head">
                        <h3>{stepTitle(step, isPrivate)}</h3>
                        <Badge tone={statusTone(step.status)}>{statusLabel(step.status)}</Badge>
                      </div>
                      <p className="wizard-step-headline">{localizeText(step.headline)}</p>
                      {step.details.length > 0 && (
                        <ul className="wizard-step-details">
                          {step.details.map((detail, i) => (
                            <li key={i}>{localizeText(detail)}</li>
                          ))}
                        </ul>
                      )}
                      {step.actions && step.actions.length > 0 && (
                        <div className="wizard-step-actions">
                          {step.actions.map((action) => {
                            const target = mapActionView(action.view);
                            return target ? (
                              <Button
                                key={`${action.view}-${action.label}`}
                                variant="secondary"
                                size="sm"
                                onClick={() => onNavigate(target)}
                              >
                                {localizeStepActionLabel(action.label)}
                              </Button>
                            ) : null;
                          })}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <div className="tax-side-stack">
            {(entity.hasElster || entity.hasEst) && (
              <Panel
                title="Gegenprüfung"
                subtitle={
                  checkSummary
                    ? checkCount === 0
                      ? 'Keine Prüfpunkte'
                      : `${num(checkSummary.ok)} erledigt · ${num(checkSummary.warn)} Hinweise · ${num(checkSummary.error)} Fehler`
                    : undefined
                }
              >
                {checks.error && !checks.data ? (
                  <p className="section-note muted">Gegenprüfung nicht verfügbar: {checks.error}</p>
                ) : !checks.data ? (
                  <Skeleton lines={3} />
                ) : checkCount === 0 ? (
                  <p className="section-note muted">
                    Für diese Entität sind keine automatischen Gegenprüfungen hinterlegt.
                  </p>
                ) : (
                  <>
                    {checkSummary && !checkSummary.clean && (
                      <p className="section-note">
                        {checkSummary.error > 0
                          ? 'Mindestens eine Gegenprüfung hat einen Fehler gefunden.'
                          : 'Einige Punkte solltest du vor der Abgabe prüfen.'}
                      </p>
                    )}
                    <ul className="check-list">
                      {(showChecks ? checks.data.checks : checks.data.checks.slice(0, 4)).map((check) => {
                        const copy = localizeCrossCheck(check);
                        return (
                          <li key={check.id} className="check-row">
                            <StatusIcon status={check.status} size={16} />
                            <div className="check-text">
                              <strong>{copy.label}</strong>
                              <p>{copy.detail}</p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    {checks.data.checks.length > 4 && (
                      <Button variant="ghost" size="sm" onClick={() => setShowChecks((v) => !v)}>
                        {showChecks ? 'Weniger anzeigen' : `Alle ${num(checks.data.checks.length)} Prüfungen anzeigen`}
                      </Button>
                    )}
                  </>
                )}
              </Panel>
            )}

            {plan && plan.forms.length > 0 && (
              <Panel title="Formulare & Export" subtitle="PDF-Prüfblätter zum Download">
                <div className="form-list">
                  {plan.forms.map((form: WizardForm) => (
                    <article key={form.form} className="form-card">
                      <header className="form-card-head">
                        <div>
                          <span className="form-kind">{formKindShort(form.form)}</span>
                          <h3>{localizeFormTitle(form.form, form.title)}</h3>
                        </div>
                        {form.form === 'est' ? (
                          <Badge tone="info">Schätzung</Badge>
                        ) : form.canExport ? (
                          <Badge tone="ok">Exportierbar</Badge>
                        ) : (
                          <Badge tone="danger">Nicht exportierbar</Badge>
                        )}
                      </header>
                      <dl className="form-figures">
                        {form.figures.map((fig) => (
                          <div key={fig.label}>
                            <dt>{localizeFormFigureLabel(fig.label)}</dt>
                            <dd>{fig.value}</dd>
                          </div>
                        ))}
                      </dl>
                      {form.blockedReason && <p className="form-note">{form.blockedReason}</p>}
                      <div className="form-actions">
                        {isPdfKind(form.form) ? (
                          <a
                            className={buttonClass('secondary', 'sm')}
                            href={reportPdfUrl(form.form, entity.id, year)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Icon name="download" size={15} />
                            <span>Prüfblatt (PDF)</span>
                          </a>
                        ) : (
                          <span className="form-note">Export über die CLI (ESt-Berechnung ist eine Schätzung).</span>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
                <div className="note-box note-box--tight">
                  <Icon name="info" size={17} />
                  <p>
                    ERiC (ELSTER-Validierung und direkte Abgabe) ist in diesem Selbstbau nicht enthalten. Lade die
                    Exporte in Mein ELSTER hoch.
                  </p>
                </div>
              </Panel>
            )}
          </div>
        </div>

        {/* Keine ELSTER-/ESt-Konfiguration */}
        {!entity.hasElster && !entity.hasEst && (
          <div className="callout callout--info">
            <Icon name="info" size={18} />
            <p>
              Für <strong>{entity.name}</strong> ist noch keine ELSTER- oder Einkommensteuer-Konfiguration
              hinterlegt. Die EÜR-Auswertung unten steht trotzdem bereit; Umsatzsteuer, Gewerbesteuer und
              Einkommensteuer-Formulare erscheinen, sobald die Konfiguration ergänzt ist.
            </p>
          </div>
        )}

        {/* EÜR-Aufstellung */}
        <Panel
          title="EÜR-Aufstellung"
          subtitle={agg ? `Einnahmen-Überschuss-Rechnung ${year}` : `Jahr ${year}`}
        >
          {euer.error && !agg ? (
            <p className="section-note muted">EÜR konnte nicht geladen werden: {euer.error}</p>
          ) : !agg ? (
            <Skeleton lines={5} />
          ) : (
            <>
              <div className="stat-strip stat-strip--compact">
                <div className="stat-card">
                  <span className="stat-label">Einnahmen netto</span>
                  <strong className="stat-value amt--in">{eur(agg.totals.incomeNet)}</strong>
                  <span className="stat-sub">USt {eur(agg.totals.outputVat)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Ausgaben netto</span>
                  <strong className="stat-value amt--out">{eur(Math.abs(agg.totals.expenseNet))}</strong>
                  <span className="stat-sub">Vorsteuer {eur(agg.totals.inputVat)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Gewinn</span>
                  <strong className="stat-value">{eur(agg.totals.profit)}</strong>
                  <span className="stat-sub">Einnahmen minus Ausgaben</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">USt-Zahllast</span>
                  <strong className="stat-value">{eur(agg.totals.vatPayable)}</strong>
                  <span className="stat-sub">USt minus Vorsteuer</span>
                </div>
              </div>

              <div className="euer-tables">
                <div className="euer-block">
                  <h3>Betriebseinnahmen</h3>
                  <div className="table-wrap">
                    <table className="data-table compact-table">
                      <thead>
                        <tr>
                          <th scope="col">Kategorie</th>
                          <th scope="col">Kz</th>
                          <th scope="col" className="th-right">Anzahl</th>
                          <th scope="col" className="th-right">Netto</th>
                          <th scope="col" className="th-right">USt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleIncome.map((row, i) => (
                          <tr key={`${row.category}-${i}`}>
                            <td>
                              <div className="tx-party">
                                <strong>{row.category}</strong>
                                {row.bucket && row.bucket !== row.category && <span>{row.bucket}</span>}
                              </div>
                            </td>
                            <td>{row.kz || '–'}</td>
                            <td className="td-right">{num(row.count)}</td>
                            <td className="td-right amt">{eur(row.net)}</td>
                            <td className="td-right amt">{eur(row.vat)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="euer-block">
                  <h3>Betriebsausgaben</h3>
                  <div className="table-wrap">
                    <table className="data-table compact-table">
                      <thead>
                        <tr>
                          <th scope="col">Kategorie</th>
                          <th scope="col">Kz</th>
                          <th scope="col" className="th-right">Anzahl</th>
                          <th scope="col" className="th-right">Netto</th>
                          <th scope="col" className="th-right">Vorsteuer</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleExpenses.map((row, i) => (
                          <tr key={`${row.category}-${i}`}>
                            <td>
                              <div className="tx-party">
                                <strong>{row.category}</strong>
                                {row.bucket && row.bucket !== row.category && <span>{row.bucket}</span>}
                              </div>
                            </td>
                            <td>{row.kz || '–'}</td>
                            <td className="td-right">{num(row.count)}</td>
                            <td className="td-right amt">{eur(row.net)}</td>
                            <td className="td-right amt">{eur(row.vat)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {hiddenCount > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setShowAllEuer((v) => !v)}>
                  {showAllEuer ? 'Weniger anzeigen' : `Alle Positionen anzeigen (+${num(hiddenCount)})`}
                </Button>
              )}

              {euer.data && euer.data.kennzahlen.length > 0 && (
                <div className="kennzahlen">
                  <h3>Kennzahlen</h3>
                  <ul className="kennzahlen-list">
                    {euer.data.kennzahlen.map((k) => (
                      <li key={`${k.kz}-${k.label}`}>
                        <span className="kz-tag">Kz {k.kz}</span>
                        <span className="kennzahl-label">{k.label}</span>
                        <strong>{eur(k.amount)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </Panel>

        {/* Jahresberichte */}
        {entity.hasElster && (
          <div className="report-grid">
            <Panel title="Umsatzsteuer" subtitle={`Jahreserklärung ${year}`}>
              {uste.error && !uste.data ? (
                <p className="section-note muted">{uste.error}</p>
              ) : !uste.data ? (
                <Skeleton lines={4} />
              ) : (
                <dl className="kv-grid kv-grid--wide">
                  <div>
                    <dt>Umsätze 19 %</dt>
                    <dd>{eur(uste.data.net_19)}</dd>
                  </div>
                  <div>
                    <dt>Umsätze 7 %</dt>
                    <dd>{eur(uste.data.net_7)}</dd>
                  </div>
                  <div>
                    <dt>Umsatzsteuer</dt>
                    <dd>{eur(uste.data.vat_out)}</dd>
                  </div>
                  <div>
                    <dt>Vorsteuer</dt>
                    <dd>{eur(uste.data.vat_in)}</dd>
                  </div>
                  <div>
                    <dt>USt-Zahllast</dt>
                    <dd>
                      <strong>{eur(uste.data.vatPayable)}</strong>
                    </dd>
                  </div>
                  <div>
                    <dt>Abschlusszahlung</dt>
                    <dd>
                      <strong>{eur(uste.data.closingBalance)}</strong>
                    </dd>
                  </div>
                </dl>
              )}
            </Panel>

            <Panel title="Gewerbesteuer" subtitle={`Jahr ${year}`}>
              {gewst.error && !gewst.data ? (
                <p className="section-note muted">{gewst.error}</p>
              ) : !gewst.data ? (
                <Skeleton lines={4} />
              ) : (
                <dl className="kv-grid kv-grid--wide">
                  <div>
                    <dt>Gewerbeertrag</dt>
                    <dd>{eur(gewst.data.result.gewerbeertrag)}</dd>
                  </div>
                  <div>
                    <dt>Freibetrag</dt>
                    <dd>{eur(gewst.data.result.freibetrag)}</dd>
                  </div>
                  <div>
                    <dt>Bemessungsgrundlage</dt>
                    <dd>{eur(gewst.data.result.bemessungsgrundlage)}</dd>
                  </div>
                  <div>
                    <dt>Steuermessbetrag</dt>
                    <dd>
                      <strong>{eur(gewst.data.result.messbetrag)}</strong>
                    </dd>
                  </div>
                  <div>
                    <dt>Gewerbesteuer</dt>
                    <dd>
                      <strong>{eur(gewst.data.result.gewerbesteuer)}</strong>
                    </dd>
                  </div>
                  <div>
                    <dt>Messzahl</dt>
                    <dd>{pct(gewst.data.result.steuermesszahl, 1)}</dd>
                  </div>
                </dl>
              )}
            </Panel>

            <Panel title="Feststellung" subtitle={`Gesonderte Feststellung ${year}`}>
              {fest.error && !fest.data ? (
                <p className="section-note muted">{fest.error}</p>
              ) : !fest.data ? (
                <Skeleton lines={4} />
              ) : (
                <>
                  <dl className="kv-grid kv-grid--wide">
                    <div>
                      <dt>Festgestellte Einkünfte</dt>
                      <dd>
                        <strong>{eur(fest.data.result.festgestellteEinkuenfte)}</strong>
                      </dd>
                    </div>
                    <div>
                      <dt>Gesamtgewinn</dt>
                      <dd>{eur(fest.data.result.totalProfit)}</dd>
                    </div>
                  </dl>
                  {fest.data.result.allocations.length > 0 && (
                    <ul className="alloc-list">
                      {fest.data.result.allocations.map((a) => (
                        <li key={a.gesellschafter.name}>
                          <span className="alloc-name">
                            {a.gesellschafter.name}
                            {a.gesellschafter.quote != null && (
                              <span className="alloc-quote"> · {pct(a.gesellschafter.quote, 0)}</span>
                            )}
                          </span>
                          <strong>{eur(a.gesamtAnteil ?? a.profitShare ?? a.laufenderAnteil)}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </Panel>

            <Panel title="USt-Voranmeldungen" subtitle="Quartale und XML-Export">
              {ustva.error && !ustva.data ? (
                <p className="section-note muted">{ustva.error}</p>
              ) : !ustva.data ? (
                <Skeleton lines={3} />
              ) : ustva.data.length === 0 ? (
                <p className="section-note muted">
                  Für {year} liegen keine USt-Voranmeldungsdaten vor. Sie werden aus den Rechnungen im DMS
                  berechnet (Paperless-Anbindung erforderlich).
                </p>
              ) : (
                <ul className="ustva-list">
                  {ustva.data.map((q) => (
                    <li key={q.quarter} className="ustva-row">
                      <div className="ustva-text">
                        <strong>Q{q.quarter} {year}</strong>
                        <span>
                          Netto 19 % {eur(q.aggregate.net_19)} · USt {eur(q.aggregate.vat_out)} · Vorsteuer{' '}
                          {eur(q.aggregate.vat_in)}
                        </span>
                      </div>
                      <span className="amt">{signedEur(q.zahllast)}</span>
                      <a
                        className={buttonClass('ghost', 'sm')}
                        href={ustvaXmlUrl(entity.id, year, q.quarter)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Icon name="download" size={15} />
                        <span>XML</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )}

        {plan && (
          <p className="dash-footnote">
            Berechnungen basieren auf den Buchungen und der Konfiguration von {entity.name}
            {plan.steps.length > 0 ? ` · Stand ${dateDE(new Date().toISOString())}` : ''}. Alle Angaben ohne Gewähr.
          </p>
        )}
      </div>
    </>
  );
}
