import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import {
  dateDE,
  eur,
  kindLabel,
  num,
  signedEur,
  sourceLabel,
} from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import type { EntityMeta, TxRow } from '../lib/types';
import { Drawer } from '../components/Drawer';
import { Icon } from '../components/Icon';
import {
  Badge,
  Button,
  EmptyState,
  ErrorPanel,
  PageHeader,
  Panel,
  Skeleton,
  type Tone,
} from '../components/ui';
import { NoYearState } from './EmptyYear';
import type { NavigateFn } from './Dashboard';

type KindFilter = 'all' | 'income' | 'expense' | 'neutral';
type StatusFilter = 'all' | 'unclassified' | 'classified';
type SortKey = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';

const PAGE_SIZE = 40;

function sourceTone(source: string): Tone {
  switch (source) {
    case 'unclassified':
      return 'warn';
    case 'document':
      return 'ok';
    case 'manual':
      return 'info';
    case 'rule':
      return 'brand';
    default:
      return 'neutral';
  }
}

function amountClass(amount: number): string {
  if (amount > 0) return 'amt amt--in';
  if (amount < 0) return 'amt amt--out';
  return 'amt';
}

export function Transactions({
  entity,
  year,
  refreshTick,
  params,
  onNavigate,
  onRefresh,
}: {
  entity: EntityMeta;
  year: number | null;
  refreshTick: number;
  params?: Record<string, string>;
  onNavigate: NavigateFn;
  onRefresh: () => void;
}) {
  useDocumentTitle('Buchungen');
  const hasYear = year !== null && entity.years.includes(year);
  const data = useAsync(hasYear ? `tx:${entity.id}:${year}:${refreshTick}` : null, (s) =>
    api.transactions(entity.id, year as number, s),
  );

  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState<SortKey>('date-desc');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const paramStatus = params?.status;
  const paramSearch = params?.q;
  useEffect(() => {
    if (paramStatus === 'unclassified') setStatus('unclassified');
    if (paramSearch) setSearch(paramSearch);
  }, [paramStatus, paramSearch]);

  const rows = data.data?.rows ?? [];
  const categories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.category).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'de')),
    [rows],
  );

  useEffect(() => {
    setVisible(PAGE_SIZE);
  }, [search, kind, status, category, sort, entity.id, year]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (kind !== 'all' && r.kind !== kind) return false;
      if (status === 'unclassified' && r.source !== 'unclassified') return false;
      if (status === 'classified' && r.source === 'unclassified') return false;
      if (category !== 'all' && r.category !== category) return false;
      if (needle) {
        const hay = [
          r.counterparty,
          r.purpose ?? '',
          r.category,
          r.kz ?? '',
          r.accountKey,
          r.receipt?.title ?? '',
          r.receipt?.invoiceNumber ?? '',
          r.matchedRule?.label ?? '',
          r.rule ?? '',
          r.id,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    list = list.slice().sort((a, b) => {
      switch (sort) {
        case 'date-asc':
          return a.bookingDate.localeCompare(b.bookingDate) || a.id.localeCompare(b.id);
        case 'amount-desc':
          return Math.abs(b.amount) - Math.abs(a.amount);
        case 'amount-asc':
          return Math.abs(a.amount) - Math.abs(b.amount);
        default:
          return b.bookingDate.localeCompare(a.bookingDate) || b.id.localeCompare(a.id);
      }
    });
    return list;
  }, [rows, search, kind, status, category, sort]);

  const selected = selectedId ? rows.find((r) => r.id === selectedId) ?? null : null;
  const filtersActive = search.trim() !== '' || kind !== 'all' || status !== 'all' || category !== 'all';
  const resetFilters = () => {
    setSearch('');
    setKind('all');
    setStatus('all');
    setCategory('all');
  };

  if (year === null || !hasYear) {
    return (
      <>
        <PageHeader title="Buchungen" subtitle={`${entity.name}, noch kein Jahr mit Daten`} onRefresh={onRefresh} />
        <NoYearState entity={entity} onNavigate={onNavigate} icon="bookings" title="Noch keine Buchungen vorhanden" />
      </>
    );
  }

  const totals = data.data?.totals;
  const coverage = data.data?.coverage;
  const shown = filtered.slice(0, visible);
  const unclassifiedCount = coverage?.unclassified?.length ?? rows.filter((r) => r.source === 'unclassified').length;

  const openRow = (row: TxRow) => setSelectedId(row.id);

  return (
    <>
      <PageHeader
        title="Buchungen"
        subtitle={data.data ? `${num(rows.length)} Buchungen für ${year} · ${num(unclassifiedCount)} unklassifiziert` : `Jahr ${year}`}
        onRefresh={onRefresh}
        refreshing={data.loading}
      />

      {data.error && !data.data ? (
        <ErrorPanel message={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <Panel>
          <Skeleton lines={6} />
        </Panel>
      ) : (
        <div className="view-stack">
          {totals && (
            <div className="stat-strip">
              <div className="stat-card">
                <span className="stat-label">Einnahmen</span>
                <strong className="stat-value amt--in">{eur(totals.incomeNet)}</strong>
                <span className="stat-sub">netto · USt {eur(totals.outputVat)}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Ausgaben</span>
                <strong className="stat-value amt--out">{eur(Math.abs(totals.expenseNet))}</strong>
                <span className="stat-sub">netto · Vorsteuer {eur(totals.inputVat)}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Gewinn (EÜR)</span>
                <strong className="stat-value">{eur(totals.profit)}</strong>
                <span className="stat-sub">Einnahmen minus Ausgaben</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">USt-Zahllast</span>
                <strong className="stat-value">{eur(totals.vatPayable)}</strong>
                <span className="stat-sub">Umsatzsteuer minus Vorsteuer</span>
              </div>
            </div>
          )}

          {unclassifiedCount > 0 && (
            <div className={`callout ${status === 'unclassified' ? 'callout--info' : 'callout--warn'}`}>
              <Icon name={status === 'unclassified' ? 'info' : 'alertTriangle'} size={18} />
              <p>
                {status === 'unclassified' ? (
                  <>
                    Es werden nur unklassifizierte Buchungen angezeigt ({num(unclassifiedCount)}). Weise sie in der
                    klassischen Oberfläche oder per Regel einer Kategorie zu.
                  </>
                ) : (
                  <>
                    <strong>{num(unclassifiedCount)} Buchungen</strong> sind noch unklassifiziert und verfälschen
                    Gewinn und Umsatzsteuer.
                  </>
                )}
              </p>
              {status === 'unclassified' ? (
                <Button variant="secondary" size="sm" onClick={() => setStatus('all')}>
                  Alle anzeigen
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => setStatus('unclassified')}>
                  Nur unklassifizierte
                </Button>
              )}
            </div>
          )}

          <div className="toolbar" role="search">
            <div className="search-box">
              <Icon name="search" size={17} />
              <input
                type="search"
                className="input"
                placeholder="Empfänger, Zweck, Kategorie, Beleg suchen"
                aria-label="Buchungen durchsuchen"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="segmented" role="group" aria-label="Buchungsart">
              {(
                [
                  ['all', 'Alle'],
                  ['income', 'Einnahmen'],
                  ['expense', 'Ausgaben'],
                  ['neutral', 'Neutral'],
                ] as Array<[KindFilter, string]>
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`segmented-btn${kind === value ? ' is-active' : ''}`}
                  aria-pressed={kind === value}
                  onClick={() => setKind(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="select-wrap">
              <select
                className="input select"
                aria-label="Status filtern"
                value={status}
                onChange={(e) => setStatus(e.target.value as StatusFilter)}
              >
                <option value="all">Alle Status</option>
                <option value="unclassified">Unklassifiziert</option>
                <option value="classified">Klassifiziert</option>
              </select>
              <Icon name="chevronDown" size={16} />
            </div>
            <div className="select-wrap">
              <select
                className="input select"
                aria-label="Kategorie filtern"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="all">Alle Kategorien</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <Icon name="chevronDown" size={16} />
            </div>
            <div className="select-wrap">
              <select
                className="input select"
                aria-label="Sortierung"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
              >
                <option value="date-desc">Neueste zuerst</option>
                <option value="date-asc">Älteste zuerst</option>
                <option value="amount-desc">Höchster Betrag</option>
                <option value="amount-asc">Niedrigster Betrag</option>
              </select>
              <Icon name="chevronDown" size={16} />
            </div>
            {filtersActive && (
              <Button variant="ghost" size="sm" icon="close" onClick={resetFilters}>
                Filter zurücksetzen
              </Button>
            )}
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon="search"
              title="Keine passenden Buchungen"
              text="Für die gewählten Filter gibt es keine Treffer."
              action={
                <Button variant="secondary" icon="refresh" onClick={resetFilters}>
                  Filter zurücksetzen
                </Button>
              }
            />
          ) : (
            <>
              <Panel padded={false} className="tx-panel">
                <div className="table-wrap">
                  <table className="data-table tx-table">
                    <thead>
                      <tr>
                        <th scope="col">Datum</th>
                        <th scope="col">Buchung</th>
                        <th scope="col">Kategorie</th>
                        <th scope="col">Beleg</th>
                        <th scope="col" className="th-right">
                          Betrag
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((row) => (
                        <tr
                          key={row.id}
                          className="row-click"
                          tabIndex={0}
                          role="button"
                          aria-label={`Buchung ${row.counterparty}, ${signedEur(row.amount)} öffnen`}
                          onClick={() => openRow(row)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openRow(row);
                            }
                          }}
                        >
                          <td className="cell-date">{dateDE(row.bookingDate)}</td>
                          <td>
                            <div className="tx-party">
                              <strong>{row.counterparty}</strong>
                              <span>{row.purpose || '—'}</span>
                            </div>
                          </td>
                          <td>
                            <div className="tx-cat">
                              <span>{row.category}</span>
                              <span className="tx-tags">
                                <Badge tone={sourceTone(row.source)}>{sourceLabel(row.source)}</Badge>
                                {row.kz ? <span className="kz-tag">Kz {row.kz}</span> : null}
                              </span>
                            </div>
                          </td>
                          <td>
                            {row.receipt?.title ? (
                              <span className="receipt-chip">
                                <Icon name="file" size={15} />
                                <span>{row.receipt.title}</span>
                              </span>
                            ) : (
                              <span className="muted">–</span>
                            )}
                          </td>
                          <td className="td-right">
                            <div className="tx-amount-col">
                              <strong className={amountClass(row.amount)}>{signedEur(row.amount)}</strong>
                              <span>
                                Netto {eur(row.net)} · USt {eur(row.vat)}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <ul className="tx-cards">
                  {shown.map((row) => (
                    <li key={row.id}>
                      <button type="button" className="tx-card" onClick={() => openRow(row)} aria-label={`Buchung ${row.counterparty} öffnen`}>
                        <div className="tx-card-top">
                          <strong>{row.counterparty}</strong>
                          <span className={amountClass(row.amount)}>{signedEur(row.amount)}</span>
                        </div>
                        {row.purpose && <p className="tx-card-purpose">{row.purpose}</p>}
                        <div className="tx-card-meta">
                          <span>{dateDE(row.bookingDate)}</span>
                          <Badge tone={sourceTone(row.source)}>{sourceLabel(row.source)}</Badge>
                          <span className="tx-card-cat">{row.category}</span>
                          {row.receipt?.title ? (
                            <span className="tx-card-receipt">
                              <Icon name="file" size={13} /> Beleg
                            </span>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </Panel>

              <div className="list-footer">
                <span>
                  {num(Math.min(visible, filtered.length))} von {num(filtered.length)} Buchungen
                  {filtered.length !== rows.length ? ` (gefiltert aus ${num(rows.length)})` : ''}
                </span>
                {filtered.length > visible && (
                  <Button variant="secondary" size="sm" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
                    Weitere {Math.min(PAGE_SIZE, filtered.length - visible)} anzeigen
                  </Button>
                )}
              </div>
            </>
          )}

          <Drawer
            open={!!selected}
            onClose={() => setSelectedId(null)}
            title={selected?.counterparty ?? ''}
            subtitle={selected ? `${dateDE(selected.bookingDate)} · ${kindLabel(selected.kind)}` : undefined}
            footer={
              <Button variant="secondary" onClick={() => setSelectedId(null)}>
                Schließen
              </Button>
            }
          >
            {selected && (
              <div className="detail-stack">
                <div className="detail-amount-row">
                  <span className={`detail-amount ${amountClass(selected.amount)}`}>{signedEur(selected.amount)}</span>
                  <div className="detail-badges">
                    <Badge tone={kindTone(selected.kind)}>{kindLabel(selected.kind)}</Badge>
                    <Badge tone={sourceTone(selected.source)}>{sourceLabel(selected.source)}</Badge>
                  </div>
                </div>

                {selected.purpose && (
                  <div className="detail-block">
                    <span className="detail-label">Verwendungszweck</span>
                    <p className="detail-text">{selected.purpose}</p>
                  </div>
                )}

                <div className="detail-block">
                  <span className="detail-label">Beträge</span>
                  <dl className="kv-grid">
                    <div>
                      <dt>Brutto</dt>
                      <dd>{eur(selected.gross)}</dd>
                    </div>
                    <div>
                      <dt>Netto</dt>
                      <dd>{eur(selected.net)}</dd>
                    </div>
                    <div>
                      <dt>Umsatzsteuer</dt>
                      <dd>{eur(selected.vat)}</dd>
                    </div>
                    <div>
                      <dt>Kategorie</dt>
                      <dd>{selected.category}</dd>
                    </div>
                    <div>
                      <dt>Kennzahl (Kz)</dt>
                      <dd>{selected.kz || '–'}</dd>
                    </div>
                    <div>
                      <dt>Konto</dt>
                      <dd>{selected.account || selected.accountKey}</dd>
                    </div>
                  </dl>
                </div>

                <div className="detail-block">
                  <span className="detail-label">Zuordnung</span>
                  <dl className="kv-grid">
                    <div>
                      <dt>Quelle</dt>
                      <dd>{sourceLabel(selected.source)}</dd>
                    </div>
                    <div>
                      <dt>Regel</dt>
                      <dd>{selected.matchedRule?.label || selected.rule || '–'}</dd>
                    </div>
                    <div>
                      <dt>Gegen-IBAN</dt>
                      <dd className="mono">{selected.counterpartyIban || '–'}</dd>
                    </div>
                    <div>
                      <dt>Buchungs-ID</dt>
                      <dd className="mono">{selected.id}</dd>
                    </div>
                  </dl>
                </div>

                <div className="detail-block">
                  <span className="detail-label">Beleg</span>
                  {selected.receipt?.title ? (
                    <div className="mini-card">
                      <div className="mini-card-text">
                        <strong>{selected.receipt.title}</strong>
                        <span>
                          {selected.receipt.invoiceNumber ? `Nr. ${selected.receipt.invoiceNumber}` : 'Ohne Nummer'}
                          {selected.receipt.gross != null ? ` · ${eur(selected.receipt.gross)} brutto` : ''}
                        </span>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="search"
                        onClick={() => {
                          onNavigate('documents', { q: selected.receipt?.invoiceNumber || selected.receipt?.title || '' });
                          setSelectedId(null);
                        }}
                      >
                        In Belegen öffnen
                      </Button>
                    </div>
                  ) : (
                    <div className="mini-card mini-card--muted">
                      <div className="mini-card-text">
                        <strong>Kein Beleg verknüpft</strong>
                        <span>Belege können in der Beleg-Ansicht hochgeladen und Buchungen zugeordnet werden.</span>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="file"
                        onClick={() => {
                          onNavigate('documents', {});
                          setSelectedId(null);
                        }}
                      >
                        Zu den Belegen
                      </Button>
                    </div>
                  )}
                </div>

                {selected.raw && Object.keys(selected.raw).length > 0 && (
                  <details className="raw-details">
                    <summary>Rohdaten der Buchung</summary>
                    <pre>{JSON.stringify(selected.raw, null, 2)}</pre>
                  </details>
                )}
              </div>
            )}
          </Drawer>
        </div>
      )}
    </>
  );
}

function kindTone(kind: string): Tone {
  if (kind === 'income') return 'ok';
  if (kind === 'expense') return 'negative';
  return 'neutral';
}
