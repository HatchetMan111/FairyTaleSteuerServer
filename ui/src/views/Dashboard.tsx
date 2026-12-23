import { api } from '../lib/api';
import { dateDE, deadlineLabel, eur, monthYearDE, num, accountSourceLabel } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import { localizeHomeTask } from '../lib/localize';
import type { EntityMeta, HomeTask, TaxDeadline } from '../lib/types';
import { CategoryBars, MonthlyChart, Sparkline } from '../components/Charts';
import { Icon } from '../components/Icon';
import {
  Button,
  EmptyState,
  ErrorPanel,
  PageHeader,
  Panel,
  Skeleton,
} from '../components/ui';
import { EmptyYearOnboarding } from './EmptyYear';

export type NavigateFn = (view: string, params?: Record<string, string>) => void;

function taskView(task: HomeTask): string | null {
  if (!task.handlung) return null;
  const dialog = task.handlung.target?.dialog ?? '';
  if (dialog.startsWith('beleg') || dialog === 'rechnung') return 'documents';
  if (dialog.startsWith('kontoauszug')) return 'accounts';
  return 'bookings';
}

function nextDeadline(deadlines: TaxDeadline[] | undefined, entityId: string): TaxDeadline | null {
  if (!deadlines) return null;
  const list = deadlines
    .filter((d) => d.entityId === entityId)
    .slice()
    .sort((a, b) => a.daysUntil - b.daysUntil);
  const upcoming = list.find((d) => d.daysUntil >= 0);
  return upcoming ?? list[0] ?? null;
}

export function Dashboard({
  entity,
  year,
  refreshTick,
  onNavigate,
  onRefresh,
}: {
  entity: EntityMeta;
  year: number | null;
  refreshTick: number;
  onNavigate: NavigateFn;
  onRefresh: () => void;
}) {
  useDocumentTitle('Übersicht');
  const hasYear = year !== null && entity.years.includes(year);
  const keyBase = hasYear ? `${entity.id}:${year}:${refreshTick}` : null;

  const home = useAsync(keyBase ? `home:${keyBase}` : null, (s) => api.home(entity.id, year as number, s));
  const dash = useAsync(keyBase ? `dash:${keyBase}` : null, (s) => api.dashboard(entity.id, year as number, s));
  const recon = useAsync(keyBase ? `recon:${keyBase}` : null, (s) =>
    api.reconciliation(entity.id, year as number, s),
  );
  const deadlines = useAsync(`deadlines:${refreshTick}`, (s) => api.deadlines(s));

  if (year === null || !hasYear) {
    return (
      <>
        <PageHeader
          title="Übersicht"
          subtitle={`${entity.name}, noch kein Jahr mit Daten`}
          onRefresh={onRefresh}
        />
        <EmptyYearOnboarding entity={entity} onNavigate={onNavigate} />
      </>
    );
  }

  const data = home.data;
  const isPrivate = entity.kind.toLowerCase() === 'privat';
  const taxTotal = data?.kpis.tax.total ?? 0;
  const taxLabel =
    taxTotal < 0 ? 'Voraussichtliche Erstattung' : taxTotal > 0 ? 'Geschätzte Steuerlast' : 'Steuerschätzung';
  const taxTone = taxTotal < 0 ? 'positive' : taxTotal > 0 ? 'negative' : 'neutral';
  const deadline = nextDeadline(deadlines.data, entity.id);
  const dashboardFristen = dash.data?.fristen ?? [];
  const store = recon.data?.store;
  const reconCovered = store ? store.matched_to_document + store.no_receipt_needed : 0;
  const reconPct = store && store.total > 0 ? Math.min(100, Math.round((reconCovered / store.total) * 100)) : 0;

  return (
    <>
      <PageHeader
        title="Übersicht"
        subtitle={
          <>
            {entity.name}
            <span className="hide-sm"> · {isPrivate ? 'Jahr' : 'Geschäftsjahr'} {year}</span>
          </>
        }
        onRefresh={onRefresh}
        refreshing={home.loading}
      />

      {home.error && !data ? (
        <ErrorPanel message={home.error} onRetry={home.reload} />
      ) : !data ? (
        <div className="dash-grid">
          <div className="panel">
            <Skeleton lines={4} />
          </div>
          <div className="panel">
            <Skeleton lines={4} />
          </div>
          <div className="panel dash-wide">
            <Skeleton lines={5} />
          </div>
        </div>
      ) : (
        <div className="dash-stack">
          {home.error && (
            <div className="inline-warning" role="status">
              <Icon name="alertTriangle" size={16} />
              Aktualisierung fehlgeschlagen: {home.error}
            </div>
          )}

          <div className="dash-top">
            <section className="hero-card" aria-labelledby="hero-title">
              <div className="hero-card-main">
                <p className="hero-label" id="hero-title">
                  {isPrivate ? 'Überschuss' : 'Gewinn nach EÜR'} {year}
                </p>
                <div className="hero-figure-row">
                  <span className="hero-figure">{eur(data.kpis.profit)}</span>
                  <Sparkline values={data.profitSparkline ?? []} />
                </div>
                <div className="hero-stats">
                  <div className="hero-stat">
                    <span className="hero-stat-icon hero-stat-icon--in">
                      <Icon name="trendUp" size={16} />
                    </span>
                    <span className="hero-stat-label">Einnahmen</span>
                    <strong className="hero-stat-value">{eur(data.kpis.income)}</strong>
                  </div>
                  <div className="hero-stat">
                    <span className="hero-stat-icon hero-stat-icon--out">
                      <Icon name="trendDown" size={16} />
                    </span>
                    <span className="hero-stat-label">Ausgaben</span>
                    <strong className="hero-stat-value">{eur(data.kpis.expense)}</strong>
                  </div>
                </div>
              </div>
              <div className="hero-card-side">
                <p className="hero-side-label">{taxLabel}</p>
                <p className={`hero-side-figure hero-side-figure--${taxTone}`}>
                  {taxTotal < 0 ? `+${eur(Math.abs(taxTotal))}` : eur(Math.abs(taxTotal))}
                </p>
                <p className="hero-side-hint">
                  {taxTotal < 0
                    ? 'Laut aktueller Berechnung steht eine Erstattung aus.'
                    : taxTotal > 0
                      ? 'Laut aktueller Berechnung ist eine Nachzahlung zu erwarten.'
                      : 'Für das Jahr ist derzeit keine Steuerlast berechnet.'}
                </p>
                {deadline ? (
                  <div className="hero-deadline">
                    <Icon name="calendar" size={16} />
                    <div>
                      <span className="hero-deadline-label">Nächste Frist</span>
                      <span className="hero-deadline-title">{deadline.label}</span>
                      <span className={`hero-deadline-meta${deadline.overdue ? ' is-overdue' : ''}`}>
                        {dateDE(deadline.dueDate)} · {deadlineLabel(deadline.daysUntil)}
                      </span>
                    </div>
                  </div>
                ) : null}
                <Button variant="secondary" size="sm" onClick={() => onNavigate('taxes')}>
                  Steuerprüfung öffnen
                </Button>
              </div>
            </section>

            <Panel
              title="Fristen & Formulare"
              subtitle={`Steuerjahr ${year}`}
              action={
                <Button variant="ghost" size="sm" onClick={() => onNavigate('taxes')}>
                  Details
                </Button>
              }
            >
              {dash.loading && !dash.data ? (
                <Skeleton lines={3} />
              ) : dashboardFristen.length > 0 ? (
                <ul className="frist-list">
                  {dashboardFristen.slice(0, 3).map((f) => (
                    <li key={f.key} className="frist-row">
                      <div className="frist-text">
                        <strong>{f.label}</strong>
                        <span>
                          {dateDE(f.dueDate)} · {f.amountLabel}
                        </span>
                      </div>
                      <span className="frist-amount">{eur(f.amount)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon="calendar"
                  title="Keine Fristen berechnet"
                  text="Fristen erscheinen, sobald die Steuerkonfiguration vollständig ist."
                />
              )}
              {dash.data?.partner && dash.data.partner.length > 0 && (
                <div className="partner-strip">
                  <span className="partner-title">Gewinnverteilung</span>
                  {dash.data.partner.map((p) => (
                    <span key={p.name} className="partner-chip">
                      {p.name}: {eur(p.anteil)}
                    </span>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <div className="dash-mid">
            <Panel
              title="Verlauf"
              subtitle="Monatliche Einnahmen und Ausgaben"
              className="dash-chart-panel"
            >
              {data.monthly ? (
                <MonthlyChart
                  labels={data.monthly.labels}
                  income={data.monthly.income}
                  expense={data.monthly.expense}
                />
              ) : (
                <EmptyState icon="overview" title="Kein Verlauf verfügbar" text="Für dieses Jahr fehlen Monatsdaten." />
              )}
            </Panel>

            <div className="dash-side-stack">
              <Panel
                title="Kontostände"
                subtitle={data.liquidity ? `Stand ${monthYearDE(`${year}-12-31`)}` : undefined}
                action={
                  <Button variant="ghost" size="sm" onClick={() => onNavigate('accounts')}>
                    Konten
                  </Button>
                }
              >
                {data.liquidity && data.liquidity.accounts.length > 0 ? (
                  <>
                    <ul className="account-list">
                      {data.liquidity.accounts.map((acc) => (
                        <li key={`${acc.source}-${acc.name}`} className="account-row">
                          <span className="account-avatar" aria-hidden="true">
                            {(acc.initials || acc.name.slice(0, 1) || '?').slice(0, 1)}
                          </span>
                          <span className="account-text">
                            <strong>{acc.name}</strong>
                            <span>{accountSourceLabel(acc.source)}</span>
                          </span>
                          <span className="account-balance">{eur(acc.balance)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="account-total">
                      <span>Gesamt</span>
                      <strong>{eur(data.liquidity.now)}</strong>
                    </div>
                  </>
                ) : (
                  <EmptyState
                    icon="wallet"
                    title="Keine Konten"
                    text="Kontostände erscheinen nach dem ersten Kontoauszug-Import."
                  />
                )}
              </Panel>

              {store && store.total > 0 && (
                <Panel title="Belegabgleich" subtitle={`${num(store.total)} Buchungen im Jahr`}>
                  <div className="progress-row">
                    <div className="progress-head">
                      <span>Abgedeckt</span>
                      <strong>{reconPct} %</strong>
                    </div>
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={reconPct}
                      aria-label="Abgedeckte Buchungen"
                    >
                      <span className="progress-fill" style={{ width: `${reconPct}%` }} />
                    </div>
                    <p className="progress-hint">
                      {num(store.matched_to_document)} mit Beleg verknüpft, {num(store.no_receipt_needed)} ohne
                      Belegbedarf, {num(store.receipt_missing)} ohne Beleg.
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => onNavigate('documents')}>
                    Belege ansehen
                  </Button>
                </Panel>
              )}
            </div>
          </div>

          <div className="dash-bottom">
            <Panel title="Größte Kategorien" subtitle={isPrivate ? 'Ausgaben im Überblick' : 'Ausgaben nach Kategorie'}>
              {data.categories && data.categories.length > 0 ? (
                <CategoryBars items={data.categories.slice(0, 6)} />
              ) : (
                <EmptyState icon="overview" title="Keine Kategorien" text="Es sind noch keine Ausgaben kategorisiert." />
              )}
            </Panel>

            <Panel
              title="Offene Punkte"
              subtitle={
                data.tasks && data.tasks.length > 0
                  ? `${num(data.tasks.length)} ${data.tasks.length === 1 ? 'Hinweis' : 'Hinweise'} prüfen`
                  : 'Alles im Blick'
              }
            >
              {data.tasks && data.tasks.length > 0 ? (
                <ul className="task-list">
                  {data.tasks.slice(0, 5).map((task, idx) => {
                    const view = taskView(task);
                    const copy = localizeHomeTask(task);
                    const content = (
                      <>
                        <span className="task-icon" aria-hidden="true">
                          <Icon name={task.tone === 'warn' ? 'alertTriangle' : 'info'} size={17} />
                        </span>
                        <span className="task-text">
                          <strong>{copy.title}</strong>
                          <span>{copy.sub}</span>
                        </span>
                        {view && <Icon name="chevronRight" size={17} className="task-chevron" />}
                      </>
                    );
                    return (
                      <li key={`${task.kind ?? 'task'}-${task.ref ?? idx}`}>
                        {view ? (
                          <button type="button" className="task-row" onClick={() => onNavigate(view)}>
                            {content}
                          </button>
                        ) : (
                          <div className="task-row task-row--static">{content}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyState icon="check" title="Keine offenen Punkte" text="Für dieses Jahr sind keine Hinweise hinterlegt." />
              )}
              {data.tasks && data.tasks.length > 5 && (
                <p className="panel-footnote">… und {num(data.tasks.length - 5)} weitere Hinweise</p>
              )}
            </Panel>
          </div>

          <p className="dash-footnote">
            Alle Beträge in Euro. Berechnung basiert auf den importierten Buchungen
            {dash.data?.load ? ` · Voraussichtliche Steuerlast ${eur(dash.data.load.total)}` : ''}.
          </p>
        </div>
      )}
    </>
  );
}
