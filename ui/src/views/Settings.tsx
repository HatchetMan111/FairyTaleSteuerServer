import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { entityKindLabel, legacyUiUrl, num } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import type { AppSettings, Meta, NotifyFn } from '../lib/types';
import { Icon } from '../components/Icon';
import {
  Badge,
  Button,
  CodeLine,
  ErrorPanel,
  PageHeader,
  Panel,
  Skeleton,
  Toggle,
} from '../components/ui';

const MCP_GROUPS: Array<[string, string]> = [
  ['dms', 'DMS / Belege'],
  ['paperless', 'Paperless'],
  ['qonto', 'Qonto'],
  ['transactions', 'Buchungen'],
  ['reconcile', 'Belegabgleich'],
  ['documentWorkflow', 'Beleg-Workflow'],
  ['crossSystem', 'Systemübergreifend'],
  ['elster', 'ELSTER'],
  ['invoices', 'Rechnungen'],
  ['contacts', 'Kontakte'],
  ['contracts', 'Verträge'],
];

export function Settings({
  meta,
  refreshTick,
  onRefresh,
  notify,
  theme,
  onSetTheme,
}: {
  meta: Meta;
  refreshTick: number;
  onRefresh: () => void;
  notify: NotifyFn;
  theme: 'light' | 'dark';
  onSetTheme: (theme: 'light' | 'dark') => void;
}) {
  useDocumentTitle('Einstellungen');
  const settings = useAsync(`settings:${refreshTick}`, (s) => api.settings(s));

  const [assistant, setAssistant] = useState(false);
  const [mcpEnabled, setMcpEnabled] = useState(true);
  const [allowWrite, setAllowWrite] = useState(false);
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const [lernmodus, setLernmodus] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [invoicesMinutes, setInvoicesMinutes] = useState(15);
  const [transactionsMinutes, setTransactionsMinutes] = useState(60);
  const [paperlessMinutes, setPaperlessMinutes] = useState(30);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const d = settings.data;
    if (!d) return;
    setAssistant(!!d.assistant?.enabled);
    setMcpEnabled(d.mcp?.enabled !== false);
    setAllowWrite(!!d.mcp?.allowWrite);
    const nextGroups: Record<string, boolean> = {};
    for (const [key] of MCP_GROUPS) nextGroups[key] = d.mcp?.groups?.[key] !== false;
    setGroups(nextGroups);
    setLernmodus(!!d.lernmodus);
    setSyncEnabled(d.sync?.enabled !== false);
    setInvoicesMinutes(d.sync?.invoicesMinutes ?? 15);
    setTransactionsMinutes(d.sync?.transactionsMinutes ?? 60);
    setPaperlessMinutes(d.sync?.paperlessMinutes ?? 30);
    setSaveError(null);
  }, [settings.data]);

  const currentPayload = useMemo<AppSettings>(
    () => ({
      assistant: { enabled: assistant },
      mcp: {
        enabled: mcpEnabled,
        groups: Object.fromEntries(MCP_GROUPS.map(([key]) => [key, groups[key] !== false])),
        allowWrite,
      },
      lernmodus,
      sync: {
        enabled: syncEnabled,
        invoicesMinutes: Number(invoicesMinutes) || 0,
        transactionsMinutes: Number(transactionsMinutes) || 0,
        paperlessMinutes: Number(paperlessMinutes) || 0,
      },
    }),
    [
      assistant,
      mcpEnabled,
      groups,
      allowWrite,
      lernmodus,
      syncEnabled,
      invoicesMinutes,
      transactionsMinutes,
      paperlessMinutes,
    ],
  );

  const dirty = useMemo(() => {
    if (!settings.data) return false;
    const norm = (s: AppSettings) => ({
      assistant: { enabled: !!s.assistant?.enabled },
      mcp: {
        enabled: s.mcp?.enabled !== false,
        groups: Object.fromEntries(MCP_GROUPS.map(([key]) => [key, s.mcp?.groups?.[key] !== false])),
        allowWrite: !!s.mcp?.allowWrite,
      },
      lernmodus: !!s.lernmodus,
      sync: {
        enabled: s.sync?.enabled !== false,
        invoicesMinutes: s.sync?.invoicesMinutes ?? 0,
        transactionsMinutes: s.sync?.transactionsMinutes ?? 0,
        paperlessMinutes: s.sync?.paperlessMinutes ?? 0,
      },
    });
    return JSON.stringify(currentPayload) !== JSON.stringify(norm(settings.data));
  }, [currentPayload, settings.data]);

  const save = async () => {
    const intervals: Array<[string, number, number]> = [
      ['Rechnungen', invoicesMinutes, 1440],
      ['Buchungen', transactionsMinutes, 1440],
      ['Paperless', paperlessMinutes, 1440],
    ];
    if (intervals.some(([, value]) => !Number.isInteger(Number(value)) || Number(value) < 0)) {
      setSaveError('Die Sync-Intervalle müssen ganze Zahlen ab 0 sein (0 = Quelle deaktiviert).');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await api.saveSettings(currentPayload);
      notify('Einstellungen gespeichert.', 'success');
      settings.reload();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const legacy = legacyUiUrl();

  return (
    <>
      <PageHeader
        title="Einstellungen"
        subtitle="Assistent, MCP, Synchronisierung und Darstellung"
        onRefresh={onRefresh}
        refreshing={settings.loading}
        actions={
          <Button
            variant="primary"
            icon="check"
            loading={saving}
            disabled={!dirty || !settings.data}
            onClick={save}
          >
            Änderungen speichern
          </Button>
        }
      />

      {settings.error && !settings.data ? (
        <ErrorPanel message={settings.error} onRetry={settings.reload} />
      ) : !settings.data ? (
        <Panel>
          <Skeleton lines={6} />
        </Panel>
      ) : (
        <div className="view-stack">
          {saveError && (
            <div className="callout callout--warn" role="alert">
              <Icon name="alertTriangle" size={18} />
              <p>{saveError}</p>
            </div>
          )}

          <div className="settings-grid">
            <Panel title="Allgemein" subtitle="Assistent und Lernmodus">
              <div className="settings-list">
                <Toggle
                  label="KI-Assistent"
                  checked={assistant && meta.assistantOffered}
                  disabled={!meta.assistantOffered}
                  onChange={setAssistant}
                  description={
                    meta.assistantOffered
                      ? 'Fragen zu Buchungen, Belegen und Steuerfragen direkt in der klassischen Oberfläche stellen.'
                      : 'In diesem Build nicht verfügbar – es ist kein API-Schlüssel für den Assistenten konfiguriert.'
                  }
                />
                <Toggle
                  label="Lernmodus"
                  checked={lernmodus}
                  onChange={setLernmodus}
                  description="Erklärt Steuerbegriffe und Kennzahlen in einfacher Sprache (Hilfe-Schaltflächen)."
                />
              </div>
            </Panel>

            <Panel title="Darstellung" subtitle="Helligkeit der Oberfläche">
              <div className="theme-options" role="group" aria-label="Farbschema wählen">
                <button
                  type="button"
                  className={`theme-option${theme === 'light' ? ' is-active' : ''}`}
                  aria-pressed={theme === 'light'}
                  onClick={() => onSetTheme('light')}
                >
                  <span className="theme-preview theme-preview--light" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className="theme-option-text">
                    <strong>Hell</strong>
                    <span>Warmes Papier, dunkle Schrift</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={`theme-option${theme === 'dark' ? ' is-active' : ''}`}
                  aria-pressed={theme === 'dark'}
                  onClick={() => onSetTheme('dark')}
                >
                  <span className="theme-preview theme-preview--dark" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className="theme-option-text">
                    <strong>Dunkel</strong>
                    <span>Gedecktes Grün, helle Schrift</span>
                  </span>
                </button>
              </div>
              <p className="field-hint">Die Wahl wird im Browser gespeichert und gilt für dieses Gerät.</p>
            </Panel>
          </div>

          <Panel title="MCP-Server" subtitle="Externen Werkzeugen Zugriff auf Steuerdaten geben">
            <div className="settings-list">
              <Toggle
                label="MCP-Server aktiv"
                checked={mcpEnabled}
                onChange={setMcpEnabled}
                description="Stellt die ausgewählten Werkzeuggruppen über den MCP-Server bereit."
              />
              <Toggle
                label="Schreibzugriff erlauben"
                checked={allowWrite}
                disabled={!mcpEnabled}
                onChange={setAllowWrite}
                description="Erlaubt verändernde Werkzeuge (Verknüpfen, Synchronisieren, Hochladen). Nur aktivieren, wenn du den Zugriff wirklich brauchst."
              />
            </div>
            <div className="group-section">
              <span className="detail-label">Freigegebene Gruppen</span>
              <div className={`check-grid${mcpEnabled ? '' : ' is-disabled'}`}>
                {MCP_GROUPS.map(([key, label]) => (
                  <label key={key} className="check-item">
                    <input
                      type="checkbox"
                      checked={groups[key] !== false}
                      disabled={!mcpEnabled}
                      onChange={(e) => setGroups((prev) => ({ ...prev, [key]: e.target.checked }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              {!mcpEnabled && <p className="field-hint">Aktiviere den MCP-Server, um Gruppen auszuwählen.</p>}
              <p className="field-hint">Änderungen an den Gruppen greifen beim nächsten Start des MCP-Servers.</p>
            </div>
          </Panel>

          <Panel title="Automatischer Sync" subtitle="Hintergrundabgleich mit Qonto, FinTS und Paperless">
            <div className="settings-list">
              <Toggle
                label="Automatischen Sync aktivieren"
                checked={syncEnabled}
                onChange={setSyncEnabled}
                description="Lädt Kontobewegungen, Rechnungen und Belege regelmäßig im Hintergrund."
              />
            </div>
            <div className="interval-grid">
              <div className="field">
                <label className="field-label" htmlFor="sync-invoices">
                  Rechnungen (Minuten)
                </label>
                <input
                  id="sync-invoices"
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  className="input"
                  disabled={!syncEnabled}
                  value={invoicesMinutes}
                  onChange={(e) => setInvoicesMinutes(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sync-transactions">
                  Buchungen (Minuten)
                </label>
                <input
                  id="sync-transactions"
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  className="input"
                  disabled={!syncEnabled}
                  value={transactionsMinutes}
                  onChange={(e) => setTransactionsMinutes(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="sync-paperless">
                  Paperless (Minuten)
                </label>
                <input
                  id="sync-paperless"
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  className="input"
                  disabled={!syncEnabled}
                  value={paperlessMinutes}
                  onChange={(e) => setPaperlessMinutes(Number(e.target.value))}
                />
              </div>
            </div>
            <p className="field-hint">0 Minuten deaktiviert die jeweilige Quelle. Werte zwischen 0 und 1440.</p>
          </Panel>

          <div className="settings-grid">
            <Panel title="Entitäten" subtitle="Aktive Stammdaten im Workspace">
              <ul className="entity-list">
                {meta.entities.map((ent) => (
                  <li key={ent.id} className="entity-row">
                    <span className="entity-avatar" aria-hidden="true">
                      {ent.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="entity-text">
                      <strong>{ent.name}</strong>
                      <span>
                        {entityKindLabel(ent.kind)} · {ent.years.length > 0 ? `Jahre ${ent.years.join(', ')}` : 'keine Jahre geladen'}
                      </span>
                    </span>
                    <span className="entity-badges">
                      {ent.hasElster && <Badge tone="brand">ELSTER</Badge>}
                      {ent.hasEst && <Badge tone="brand">ESt</Badge>}
                      {ent.demo && <Badge tone="warn">Demodaten</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="field-hint">
                Entitäten und Konten werden in der Konfiguration des Backends verwaltet ({num(meta.entities.length)}{' '}
                {meta.entities.length === 1 ? 'Entität' : 'Entitäten'}).
              </p>
            </Panel>

            <Panel title="Über diese Oberfläche" subtitle="Zugänge, PWA und Kommandozeile">
              <dl className="kv-grid">
                <div>
                  <dt>Oberfläche</dt>
                  <dd>Moderne React-Oberfläche (MVP)</dd>
                </div>
                <div>
                  <dt>Backend</dt>
                  <dd>steuererklaerung {meta.paperlessUrl ? '· Paperless verbunden' : '· integriertes DMS'}</dd>
                </div>
                <div>
                  <dt>API</dt>
                  <dd className="mono">/api (gleiche Origin)</dd>
                </div>
                <div>
                  <dt>Klassische Oberfläche</dt>
                  <dd>
                    {legacy ? (
                      <a href={legacy} target="_blank" rel="noopener noreferrer">
                        {legacy.replace(/^https?:\/\//, '')}
                      </a>
                    ) : (
                      '–'
                    )}
                  </dd>
                </div>
              </dl>
              <div className="note-box note-box--tight">
                <Icon name="info" size={17} />
                <p>
                  <strong>PWA:</strong> Manifest und Service Worker sind enthalten. Browser aktivieren den
                  Service Worker nur in sicheren Kontexten (HTTPS oder localhost); über eine LAN-Adresse wie
                  http://…:8080 funktioniert die Oberfläche normal, der Offline-Cache aber erst hinter HTTPS. Der
                  Service Worker cacht ausschließlich die App-Hülle, niemals API-Daten.
                </p>
              </div>
              <div className="settings-cli">
                <span className="detail-label">Kommandozeile im Container</span>
                <CodeLine command="steuer --help" />
              </div>
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
