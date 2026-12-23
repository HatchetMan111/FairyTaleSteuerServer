import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  api,
  documentFileUrl,
  fileToBase64,
  waitForDocumentsRebuild,
} from '../lib/api';
import {
  dateDE,
  directionLabel,
  eur,
  fileSize,
  num,
  signedEur,
} from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import { invoiceKindLabel, localizeInvoiceKindReason } from '../lib/localize';
import type { DmsDocument, EntityMeta, NotifyFn, TxRow } from '../lib/types';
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
  buttonClass,
} from '../components/ui';
import { NoYearState } from './EmptyYear';
import type { NavigateFn } from './Dashboard';

const MAX_UPLOAD_BYTES = 22 * 1024 * 1024;

type DirectionFilter = 'all' | 'incoming' | 'outgoing';
type LinkedFilter = 'all' | 'linked' | 'open';
type SortKey = 'date-desc' | 'date-asc' | 'gross-desc';

function docIconName(doc: DmsDocument): 'file' | 'documents' {
  return doc.mimeType && doc.mimeType.startsWith('image/') ? 'documents' : 'file';
}

function validateFile(file: File): string | null {
  if (file.size === 0) return 'Die Datei ist leer.';
  if (file.size > MAX_UPLOAD_BYTES) return 'Die Datei ist größer als 22 MB.';
  return null;
}

export function Documents({
  entity,
  year,
  refreshTick,
  params,
  onNavigate,
  onRefresh,
  notify,
}: {
  entity: EntityMeta;
  year: number | null;
  refreshTick: number;
  params?: Record<string, string>;
  onNavigate: NavigateFn;
  onRefresh: () => void;
  notify: NotifyFn;
}) {
  useDocumentTitle('Belege');
  const hasYear = year !== null && entity.years.includes(year);
  return (
    <>
      {hasYear && (
        <DocumentsView
          entity={entity}
          year={year as number}
          refreshTick={refreshTick}
          params={params}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}
      {!hasYear && (
        <>
          <PageHeader title="Belege" subtitle={`${entity.name}, noch kein Jahr mit Daten`} onRefresh={onRefresh} />
          <NoYearState entity={entity} onNavigate={onNavigate} icon="documents" title="Noch keine Belege vorhanden" />
        </>
      )}
    </>
  );
}

function DocumentsView({
  entity,
  year,
  refreshTick,
  params,
  onRefresh,
  notify,
}: {
  entity: EntityMeta;
  year: number;
  refreshTick: number;
  params?: Record<string, string>;
  onRefresh: () => void;
  notify: NotifyFn;
}) {
  const keyBase = `${entity.id}:${year}:${refreshTick}`;
  const docs = useAsync(`docs:${keyBase}`, (s) => api.documents(entity.id, year, s));
  const tx = useAsync(`doctx:${keyBase}`, (s) => api.transactions(entity.id, year, s));

  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<DirectionFilter>('all');
  const [linked, setLinked] = useState<LinkedFilter>('all');
  const [sort, setSort] = useState<SortKey>('date-desc');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Upload-Drawer
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Verknüpfen im Detail-Drawer
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');
  const [linkTxId, setLinkTxId] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const paramSearch = params?.q;
  useEffect(() => {
    if (paramSearch) setSearch(paramSearch);
  }, [paramSearch]);

  const documents = docs.data?.documents ?? [];
  const txRows = tx.data?.rows ?? [];
  const txById = useMemo(() => new Map(txRows.map((r) => [r.id, r])), [txRows]);

  const linkedCount = documents.filter((d) => d.linkedTxIds && d.linkedTxIds.length > 0).length;
  const grossSum = documents.reduce((sum, d) => sum + (d.gross ?? 0), 0);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    let list = documents.filter((d) => {
      if (direction !== 'all' && d.direction !== direction) return false;
      if (linked === 'linked' && !(d.linkedTxIds && d.linkedTxIds.length > 0)) return false;
      if (linked === 'open' && d.linkedTxIds && d.linkedTxIds.length > 0) return false;
      if (needle) {
        const hay = [
          d.title,
          d.correspondent ?? '',
          d.invoiceNumber ?? '',
          d.documentType ?? '',
          (d.tags ?? []).join(' '),
          d.category ?? '',
          d.aiNote ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    list = list.slice().sort((a, b) => {
      if (sort === 'gross-desc') return Math.abs(b.gross ?? 0) - Math.abs(a.gross ?? 0);
      const da = a.created ?? a.added ?? '';
      const db = b.created ?? b.added ?? '';
      return sort === 'date-asc' ? da.localeCompare(db) : db.localeCompare(da);
    });
    return list;
  }, [documents, search, direction, linked, sort]);

  const selected = selectedId ? documents.find((d) => d.id === selectedId) ?? null : null;
  const filtersActive = search.trim() !== '' || direction !== 'all' || linked !== 'all';
  const resetFilters = () => {
    setSearch('');
    setDirection('all');
    setLinked('all');
  };

  const closeDetail = () => {
    setSelectedId(null);
    setLinkOpen(false);
    setLinkSearch('');
    setLinkTxId(null);
    setLinkError(null);
  };

  const openUpload = () => {
    setUploadFile(null);
    setUploadError(null);
    setUploadOpen(true);
  };

  const chooseFile = (file: File | null) => {
    setUploadFile(file);
    setUploadError(file ? validateFile(file) : null);
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    if (file) chooseFile(file);
  };

  const doUpload = async () => {
    if (!uploadFile) {
      setUploadError('Bitte zuerst eine Datei auswählen.');
      return;
    }
    const problem = validateFile(uploadFile);
    if (problem) {
      setUploadError(problem);
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const contentBase64 = await fileToBase64(uploadFile);
      const res = await api.uploadDocument(entity.id, year, {
        filename: uploadFile.name,
        contentBase64,
        mimeType: uploadFile.type || undefined,
      });
      if (res.rebuilding) {
        await waitForDocumentsRebuild().catch(() => undefined);
      }
      notify(`Beleg „${uploadFile.name}“ hochgeladen.`, 'success');
      setUploadOpen(false);
      setUploadFile(null);
      docs.reload();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const linkCandidates = useMemo(() => {
    if (!selected) return [];
    const needle = linkSearch.trim().toLowerCase();
    const gross = Math.abs(selected.gross ?? 0);
    const list = txRows.filter((r) => {
      if (selected.linkedTxIds?.includes(r.id)) return false;
      if (!needle) return true;
      const hay = [r.counterparty, r.purpose ?? '', r.category, r.bookingDate, r.id].join(' ').toLowerCase();
      return hay.includes(needle);
    });
    return list
      .slice()
      .sort((a, b) => {
        const da = gross > 0 ? Math.abs(Math.abs(a.amount) - gross) : 0;
        const db = gross > 0 ? Math.abs(Math.abs(b.amount) - gross) : 0;
        if (Math.abs(da - db) > 0.001) return da - db;
        return b.bookingDate.localeCompare(a.bookingDate);
      })
      .slice(0, 15);
  }, [selected, txRows, linkSearch]);

  const doLink = async () => {
    if (!selected || !linkTxId) return;
    setLinking(true);
    setLinkError(null);
    try {
      const res = await api.linkDocument(entity.id, selected.id, linkTxId);
      if (res.rebuilding) await waitForDocumentsRebuild().catch(() => undefined);
      notify('Beleg wurde mit der Buchung verknüpft.', 'success');
      setLinkOpen(false);
      setLinkSearch('');
      setLinkTxId(null);
      docs.reload();
      tx.reload();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : String(err));
    } finally {
      setLinking(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Belege"
        subtitle={
          docs.data
            ? `${num(documents.length)} Belege für ${year} · ${num(linkedCount)} mit Buchung verknüpft`
            : `Jahr ${year}`
        }
        onRefresh={onRefresh}
        refreshing={docs.loading}
        actions={
          <Button variant="primary" icon="upload" onClick={openUpload}>
            Beleg hochladen
          </Button>
        }
      />

      {docs.error && !docs.data ? (
        <ErrorPanel message={docs.error} onRetry={docs.reload} />
      ) : !docs.data ? (
        <Panel>
          <Skeleton lines={6} />
        </Panel>
      ) : (
        <div className="view-stack">
          <div className="stat-strip">
            <div className="stat-card">
              <span className="stat-label">Belege gesamt</span>
              <strong className="stat-value">{num(documents.length)}</strong>
              <span className="stat-sub">DMS: {docs.data.dmsKind === 'builtin' ? 'integriert' : docs.data.dmsKind}</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Mit Buchung verknüpft</span>
              <strong className="stat-value amt--in">{num(linkedCount)}</strong>
              <span className="stat-sub">{num(documents.length - linkedCount)} noch offen</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Brutto-Volumen</span>
              <strong className="stat-value">{eur(grossSum)}</strong>
              <span className="stat-sub">Summe der Belegbeträge</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Ohne Beleg</span>
              <strong className="stat-value">{num(Math.max(0, (tx.data?.coverage.transactions ?? 0) - linkedCount))}</strong>
              <span className="stat-sub">Buchungen im Jahr ohne Zuordnung</span>
            </div>
          </div>

          {documents.length === 0 ? (
            <EmptyState
              icon="documents"
              title="Noch keine Belege für dieses Jahr"
              text="Lade Rechnungen, Quittungen oder andere Belege als PDF oder Bild hoch. Sie werden im DMS gespeichert und können Buchungen zugeordnet werden."
              action={
                <Button variant="primary" icon="upload" onClick={openUpload}>
                  Ersten Beleg hochladen
                </Button>
              }
            />
          ) : (
            <>
              <div className="toolbar" role="search">
                <div className="search-box">
                  <Icon name="search" size={17} />
                  <input
                    type="search"
                    className="input"
                    placeholder="Titel, Aussteller, Rechnungsnummer, Tag suchen"
                    aria-label="Belege durchsuchen"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <div className="select-wrap">
                  <select
                    className="input select"
                    aria-label="Richtung filtern"
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as DirectionFilter)}
                  >
                    <option value="all">Alle Richtungen</option>
                    <option value="incoming">Eingang</option>
                    <option value="outgoing">Ausgang</option>
                  </select>
                  <Icon name="chevronDown" size={16} />
                </div>
                <div className="select-wrap">
                  <select
                    className="input select"
                    aria-label="Verknüpfung filtern"
                    value={linked}
                    onChange={(e) => setLinked(e.target.value as LinkedFilter)}
                  >
                    <option value="all">Alle Belege</option>
                    <option value="linked">Nur verknüpfte</option>
                    <option value="open">Nur offene</option>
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
                    <option value="gross-desc">Höchster Betrag</option>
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
                  title="Keine passenden Belege"
                  text="Für die gewählten Filter gibt es keine Treffer."
                  action={
                    <Button variant="secondary" icon="refresh" onClick={resetFilters}>
                      Filter zurücksetzen
                    </Button>
                  }
                />
              ) : (
                <ul className="doc-grid">
                  {filtered.map((doc) => {
                    const isLinked = !!(doc.linkedTxIds && doc.linkedTxIds.length > 0);
                    return (
                      <li key={doc.id}>
                        <button
                          type="button"
                          className="doc-card"
                          onClick={() => {
                            setSelectedId(doc.id);
                            setLinkOpen(false);
                            setLinkSearch('');
                            setLinkTxId(null);
                            setLinkError(null);
                          }}
                          aria-label={`Beleg ${doc.title} öffnen`}
                        >
                          <div className="doc-card-top">
                            <span className="doc-card-icon" aria-hidden="true">
                              <Icon name={docIconName(doc)} size={20} />
                            </span>
                            <span className="doc-card-title">
                              <strong>{doc.title}</strong>
                              <span>{doc.correspondent || 'Unbekannter Aussteller'}</span>
                            </span>
                            {doc.gross != null && <span className="doc-card-amount">{eur(doc.gross)}</span>}
                          </div>
                          <div className="doc-card-meta">
                            <span>{dateDE(doc.created || doc.added)}</span>
                            {doc.invoiceNumber && <span>Nr. {doc.invoiceNumber}</span>}
                            <Badge tone={doc.direction === 'outgoing' ? 'info' : 'neutral'}>
                              {directionLabel(doc.direction)}
                            </Badge>
                            {isLinked ? <Badge tone="ok">Verknüpft</Badge> : <Badge tone="warn">Offen</Badge>}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="list-footer list-footer--plain">
                {num(filtered.length)} von {num(documents.length)} Belegen
              </p>
            </>
          )}

          {/* Detail-Drawer */}
          <Drawer
            open={!!selected}
            onClose={closeDetail}
            title={selected?.title ?? ''}
            subtitle={selected ? `${selected.correspondent || 'Unbekannter Aussteller'} · ${dateDE(selected.created)}` : undefined}
            size="lg"
            footer={
              <>
                {selected && (
                  <a
                    className={buttonClass('primary', 'md')}
                    href={documentFileUrl(entity.id, year, selected.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Icon name="externalLink" size={17} />
                    <span>Datei öffnen</span>
                  </a>
                )}
                <Button variant="secondary" onClick={closeDetail}>
                  Schließen
                </Button>
              </>
            }
          >
            {selected && (
              <div className="detail-stack">
                <div className="detail-amount-row">
                  <span className="detail-amount">{selected.gross != null ? eur(selected.gross) : 'Betrag unbekannt'}</span>
                  <div className="detail-badges">
                    {selected.direction && (
                      <Badge tone={selected.direction === 'outgoing' ? 'info' : 'neutral'}>
                        {directionLabel(selected.direction)}
                      </Badge>
                    )}
                    {selected.invoiceKind && <Badge tone="brand">{invoiceKindLabel(selected.invoiceKind)}</Badge>}
                    {selected.paymentStatus && <Badge tone="neutral">{selected.paymentStatus}</Badge>}
                  </div>
                </div>

                {selected.invoiceKindReason && (
                  <p className="detail-note">{localizeInvoiceKindReason(selected.invoiceKindReason)}</p>
                )}

                <div className="detail-block">
                  <span className="detail-label">Belegdaten</span>
                  <dl className="kv-grid">
                    <div>
                      <dt>Aussteller</dt>
                      <dd>{selected.correspondent || '–'}</dd>
                    </div>
                    <div>
                      <dt>Dokumenttyp</dt>
                      <dd>{selected.documentType || '–'}</dd>
                    </div>
                    <div>
                      <dt>Rechnungsnummer</dt>
                      <dd>{selected.invoiceNumber || '–'}</dd>
                    </div>
                    <div>
                      <dt>Belegdatum</dt>
                      <dd>{dateDE(selected.created)}</dd>
                    </div>
                    <div>
                      <dt>Hinzugefügt</dt>
                      <dd>{dateDE(selected.added)}</dd>
                    </div>
                    <div>
                      <dt>Quelle</dt>
                      <dd>{selected.dms === 'builtin' ? 'Integriertes DMS' : selected.dms}</dd>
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
                      <dt>Brutto</dt>
                      <dd>{eur(selected.gross)}</dd>
                    </div>
                    <div>
                      <dt>Kategorie</dt>
                      <dd>{selected.category || '–'}</dd>
                    </div>
                    {selected.dueDate && (
                      <div>
                        <dt>Fällig am</dt>
                        <dd>{dateDE(selected.dueDate)}</dd>
                      </div>
                    )}
                    {selected.amountToPay != null && (
                      <div>
                        <dt>Offener Betrag</dt>
                        <dd>{eur(selected.amountToPay)}</dd>
                      </div>
                    )}
                    {selected.pageCount != null && (
                      <div>
                        <dt>Seiten</dt>
                        <dd>{num(selected.pageCount)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Dateityp</dt>
                      <dd>{selected.mimeType || '–'}</dd>
                    </div>
                  </dl>
                  {selected.tags && selected.tags.length > 0 && (
                    <div className="tag-row">
                      {selected.tags.map((tag) => (
                        <Badge key={tag} tone="neutral">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                {selected.aiNote && (
                  <div className="detail-block">
                    <span className="detail-label">KI-Hinweis</span>
                    <p className="detail-text">{selected.aiNote}</p>
                  </div>
                )}

                <div className="detail-block">
                  <span className="detail-label">Verknüpfte Buchungen</span>
                  {selected.linkedTxIds && selected.linkedTxIds.length > 0 ? (
                    <ul className="mini-list">
                      {selected.linkedTxIds.map((id) => {
                        const row = txById.get(id);
                        return (
                          <li key={id} className="mini-list-row">
                            <div className="mini-list-text">
                              <strong>{row ? row.counterparty : `Buchung ${id}`}</strong>
                              <span>
                                {row
                                  ? `${dateDE(row.bookingDate)} · ${row.purpose || row.category}`
                                  : 'Details in der Buchungsansicht'}
                              </span>
                            </div>
                            {row && <span className={row.amount >= 0 ? 'amt amt--in' : 'amt amt--out'}>{signedEur(row.amount)}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="detail-text muted">Dieser Beleg ist noch keiner Buchung zugeordnet.</p>
                  )}

                  {!linkOpen ? (
                    <Button variant="secondary" size="sm" icon="link" onClick={() => setLinkOpen(true)}>
                      {selected.linkedTxIds && selected.linkedTxIds.length > 0
                        ? 'Weitere Buchung verknüpfen'
                        : 'Mit Buchung verknüpfen'}
                    </Button>
                  ) : (
                    <div className="link-panel">
                      <div className="search-box">
                        <Icon name="search" size={17} />
                        <input
                          type="search"
                          className="input"
                          placeholder="Buchung nach Empfänger, Zweck oder Datum suchen"
                          aria-label="Buchungen für Verknüpfung durchsuchen"
                          value={linkSearch}
                          onChange={(e) => setLinkSearch(e.target.value)}
                        />
                      </div>
                      {tx.loading && !tx.data ? (
                        <Skeleton lines={3} />
                      ) : linkCandidates.length === 0 ? (
                        <p className="detail-text muted">Keine passende Buchung gefunden.</p>
                      ) : (
                        <ul className="link-options" role="listbox" aria-label="Buchung auswählen">
                          {linkCandidates.map((row: TxRow) => {
                            const active = linkTxId === row.id;
                            return (
                              <li key={row.id}>
                                <button
                                  type="button"
                                  role="option"
                                  aria-selected={active}
                                  className={`link-option${active ? ' is-active' : ''}`}
                                  onClick={() => setLinkTxId(row.id)}
                                >
                                  <span className="link-option-text">
                                    <strong>{row.counterparty}</strong>
                                    <span>
                                      {dateDE(row.bookingDate)} · {row.purpose || row.category}
                                    </span>
                                  </span>
                                  <span className={row.amount >= 0 ? 'amt amt--in' : 'amt amt--out'}>
                                    {signedEur(row.amount)}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {linkError && (
                        <p className="form-error" role="alert">
                          {linkError}
                        </p>
                      )}
                      <div className="link-actions">
                        <Button variant="primary" size="sm" loading={linking} disabled={!linkTxId} onClick={doLink}>
                          Verknüpfen
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setLinkOpen(false);
                            setLinkSearch('');
                            setLinkTxId(null);
                            setLinkError(null);
                          }}
                        >
                          Abbrechen
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {selected.ocrText && (
                  <details className="raw-details">
                    <summary>OCR-Text anzeigen</summary>
                    <pre>{selected.ocrText}</pre>
                  </details>
                )}
              </div>
            )}
          </Drawer>

          {/* Upload-Drawer */}
          <Drawer
            open={uploadOpen}
            onClose={() => {
              if (!uploading) setUploadOpen(false);
            }}
            title="Beleg hochladen"
            subtitle={`Wird dem Jahr ${year} und ${entity.name} zugeordnet`}
            footer={
              <>
                <Button variant="primary" icon="upload" loading={uploading} onClick={doUpload}>
                  Hochladen
                </Button>
                <Button
                  variant="secondary"
                  disabled={uploading}
                  onClick={() => {
                    setUploadOpen(false);
                    setUploadFile(null);
                    setUploadError(null);
                  }}
                >
                  Abbrechen
                </Button>
              </>
            }
          >
            <div className="upload-stack">
              <label
                className={`dropzone${dragOver ? ' is-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,application/pdf,image/*,application/xml,text/xml"
                  onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
                />
                <span className="dropzone-icon" aria-hidden="true">
                  <Icon name="upload" size={24} />
                </span>
                <strong>{uploadFile ? uploadFile.name : 'Datei hierher ziehen oder auswählen'}</strong>
                <span>
                  {uploadFile
                    ? `${fileSize(uploadFile.size)}${uploadFile.type ? ` · ${uploadFile.type}` : ''}`
                    : 'PDF, PNG, JPG, WEBP oder XML · maximal 22 MB'}
                </span>
              </label>
              {uploadError && (
                <p className="form-error" role="alert">
                  {uploadError}
                </p>
              )}
              <p className="detail-note">
                Der Beleg wird im integrierten DMS gespeichert. Nach dem Hochladen kannst du ihn in der
                Beleg-Ansicht einer Buchung zuordnen.
              </p>
            </div>
          </Drawer>
        </div>
      )}
    </>
  );
}
