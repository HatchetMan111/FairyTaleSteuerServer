import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './lib/api';
import { entityKindLabel, legacyUiUrl } from './lib/format';
import { useAsync, useOnline } from './lib/hooks';
import type { NotifyFn } from './lib/types';
import { Brand, LogoMark } from './components/Logo';
import { Icon, type IconName } from './components/Icon';
import { Badge, Button, CodeLine, Spinner, buttonClass } from './components/ui';
import { Dashboard } from './views/Dashboard';
import { Transactions } from './views/Transactions';
import { Documents } from './views/Documents';
import { Taxes } from './views/Taxes';
import { Accounts } from './views/Accounts';
import { Settings } from './views/Settings';

type ViewId = 'dashboard' | 'bookings' | 'documents' | 'taxes' | 'accounts' | 'settings';

interface ViewDef {
  path: string;
  label: string;
  shortLabel: string;
  icon: IconName;
  mobile: boolean;
}

const VIEWS: Record<ViewId, ViewDef> = {
  dashboard: { path: '/', label: 'Übersicht', shortLabel: 'Übersicht', icon: 'overview', mobile: true },
  bookings: { path: '/buchungen', label: 'Buchungen', shortLabel: 'Buchungen', icon: 'bookings', mobile: true },
  documents: { path: '/belege', label: 'Belege', shortLabel: 'Belege', icon: 'documents', mobile: true },
  taxes: { path: '/steuer', label: 'Steuer', shortLabel: 'Steuer', icon: 'tax', mobile: true },
  accounts: { path: '/konten', label: 'Konten', shortLabel: 'Konten', icon: 'accounts', mobile: true },
  settings: { path: '/einstellungen', label: 'Einstellungen', shortLabel: 'Einstellungen', icon: 'settings', mobile: false },
};

const NAV_ORDER: ViewId[] = ['dashboard', 'bookings', 'documents', 'taxes', 'accounts'];
const MOBILE_NAV: ViewId[] = NAV_ORDER;

interface Route {
  view: ViewId;
  params: Record<string, string>;
}

function parseRoute(): Route {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const entry = (Object.entries(VIEWS) as Array<[ViewId, ViewDef]>).find(([, def]) => def.path === path);
  const state = (window.history.state ?? {}) as { params?: Record<string, string> };
  return {
    view: entry ? entry[0] : 'dashboard',
    params: state.params && typeof state.params === 'object' ? state.params : {},
  };
}

function getStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setStored(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* Speicher gesperrt – ignorieren */
  }
}

function initialTheme(): 'light' | 'dark' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export default function App() {
  const meta = useAsync('meta', (s) => api.meta(s));
  const [refreshTick, setRefreshTick] = useState(0);
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [entityId, setEntityId] = useState<string>(() => getStored('steuer.entity') ?? '');
  const [year, setYear] = useState<number | null>(() => {
    const raw = getStored('steuer.year');
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? parsed : null;
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => initialTheme());
  const [toast, setToast] = useState<{ id: number; message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const online = useOnline();

  const entities = meta.data?.entities ?? [];
  const activeEntity = entities.find((e) => e.id === entityId) ?? entities.find((e) => e.id === meta.data?.defaultEntity) ?? entities[0] ?? null;
  const activeEntityId = activeEntity?.id ?? '';
  const years = activeEntity ? activeEntity.years.slice().sort((a, b) => b - a) : [];
  const activeYear = year !== null && years.includes(year) ? year : null;

  /* Theme anwenden + Systemwechsel berücksichtigen, solange nichts gespeichert wurde. */
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      if (!getStored('steuer.theme')) setTheme(mq.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const applyTheme = useCallback((next: 'light' | 'dark') => {
    setTheme(next);
    setStored('steuer.theme', next);
  }, []);

  /* Entität initialisieren / validieren, sobald Meta geladen ist. */
  useEffect(() => {
    if (!meta.data) return;
    const list = meta.data.entities ?? [];
    if (list.length === 0) return;
    if (!entityId || !list.some((e) => e.id === entityId)) {
      const fallback = list.find((e) => e.id === meta.data?.defaultEntity) ?? list[0];
      setEntityId(fallback.id);
      setStored('steuer.entity', fallback.id);
    }
  }, [meta.data, entityId]);

  /* Jahr validieren / neu wählen, wenn sich die Jahre der Entität ändern (z. B. nach Import). */
  useEffect(() => {
    if (!activeEntity) return;
    const list = activeEntity.years ?? [];
    if (year !== null && list.includes(year)) return;
    const fallback = list.includes(activeEntity.defaultYear)
      ? activeEntity.defaultYear
      : list.length > 0
        ? list.slice().sort((a, b) => b - a)[0]
        : null;
    if (fallback !== year) {
      setYear(fallback);
      setStored('steuer.year', fallback === null ? null : String(fallback));
    }
  }, [activeEntity, year]);

  /* Navigation (History API) */
  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.view]);

  const navigate = useCallback(
    (view: string, params?: Record<string, string>) => {
      const target = (view in VIEWS ? view : 'dashboard') as ViewId;
      const nextParams = params ?? {};
      const def = VIEWS[target];
      const same = route.view === target && JSON.stringify(route.params) === JSON.stringify(nextParams);
      if (!same) {
        window.history.pushState({ view: target, params: nextParams }, '', def.path);
        setRoute({ view: target, params: nextParams });
      } else {
        window.scrollTo(0, 0);
      }
    },
    [route],
  );

  const onEntityChange = (nextId: string) => {
    setEntityId(nextId);
    setStored('steuer.entity', nextId);
    const nextEntity = entities.find((e) => e.id === nextId);
    if (nextEntity) {
      if (year === null || !nextEntity.years.includes(year)) {
        const list = nextEntity.years ?? [];
        const fallback = list.includes(nextEntity.defaultYear)
          ? nextEntity.defaultYear
          : list.length > 0
            ? list.slice().sort((a, b) => b - a)[0]
            : null;
        setYear(fallback);
        setStored('steuer.year', fallback === null ? null : String(fallback));
      }
    }
    // Filter-Parameter beim Entitätswechsel verwerfen
    window.history.replaceState({ view: route.view, params: {} }, '', VIEWS[route.view].path);
    setRoute({ view: route.view, params: {} });
  };

  const onYearChange = (next: number | null) => {
    setYear(next);
    setStored('steuer.year', next === null ? null : String(next));
    window.history.replaceState({ view: route.view, params: {} }, '', VIEWS[route.view].path);
    setRoute({ view: route.view, params: {} });
  };

  const refreshAll = useCallback(() => {
    meta.reload();
    setRefreshTick((t) => t + 1);
  }, [meta]);

  const reloadMeta = useCallback(() => {
    meta.reload();
  }, [meta]);

  const notify: NotifyFn = useCallback((message, tone = 'success') => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const legacy = legacyUiUrl();

  /* Service Worker nur in Produktion und sicheren Kontexten registrieren (HTTPS/localhost). */
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* Registrierung optional – Oberfläche funktioniert auch ohne */
    });
  }, []);

  if (meta.error && !meta.data) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <LogoMark size={52} />
          <h1>Steuererklärung</h1>
          <p role="alert">Die Oberfläche konnte nicht geladen werden: {meta.error}</p>
          <Button variant="primary" icon="refresh" onClick={meta.reload}>
            Erneut versuchen
          </Button>
        </div>
      </div>
    );
  }

  if (!meta.data) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <LogoMark size={52} />
          <h1>Steuererklärung</h1>
          <Spinner label="Oberfläche wird geladen" />
        </div>
      </div>
    );
  }

  if (!activeEntity) {
    return (
      <div className="boot-screen">
        <div className="boot-card boot-card--wide">
          <LogoMark size={52} />
          <h1>Noch keine Entität eingerichtet</h1>
          <p>
            Der Workspace enthält noch keine steuerliche Entität. Lege im Container eine Entität an und lade die
            Seite danach neu:
          </p>
          <CodeLine command='steuer config init --id meine-steuer --name "Meine Steuer" --kind privat' />
          <Button variant="primary" icon="refresh" onClick={meta.reload}>
            Neu laden
          </Button>
        </div>
      </div>
    );
  }

  const viewProps = {
    entity: activeEntity,
    year: activeYear,
    refreshTick,
    params: route.params,
    onNavigate: navigate,
    onRefresh: refreshAll,
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Zum Inhalt springen
      </a>

      {/* Desktop-Sidebar */}
      <aside className="sidebar" aria-label="Seitenleiste">
        <div className="sidebar-brand">
          <Brand />
        </div>

        <div className="workspace">
          <label className="side-label" htmlFor="entity-select">
            Entität
          </label>
          <div className="select-wrap select-wrap--side">
            <select
              id="entity-select"
              className="side-select"
              value={activeEntityId}
              onChange={(e) => onEntityChange(e.target.value)}
            >
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" size={15} />
          </div>
          <div className="workspace-meta">
            <span>{entityKindLabel(activeEntity.kind)}</span>
            {activeEntity.demo && <Badge tone="warn">Demodaten</Badge>}
          </div>

          <label className="side-label side-label--spaced" htmlFor="year-select">
            Jahr
          </label>
          <div className="select-wrap select-wrap--side">
            <select
              id="year-select"
              className="side-select"
              value={activeYear === null ? '' : String(activeYear)}
              disabled={years.length === 0}
              onChange={(e) => onYearChange(e.target.value ? Number(e.target.value) : null)}
            >
              {years.length === 0 ? (
                <option value="">Kein Jahr geladen</option>
              ) : (
                years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))
              )}
            </select>
            <Icon name="chevronDown" size={15} />
          </div>
        </div>

        <nav className="side-nav" aria-label="Hauptnavigation">
          {NAV_ORDER.map((id) => {
            const def = VIEWS[id];
            const active = route.view === id;
            return (
              <button
                key={id}
                type="button"
                className={`nav-item${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                data-nav={id}
                onClick={() => navigate(id)}
              >
                <Icon name={def.icon} size={19} />
                <span>{def.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <button
            type="button"
            className={`nav-item${route.view === 'settings' ? ' is-active' : ''}`}
            aria-current={route.view === 'settings' ? 'page' : undefined}
            data-nav="settings"
            onClick={() => navigate('settings')}
          >
            <Icon name="settings" size={19} />
            <span>Einstellungen</span>
          </button>
          {legacy && (
            <a className="nav-item nav-link" href={legacy} target="_blank" rel="noopener noreferrer">
              <Icon name="externalLink" size={18} />
              <span>Klassische Oberfläche</span>
            </a>
          )}
          <button
            type="button"
            className="theme-btn"
            onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? 'Helles Design aktivieren' : 'Dunkles Design aktivieren'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
            <span>{theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Kopfzeile */}
      <header className="mobile-header">
        <div className="mobile-header-top">
          <div className="mobile-brand">
            <LogoMark size={32} />
            <span>Steuererklärung</span>
          </div>
          <div className="mobile-header-actions">
            <button
              type="button"
              className="icon-btn icon-btn--header"
              onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? 'Helles Design aktivieren' : 'Dunkles Design aktivieren'}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={19} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--header"
              onClick={() => navigate('settings')}
              aria-label="Einstellungen"
              aria-current={route.view === 'settings' ? 'page' : undefined}
              data-nav="settings-mobile"
            >
              <Icon name="settings" size={19} />
            </button>
          </div>
        </div>
        <div className="mobile-selects">
          <div className="select-wrap select-wrap--mobile select-wrap--grow">
            <select
              className="mobile-select"
              aria-label="Entität auswählen"
              value={activeEntityId}
              onChange={(e) => onEntityChange(e.target.value)}
            >
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" size={15} />
          </div>
          <div className="select-wrap select-wrap--mobile">
            <select
              className="mobile-select"
              aria-label="Jahr auswählen"
              value={activeYear === null ? '' : String(activeYear)}
              disabled={years.length === 0}
              onChange={(e) => onYearChange(e.target.value ? Number(e.target.value) : null)}
            >
              {years.length === 0 ? (
                <option value="">Kein Jahr</option>
              ) : (
                years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))
              )}
            </select>
            <Icon name="chevronDown" size={15} />
          </div>
        </div>
      </header>

      {/* Hauptinhalt */}
      <main id="main" className="main" tabIndex={-1}>
        <div className="main-inner">
          {!online && (
            <div className="offline-bar" role="status">
              <Icon name="alertTriangle" size={16} />
              Offline – Änderungen sind nicht möglich. Die zuletzt geladene Oberfläche bleibt sichtbar.
            </div>
          )}
          {activeEntity.demo && (
            <div className="demo-bar" role="note">
              <Icon name="info" size={16} />
              <span>
                <strong>Demodaten</strong> – fiktive Beispieldaten für {activeEntity.name}.
              </span>
            </div>
          )}

          {route.view === 'dashboard' && <Dashboard {...viewProps} />}
          {route.view === 'bookings' && <Transactions {...viewProps} />}
          {route.view === 'documents' && <Documents {...viewProps} notify={notify} />}
          {route.view === 'taxes' && <Taxes {...viewProps} />}
          {route.view === 'accounts' && (
            <Accounts
              entity={activeEntity}
              refreshTick={refreshTick}
              onRefresh={refreshAll}
              onMetaChanged={reloadMeta}
              notify={notify}
            />
          )}
          {route.view === 'settings' && (
            <Settings
              meta={meta.data}
              refreshTick={refreshTick}
              onRefresh={refreshAll}
              notify={notify}
              theme={theme}
              onSetTheme={applyTheme}
            />
          )}
        </div>
      </main>

      {/* Mobile Bottom-Navigation */}
      <nav className="bottomnav" aria-label="Hauptnavigation mobil">
        {MOBILE_NAV.map((id) => {
          const def = VIEWS[id];
          const active = route.view === id;
          return (
            <button
              key={id}
              type="button"
              className={`bottomnav-item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              data-nav={`mobile-${id}`}
              onClick={() => navigate(id)}
            >
              <Icon name={def.icon} size={21} />
              <span>{def.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {toast && (
        <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite" key={toast.id}>
          <Icon name={toast.tone === 'error' ? 'alertTriangle' : toast.tone === 'info' ? 'info' : 'check'} size={18} />
          <span>{toast.message}</span>
          <button type="button" className="toast-close" onClick={() => setToast(null)} aria-label="Hinweis schließen">
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

export { buttonClass };
