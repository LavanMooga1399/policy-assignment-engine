import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, type Meta } from "./api";

export interface AppState {
  meta: Meta;
  asOf: string;
  setAsOf: (d: string) => void;
  /** Bumped after any write so every screen refetches. */
  version: number;
  refresh: () => void;
  toast: (message: string, tone?: "success" | "error") => void;
  policyName: (id: string) => string;
}

export const AppContext = createContext<AppState | null>(null);
export const useApp = () => useContext(AppContext)!;

/** Fetches `path` (null = skip) and refetches when it or the app's data version changes. */
export function useQuery<T>(path: string | null) {
  const { version } = useContext(AppContext) ?? { version: 0 };
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: !!path });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    api<T>(path)
      .then((data) => !cancelled && setState({ data, loading: false }))
      .catch((error) => !cancelled && setState({ error, loading: false }));
    return () => {
      cancelled = true;
    };
  }, [path, version, nonce]);
  return { ...state, reload: useCallback(() => setNonce((n) => n + 1), []) };
}

/** Runs `fn` after `value` stops changing for `ms`; used for live previews. */
export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [JSON.stringify(value), ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return v;
}

// ---------- Hash router: #/employees/e_bob?tab=timeline ----------

export interface Route {
  path: string[];
  query: URLSearchParams;
}

function parse(): Route {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  const [p, q = ""] = raw.split("?");
  return { path: p.split("/").filter(Boolean), query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function navigate(to: string) {
  window.location.hash = to;
}
