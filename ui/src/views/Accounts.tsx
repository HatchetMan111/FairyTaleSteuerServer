import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { api, fileToBase64, waitForRebuild } from '../lib/api';
import { accountSourceLabel, dateDE, eur, fileSize, num } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import type { AccountConnection, EntityMeta, ImportResult, NotifyFn, SyncStatus } from '../lib/types';
import { Drawer } from '../components/Drawer';
import { Icon } from '../components/Icon';
import {
  Badge,
  Button,
  EmptyState,
  ErrorPanel,
  Field,
  PageHeader,
  Panel,
  Skeleton,
} from '../components/ui';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

function accountTitle(acc: AccountConnection): string {
  const ref = acc.ref || acc.accountKey;
  const readable = acc.source === 'camt' && ref.length > 12 ? ref.replace(/(.{4})/g, '$1 ').trim() : ref;
  return `${accountSourceLabel(acc.source)} · ${readable}`;
}

function detectFormat(filename: string, explicit: string): string | null {
  if (explicit !== 'auto') return explicit;
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xml')) return 'camt';
  if (lower.endsWith('.xls') || lower.endsWith('.xlsx')) return 'qonto-xls';
  if (lower.endsWith('.csv')) {
    if (lower.includes('paypal')) return 'paypal';
    if (lower.includes('amazon')) return 'amazon';
    return null;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function ImportSummary({ result }: { result: ImportResult }) {
  return (
    <div className="import-result">
      <div className="import-result-head">
        <span className="import-ok-icon" aria-hidden="true">
          <Icon name="check" size={20} />
        </span>
        <div>
          <h3>Import abgeschlossen</h3>
          <p>Die Daten wurden gespeichert und die Auswertungen werden aktualisiert.</p>
        </div>
      </div>
      {result.reports && result.reports.length > 0 && (
        <ul className="import-report-list">
          {result.reports.map((rep) => (
            <li key={rep.accountKey}>
              <strong>{rep.accountKey}</strong>
              <span>
                {num(rep.added ?? 0)} neue Buchungen
                {rep.updated != null ? ` · ${num(rep.updated)} aktualisiert` : ''}
                {rep.skippedInWindow ? ` · ${num(rep.skippedInWindow)} übersprungen` : ''}
                {rep.total != null ? ` · ${num(rep.total)} gesamt` : ''}
              </span>
              {rep.note && <span className="import-note">{rep.note}</span>}
            </li>
          ))}
        </ul>
      )}
      {result.enrich && (
        <dl className="kv-grid">
          <div>
            <dt>Zugeordnet</dt>
            <dd>{num(result.enrich.matched)}</dd>
          </div>
          <div>
            <dt>Aktualisiert</dt>
            <dd>{num(result.enrich.updated)}</dd>
          </div>
          <div>
            <dt>Konten</dt>
            <dd>{num(result.enrich.accounts)}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}

export function Accounts({
  entity,
  refreshTick,
  onRefresh,
  onMetaChanged,
  notify,
}: {
  entity: EntityMeta;
  refreshTick: number;
  onRefresh: () => void;
  onMetaChanged: () => void;
  notify: NotifyFn;
}) {
  useDocumentTitle('Konten');
  const accounts = useAsync(`accounts:${refreshTick}`, (s) => api.accounts(s));

  // Import
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importFormat, setImportFormat] = useState('auto');
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync
  const [syncTarget, setSyncTarget] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Connectoren
  const [qontoLogin, setQontoLogin] = useState('');
  const [qontoSecret, setQontoSecret] = useState('');
  const [qontoEnv, setQontoEnv] = useState('production');
  const [qontoBusy, setQontoBusy] = useState(false);
  const [qontoMsg, setQontoMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const [fintsName, setFintsName] = useState('');
  const [fintsUrl, setFintsUrl] = useState('');
  const [fintsBlz, setFintsBlz] = useState('');
  const [fintsUser, setFintsUser] = useState('');
  const [fintsProduct, setFintsProduct] = useState('');
  const [fintsProductVersion, setFintsProductVersion] = useState('');
  const [fintsPin, setFintsPin] = useState('');
  const [fintsBusy, setFintsBusy] = useState(false);
  const [fintsMsg, setFintsMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setSyncError(null);
    setSyncStatus(null);
  }, [entity.id]);

  const list = accounts.data?.accounts ?? [];
  const liveAccounts = list.filter((a) => a.live);
  const totalCount = list.reduce((sum, a) => sum + a.count, 0);
  const totalNet = list.reduce((sum, a) => sum + a.net, 0);

  /* ── Import ─────────────────────────────────────────────────────────────── */

  const openImport = () => {
    setImportFile(null);
    setImportFormat('auto');
    setImportError(null);
    setImportResult(null);
    setImportOpen(true);
  };

  const chooseFile = (file: File | null) => {
    setImportFile(file);
    setImportResult(null);
    if (!file) {
      setImportError(null);
      return;
    }
    if (file.size === 0) setImportError('Die Datei ist leer.');
    else if (file.size > MAX_IMPORT_BYTES) setImportError('Die Datei ist größer als 20 MB.');
    else setImportError(null);
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    if (file) chooseFile(file);
  };

  const doImport = async () => {
    if (!importFile) {
      setImportError('Bitte zuerst eine Datei auswählen.');
      return;
    }
    if (importFile.size === 0) {
      setImportError('Die Datei ist leer.');
      return;
    }
    if (importFile.size > MAX_IMPORT_BYTES) {
      setImportError('Die Datei ist größer als 20 MB.');
      return;
    }
    const format = detectFormat(importFile.name, importFormat);
    if (!format) {
      setImportError(
        'Das Format konnte nicht automatisch erkannt werden. Bitte wähle das passende Format aus (bei CSV: PayPal oder Amazon).',
      );
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const contentBase64 = await fileToBase64(importFile);
      const result = await api.importAccount({ format, filename: importFile.name, contentBase64 });
      if (result.rebuilding !== false) {
        await waitForRebuild().catch(() => undefined);
      }
      setImportResult(result);
      notify(`Import von „${importFile.name}“ abgeschlossen.`, 'success');
      accounts.reload();
      onMetaChanged();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  /* ── Sync ───────────────────────────────────────────────────────────────── */

  const startSync = async (account?: string) => {
    const target = account ?? 'all';
    setSyncTarget(target);
    setSyncError(null);
    setSyncStatus(null);
    try {
      await api.syncStart(account);
      await sleep(1200);
      const started = Date.now();
      let st = await api.syncStatus();
      while (st.status === 'running' && Date.now() - started < 90000) {
        await sleep(1500);
        st = await api.syncStatus();
      }
      if (st.status === 'running') {
        throw new Error('Die Synchronisierung läuft noch. Bitte später erneut prüfen.');
      }
      if (st.status === 'error') {
        throw new Error(st.error || 'Synchronisierung fehlgeschlagen.');
      }
      if (st.status === 'done') {
        setSyncStatus(st);
        notify('Konten wurden synchronisiert.', 'success');
        accounts.reload();
        onMetaChanged();
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncTarget(null);
    }
  };

  /* ── Connectoren ────────────────────────────────────────────────────────── */

  const submitQonto = async (event: FormEvent) => {
    event.preventDefault();
    setQontoMsg(null);
    if (!qontoLogin.trim() || !qontoSecret.trim()) {
      setQontoMsg({ tone: 'error', text: 'Login und Secret Key sind erforderlich.' });
      return;
    }
    setQontoBusy(true);
    try {
      await api.connectQonto({ login: qontoLogin.trim(), secretKey: qontoSecret.trim(), env: qontoEnv });
      setQontoSecret('');
      setQontoMsg({
        tone: 'ok',
        text: 'Qonto-Zugang gespeichert. Mit „Synchronisieren“ können die Buchungen geladen werden.',
      });
      accounts.reload();
    } catch (err) {
      setQontoMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setQontoBusy(false);
    }
  };

  const submitFints = async (event: FormEvent) => {
    event.preventDefault();
    setFintsMsg(null);
    if (
      !fintsName.trim() ||
      !fintsUrl.trim() ||
      !fintsBlz.trim() ||
      !fintsUser.trim() ||
      !fintsProduct.trim() ||
      !fintsPin
    ) {
      setFintsMsg({
        tone: 'error',
        text: 'Name, URL, BLZ, Benutzer, Produkt-ID und PIN sind erforderlich.',
      });
      return;
    }
    setFintsBusy(true);
    try {
      await api.connectFints({
        name: fintsName.trim(),
        url: fintsUrl.trim(),
        blz: fintsBlz.trim(),
        user_id: fintsUser.trim(),
        product_id: fintsProduct.trim(),
        product_version: fintsProductVersion.trim() || undefined,
        pin: fintsPin,
      });
      setFintsPin('');
      setFintsMsg({ tone: 'ok', text: 'FinTS-Zugang gespeichert. Die Synchronisierung startet nach dem Abruf.' });
      accounts.reload();
    } catch (err) {
      setFintsMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setFintsBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Konten"
        subtitle={
          accounts.data
            ? `${num(list.length)} ${list.length === 1 ? 'Konto' : 'Konten'} · ${num(totalCount)} Buchungen`
            : undefined
        }
        onRefresh={onRefresh}
        refreshing={accounts.loading}
        actions={
          <>
            {liveAccounts.length > 0 && (
              <Button
                variant="secondary"
                icon="refresh"
                loading={syncTarget === 'all'}
                disabled={syncTarget !== null}
                onClick={() => startSync()}
              >
                Alle synchronisieren
              </Button>
            )}
            <Button variant="primary" icon="upload" onClick={openImport}>
              Datei importieren
            </Button>
          </>
        }
      />

      {accounts.error && !accounts.data ? (
        <ErrorPanel message={accounts.error} onRetry={accounts.reload} />
      ) : !accounts.data ? (
        <Panel>
          <Skeleton lines={5} />
        </Panel>
      ) : (
        <div className="view-stack">
          {(syncError || syncStatus) && (
            <div className={`callout ${syncError ? 'callout--warn' : 'callout--info'}`} role="status">
              <Icon name={syncError ? 'alertTriangle' : 'info'} size={18} />
              <p>
                {syncError ? (
                  syncError
                ) : (
                  <>
                    Synchronisierung abgeschlossen
                    {syncStatus?.reports && syncStatus.reports.length > 0
                      ? `: ${syncStatus.reports
                          .map((r) => `${r.accountKey} (${num(r.added)} neu${r.error ? `, Fehler: ${r.error}` : ''})`)
                          .join(' · ')}`
                      : '.'}
                  </>
                )}
              </p>
              <Button variant="ghost" size="sm" onClick={() => { setSyncError(null); setSyncStatus(null); }}>
                Ausblenden
              </Button>
            </div>
          )}

          <div className="stat-strip">
            <div className="stat-card">
              <span className="stat-label">Konten</span>
              <strong className="stat-value">{num(list.length)}</strong>
              <span className="stat-sub">{num(liveAccounts.length)} live synchronisierbar</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Buchungen gesamt</span>
              <strong className="stat-value">{num(totalCount)}</strong>
              <span className="stat-sub">über alle Konten</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Saldo gesamt</span>
              <strong className="stat-value">{eur(totalNet)}</strong>
              <span className="stat-sub">Eingänge minus Ausgänge</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Aktive Entität</span>
              <strong className="stat-value stat-value--sm">{entity.name}</strong>
              <span className="stat-sub">{entity.years.length > 0 ? `Jahre: ${entity.years.join(', ')}` : 'Noch keine Jahre geladen'}</span>
            </div>
          </div>

          {list.length === 0 ? (
            <EmptyState
              icon="wallet"
              title="Noch keine Konten oder Buchungen"
              text={
                <>
                  Importiere einen Kontoauszug als CAMT-XML, PayPal-CSV, Qonto-XLSX oder Amazon-CSV. Die Buchungen
                  werden lokal gespeichert und dem passenden Jahr zugeordnet.
                </>
              }
              action={
                <Button variant="primary" icon="upload" onClick={openImport}>
                  Datei importieren
                </Button>
              }
            />
          ) : (
            <ul className="account-grid">
              {list.map((acc) => (
                <li key={acc.accountKey} className="account-card">
                  <header className="account-card-head">
                    <span className="account-source-icon" aria-hidden="true">
                      <Icon name="wallet" size={19} />
                    </span>
                    <div className="account-card-title">
                      <h3>{accountTitle(acc)}</h3>
                      <span>{acc.entityName || acc.entityId || 'Nicht zugeordnet'}</span>
                    </div>
                    {acc.live && <Badge tone="ok">Live</Badge>}
                  </header>
                  <dl className="account-metrics">
                    <div>
                      <dt>Buchungen</dt>
                      <dd>{num(acc.count)}</dd>
                    </div>
                    <div>
                      <dt>Zeitraum</dt>
                      <dd>
                        {dateDE(acc.firstDate)} – {dateDE(acc.lastDate)}
                      </dd>
                    </div>
                  </dl>
                  <div className="account-totals">
                    <div>
                      <span>Eingang</span>
                      <strong className="amt--in">{eur(acc.totalIn)}</strong>
                    </div>
                    <div>
                      <span>Ausgang</span>
                      <strong className="amt--out">{eur(acc.totalOut)}</strong>
                    </div>
                    <div>
                      <span>Saldo</span>
                      <strong>{eur(acc.net)}</strong>
                    </div>
                  </div>
                  {acc.lastSyncedAt && (
                    <p className="account-synced">Zuletzt synchronisiert: {dateDE(acc.lastSyncedAt)}</p>
                  )}
                  <footer className="account-card-foot">
                    <span className="account-key mono">{acc.accountKey}</span>
                    {acc.live && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="refresh"
                        loading={syncTarget === acc.accountKey}
                        disabled={syncTarget !== null}
                        onClick={() => startSync(acc.accountKey)}
                      >
                        Synchronisieren
                      </Button>
                    )}
                  </footer>
                </li>
              ))}
            </ul>
          )}

          <Panel title="Kontoauszüge importieren" subtitle="Datei-basierter Import ohne Live-Verbindung">
            <div className="import-help">
              <div className="import-help-text">
                <p>
                  <strong>CAMT XML</strong> (Bankkontoauszug), <strong>PayPal CSV</strong>,{' '}
                  <strong>Qonto XLSX</strong> und <strong>Amazon CSV</strong> werden direkt unterstützt. Das Format
                  wird anhand der Dateiendung erkannt; bei CSV-Dateien wählst du PayPal oder Amazon aus.
                </p>
                <div className="code-line">
                  <code>steuer transactions import &lt;kontoauszug.xml&gt;</code>
                </div>
                <p className="muted">
                  Alternativ per Kommandozeile im Container. Nach dem Import erscheint das Jahr automatisch in der
                  Jahresauswahl.
                </p>
              </div>
              <div className="import-help-actions">
                <Button variant="secondary" icon="upload" onClick={openImport}>
                  Datei auswählen
                </Button>
              </div>
            </div>
          </Panel>

          {accounts.data.connectors && (
            <Panel title="Live-Verbindungen" subtitle="Optional: Qonto oder FinTS für automatische Abrufe">
              <div className="connector-grid">
                <details className="connector-card">
                  <summary className="connector-summary">
                    <span className="connector-icon" aria-hidden="true">
                      <Icon name="wallet" size={18} />
                    </span>
                    <span className="connector-text">
                      <strong>Qonto verbinden</strong>
                      <span>
                        {accounts.data.connectors.qonto.configured
                          ? `Konfiguriert (${accounts.data.connectors.qonto.env})`
                          : 'Buchungen per Qonto-API abrufen'}
                      </span>
                    </span>
                    <Icon name="chevronDown" size={17} className="connector-chevron" />
                  </summary>
                  <form className="connector-form" onSubmit={submitQonto}>
                    <Field label="Login (Organisations-Slug)" htmlFor="qonto-login">
                      <input
                        id="qonto-login"
                        className="input"
                        value={qontoLogin}
                        onChange={(e) => setQontoLogin(e.target.value)}
                        autoComplete="off"
                        placeholder="z. B. meine-firma-1234"
                      />
                    </Field>
                    <Field label="Secret Key" htmlFor="qonto-secret">
                      <input
                        id="qonto-secret"
                        className="input"
                        type="password"
                        value={qontoSecret}
                        onChange={(e) => setQontoSecret(e.target.value)}
                        autoComplete="new-password"
                        placeholder="Qonto Secret Key"
                      />
                    </Field>
                    <Field label="Umgebung" htmlFor="qonto-env">
                      <div className="select-wrap">
                        <select
                          id="qonto-env"
                          className="input select"
                          value={qontoEnv}
                          onChange={(e) => setQontoEnv(e.target.value)}
                        >
                          <option value="production">Production</option>
                          <option value="sandbox">Sandbox</option>
                        </select>
                        <Icon name="chevronDown" size={16} />
                      </div>
                    </Field>
                    {qontoMsg && (
                      <p className={qontoMsg.tone === 'ok' ? 'form-success' : 'form-error'} role="status">
                        {qontoMsg.text}
                      </p>
                    )}
                    <Button type="submit" variant="secondary" loading={qontoBusy}>
                      Zugang speichern
                    </Button>
                    <p className="field-hint">
                      Die Zugangsdaten werden ausschließlich auf dem Server gespeichert und für den Abruf genutzt.
                    </p>
                  </form>
                </details>

                <details className="connector-card">
                  <summary className="connector-summary">
                    <span className="connector-icon" aria-hidden="true">
                      <Icon name="accounts" size={18} />
                    </span>
                    <span className="connector-text">
                      <strong>FinTS verbinden</strong>
                      <span>
                        {accounts.data.connectors.fints.accounts.length > 0
                          ? `${num(accounts.data.connectors.fints.accounts.length)} FinTS-Konto${
                              accounts.data.connectors.fints.accounts.length === 1 ? '' : 'en'
                            } hinterlegt`
                          : 'Bankzugang per FinTS abrufen'}
                      </span>
                    </span>
                    <Icon name="chevronDown" size={17} className="connector-chevron" />
                  </summary>
                  <form className="connector-form" onSubmit={submitFints}>
                    <div className="form-grid">
                      <Field label="Name des Kontos" htmlFor="fints-name">
                        <input
                          id="fints-name"
                          className="input"
                          value={fintsName}
                          onChange={(e) => setFintsName(e.target.value)}
                          autoComplete="off"
                          placeholder="z. B. Girokonto"
                        />
                      </Field>
                      <Field label="BLZ" htmlFor="fints-blz">
                        <input
                          id="fints-blz"
                          className="input"
                          value={fintsBlz}
                          onChange={(e) => setFintsBlz(e.target.value)}
                          autoComplete="off"
                          inputMode="numeric"
                          placeholder="Bankleitzahl"
                        />
                      </Field>
                      <Field label="FinTS-URL" htmlFor="fints-url" className="field--full">
                        <input
                          id="fints-url"
                          className="input"
                          value={fintsUrl}
                          onChange={(e) => setFintsUrl(e.target.value)}
                          autoComplete="off"
                          placeholder="https://banking.example.de/fints"
                        />
                      </Field>
                      <Field label="Benutzer-ID" htmlFor="fints-user">
                        <input
                          id="fints-user"
                          className="input"
                          value={fintsUser}
                          onChange={(e) => setFintsUser(e.target.value)}
                          autoComplete="off"
                          placeholder="Anmeldename"
                        />
                      </Field>
                      <Field label="Produkt-ID" htmlFor="fints-product">
                        <input
                          id="fints-product"
                          className="input"
                          value={fintsProduct}
                          onChange={(e) => setFintsProduct(e.target.value)}
                          autoComplete="off"
                          placeholder="FinTS-Produktkennung"
                        />
                      </Field>
                      <Field label="Produktversion (optional)" htmlFor="fints-version">
                        <input
                          id="fints-version"
                          className="input"
                          value={fintsProductVersion}
                          onChange={(e) => setFintsProductVersion(e.target.value)}
                          autoComplete="off"
                          placeholder="z. B. 1.0"
                        />
                      </Field>
                      <Field label="PIN" htmlFor="fints-pin">
                        <input
                          id="fints-pin"
                          className="input"
                          type="password"
                          value={fintsPin}
                          onChange={(e) => setFintsPin(e.target.value)}
                          autoComplete="new-password"
                          placeholder="Online-Banking-PIN"
                        />
                      </Field>
                    </div>
                    {fintsMsg && (
                      <p className={fintsMsg.tone === 'ok' ? 'form-success' : 'form-error'} role="status">
                        {fintsMsg.text}
                      </p>
                    )}
                    <Button type="submit" variant="secondary" loading={fintsBusy}>
                      Zugang speichern
                    </Button>
                    <p className="field-hint">
                      Die Zugangsdaten werden ausschließlich auf dem Server gespeichert und für den Abruf genutzt.
                    </p>
                  </form>
                </details>
              </div>
            </Panel>
          )}
        </div>
      )}

      {/* Import-Drawer */}
      <Drawer
        open={importOpen}
        onClose={() => {
          if (!importing) setImportOpen(false);
        }}
        title="Kontoauszug importieren"
        subtitle="CAMT XML, PayPal CSV, Qonto XLSX oder Amazon CSV"
        footer={
          importResult ? (
            <Button
              variant="primary"
              onClick={() => {
                setImportOpen(false);
                setImportResult(null);
              }}
            >
              Fertig
            </Button>
          ) : (
            <>
              <Button variant="primary" icon="upload" loading={importing} onClick={doImport}>
                Import starten
              </Button>
              <Button
                variant="secondary"
                disabled={importing}
                onClick={() => {
                  setImportOpen(false);
                  setImportFile(null);
                  setImportError(null);
                }}
              >
                Abbrechen
              </Button>
            </>
          )
        }
      >
        {importResult ? (
          <ImportSummary result={importResult} />
        ) : (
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
                accept=".xml,.csv,.xls,.xlsx,application/xml,text/xml,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
              />
              <span className="dropzone-icon" aria-hidden="true">
                <Icon name="upload" size={24} />
              </span>
              <strong>{importFile ? importFile.name : 'Datei hierher ziehen oder auswählen'}</strong>
              <span>
                {importFile
                  ? `${fileSize(importFile.size)}${importFile.type ? ` · ${importFile.type}` : ''}`
                  : 'XML, CSV, XLS oder XLSX · maximal 20 MB'}
              </span>
            </label>

            <Field
              label="Dateiformat"
              htmlFor="import-format"
              hint="Automatisch erkennt XML als CAMT und XLS/XLSX als Qonto-Export. Bei CSV bitte PayPal oder Amazon wählen."
            >
              <div className="select-wrap">
                <select
                  id="import-format"
                  className="input select"
                  value={importFormat}
                  onChange={(e) => setImportFormat(e.target.value)}
                >
                  <option value="auto">Automatisch erkennen</option>
                  <option value="camt">CAMT XML (Bank)</option>
                  <option value="paypal">PayPal CSV</option>
                  <option value="qonto-xls">Qonto XLSX</option>
                  <option value="amazon">Amazon CSV</option>
                </select>
                <Icon name="chevronDown" size={16} />
              </div>
            </Field>

            {importError && (
              <p className="form-error" role="alert">
                {importError}
              </p>
            )}

            <div className="note-box note-box--tight">
              <Icon name="info" size={17} />
              <p>
                Der Import ist lokal und idempotent: Bereits vorhandene Buchungen werden nicht doppelt angelegt.
                Größere Dateien können einige Sekunden brauchen.
              </p>
            </div>
          </div>
        )}
      </Drawer>
    </>
  );
}
