import { useState } from "react";
import type { AuditEvent, Page } from "../api";
import { Card, ErrorBox, Spinner } from "../components/ui";
import { useApp, useQuery } from "../hooks";
import { AuditTable } from "./EmployeeDetail";

const TYPES = [
  { id: "", label: "All events" },
  { id: "rule.", label: "Rule changes" },
  { id: "employee.", label: "Employee changes" },
  { id: "group.", label: "Group changes" },
  { id: "assignment.", label: "Assignment changes" },
];

export function AuditPage() {
  const { meta } = useApp();
  const [type, setType] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [limit, setLimit] = useState(50);
  const params = new URLSearchParams({ limit: String(limit), ...(type && { type }), ...(employeeId && { employeeId }) });
  const { data, error, reload } = useQuery<Page<AuditEvent>>(`/audit?${params}`);
  return (
    <div className="stack-16">
      <p className="muted">Every change to rules, employees and groups, and every assignment change it caused. Entries are permanent.</p>
      <div className="toolbar">
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">All employees</option>
          {meta.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </div>
      <Card pad={false}>
        {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner /> : <AuditTable events={data.items} showEmployee />}
        {data?.nextCursor && (
          <div className="table-foot">
            <span />
            <button className="btn" onClick={() => setLimit((l) => l + 50)}>
              Load more
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
