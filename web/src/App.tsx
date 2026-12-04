import { useCallback, useEffect, useMemo, useState } from "react";
import { ACTOR, api, type Meta } from "./api";
import { ErrorBox, Icon, Spinner, Toasts } from "./components/ui";
import { fmtDate } from "./format";
import { AppContext, useRoute, type AppState } from "./hooks";
import { AuditPage } from "./pages/Audit";
import { EmployeeDetailPage } from "./pages/EmployeeDetail";
import { EmployeesPage } from "./pages/Employees";
import { GroupsPage } from "./pages/Groups";
import { OverviewPage } from "./pages/Overview";
import { PoliciesPage } from "./pages/Policies";
import { RulesPage } from "./pages/Rules";

const NAV = [
  { href: "#/", id: "", label: "Overview", icon: "home" },
  { href: "#/employees", id: "employees", label: "Employees", icon: "users" },
  { href: "#/rules", id: "rules", label: "Assignment rules", icon: "rules" },
  { href: "#/policies", id: "policies", label: "Policies", icon: "policies" },
  { href: "#/groups", id: "groups", label: "Groups", icon: "users" },
  { href: "#/audit", id: "audit", label: "Audit log", icon: "audit" },
] as const;

export function App() {
  const route = useRoute();
  const [meta, setMeta] = useState<Meta>();
  const [metaError, setMetaError] = useState<Error>();
  const [asOf, setAsOf] = useState<string>("");
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; message: string; tone: "success" | "error" }[]>([]);

  const loadMeta = useCallback(() => {
    api<Meta>("/meta")
      .then((m) => {
        setMeta(m);
        setAsOf((d) => d || m.today);
      })
      .catch(setMetaError);
  }, []);
  useEffect(loadMeta, [loadMeta, version]);

  const toast = useCallback((message: string, tone: "success" | "error" = "success") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const state: AppState | null = useMemo(
    () =>
      meta && asOf
        ? {
            meta,
            asOf,
            setAsOf,
            version,
            refresh: () => setVersion((v) => v + 1),
            toast,
            policyName: (id: string) => meta.policies.find((p) => p.id === id)?.name ?? id,
          }
        : null,
    [meta, asOf, version, toast],
  );

  if (metaError) return <div className="boot"><ErrorBox error={metaError} onRetry={loadMeta} /></div>;
  if (!state) return <div className="boot"><Spinner /></div>;

  const section = route.path[0] ?? "";
  let page;
  if (section === "employees" && route.path[1]) page = <EmployeeDetailPage id={route.path[1]} tab={route.query.get("tab") ?? "policies"} />;
  else if (section === "employees") page = <EmployeesPage />;
  else if (section === "rules") page = <RulesPage openRule={route.query.get("rule")} />;
  else if (section === "policies") page = <PoliciesPage />;
  else if (section === "groups") page = <GroupsPage />;
  else if (section === "audit") page = <AuditPage />;
  else page = <OverviewPage />;

  const timeTravel = asOf !== meta!.today;

  return (
    <AppContext.Provider value={state}>
      <div className="layout">
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-mark">A</span>
            <div>
              <div className="brand-name">Acme Inc.</div>
              <div className="brand-sub">People policies</div>
            </div>
          </div>
          <nav>
            {NAV.map((n) => (
              <a key={n.id} href={n.href} className={`nav-item ${section === n.id ? "nav-active" : ""}`}>
                <Icon name={n.icon} />
                {n.label}
              </a>
            ))}
          </nav>
          <div className="sidebar-foot">
            <div className="muted small">Signed in as</div>
            <div className="small strong">{ACTOR}</div>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="topbar-title">{NAV.find((n) => n.id === section)?.label ?? "Overview"}</div>
            <div className="row gap-8">
              {timeTravel && (
                <span className="time-travel" title="Everything on screen is shown as of this date">
                  Viewing {fmtDate(asOf)}
                  <button className="btn btn-link" onClick={() => setAsOf(meta!.today)}>
                    Back to today
                  </button>
                </span>
              )}
              <label className="date-control">
                <Icon name="calendar" />
                <span className="muted small">As of</span>
                <input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
              </label>
            </div>
          </header>
          <main className="content">{page}</main>
        </div>
      </div>
      <Toasts items={toasts} />
    </AppContext.Provider>
  );
}
