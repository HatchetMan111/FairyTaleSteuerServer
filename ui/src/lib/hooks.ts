import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncState<T> {
  data: T | undefined;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Einfacher Daten-Hook: lädt neu, wenn sich `key` ändert (z. B. Entität/Jahr/Refresh-Zähler),
 * bricht veraltete Requests ab und behält bei manuellem Reload die bisherigen Daten.
 */
export function useAsync<T>(
  key: string | null,
  loader: ((signal: AbortSignal) => Promise<T>) | null,
): AsyncState<T> {
  const loaderRef = useRef<((signal: AbortSignal) => Promise<T>) | null>(loader);
  loaderRef.current = loader;
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ data: T | undefined; loading: boolean; error: string | null }>({
    data: undefined,
    loading: key !== null,
    error: null,
  });
  const keyRef = useRef(key);

  useEffect(() => {
    const keyChanged = keyRef.current !== key;
    keyRef.current = key;
    const load = loaderRef.current;
    if (key === null || !load) {
      setState({ data: undefined, loading: false, error: null });
      return;
    }
    const ctrl = new AbortController();
    setState((prev) => ({
      data: keyChanged ? undefined : prev.data,
      loading: true,
      error: null,
    }));
    load(ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setState({ data, loading: false, error: null });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const message = err instanceof Error ? err.message : String(err);
        setState((prev) => ({ data: keyChanged ? undefined : prev.data, loading: false, error: message }));
      });
    return () => ctrl.abort();
  }, [key, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}

/** Online-Status für einen dezenten Offline-Hinweis (die App-Hülle kann aus dem Cache kommen). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} – Steuererklärung` : 'Steuererklärung';
  }, [title]);
}

/** Mediquery-Hook (nur wo Layout-Logik in JS nötig ist, z. B. Schließen von Drawern). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const handler = () => setMatches(mq.matches);
    handler();
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [query]);
  return matches;
}
