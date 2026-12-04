import { useEffect, type ReactNode } from "react";
import type { AssignmentChange } from "../api";
import { describeChange, initials } from "../format";
import { useApp } from "../hooks";

export function Badge({ tone = "gray", children, title }: { tone?: "gray" | "blue" | "green" | "amber" | "red" | "purple"; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: `hsl(${hue} 55% 92%)`, color: `hsl(${hue} 45% 32%)` }}>
      {initials(name)}
    </span>
  );
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="spinner-row">
      <span className="spinner" /> {label}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="alert alert-red">
      <strong>Something went wrong.</strong> {error.message}
      {onRetry && (
        <button className="btn btn-link" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function Card({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-head">
          <h3>{title}</h3>
          <div className="row gap-8">{actions}</div>
        </header>
      )}
      <div className={pad ? "card-body" : ""}>{children}</div>
    </section>
  );
}

export function Drawer({ title, subtitle, onClose, children, footer, wide }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);
  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className={`drawer ${wide ? "drawer-wide" : ""}`} role="dialog" aria-modal="true">
        <header className="drawer-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <div className="muted">{subtitle}</div>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        {footer && <footer className="drawer-foot">{footer}</footer>}
      </aside>
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (t: T) => void; tabs: { id: T; label: string; count?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={`tab ${value === t.id ? "tab-active" : ""}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** The result of a preview or save: who is affected and how, in plain language. */
export function ImpactList({ affected, emptyText = "No assignment changes." }: { affected: { employeeId: string; changes: AssignmentChange[] }[]; emptyText?: string }) {
  const { meta, policyName } = useApp();
  const name = (id: string) => meta.employees.find((e) => e.id === id)?.name ?? id;
  if (affected.length === 0) return <div className="muted">{emptyText}</div>;
  return (
    <div className="impact">
      {affected.map((a) => (
        <div key={a.employeeId} className="impact-person">
          <div className="row gap-8">
            <Avatar name={name(a.employeeId)} size={24} />
            <a href={`#/employees/${a.employeeId}`}>{name(a.employeeId)}</a>
            <span className="muted">
              {a.changes.length} change{a.changes.length === 1 ? "" : "s"}
            </span>
          </div>
          <ul>
            {a.changes.map((c, i) => {
              const d = describeChange(c, policyName);
              return (
                <li key={i} className={`impact-${d.tone}`}>
                  <span className="impact-dot" />
                  {d.text}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function impactSummary(affected: { changes: AssignmentChange[] }[]): string {
  const n = affected.length;
  const changes = affected.reduce((s, a) => s + a.changes.length, 0);
  return n === 0 ? "No one is affected" : `${n} employee${n === 1 ? "" : "s"} affected · ${changes} assignment change${changes === 1 ? "" : "s"}`;
}

export function Toasts({ items }: { items: { id: number; message: string; tone: "success" | "error" }[] }) {
  return (
    <div className="toasts">
      {items.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`}>
          {t.tone === "success" ? "✓" : "!"} {t.message}
        </div>
      ))}
    </div>
  );
}

export function Icon({ name }: { name: "home" | "users" | "rules" | "policies" | "audit" | "calendar" }) {
  const paths: Record<string, string> = {
    home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
    users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm13 9v-1a4 4 0 0 0-3-3.87M16 4.13a3 3 0 0 1 0 5.75",
    rules: "M4 6h16M4 12h10M4 18h6M17 15l2 2 4-4",
    policies: "M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6z",
    audit: "M12 8v4l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z",
    calendar: "M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  };
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={paths[name]} />
    </svg>
  );
}
