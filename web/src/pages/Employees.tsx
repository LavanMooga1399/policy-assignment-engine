import { useEffect, useMemo, useState } from "react";
import { api, ApiError, type CommandResult, type EmployeeAttributes, type EmployeeSummary, type Page } from "../api";
import { AttributeFields } from "../components/EmployeeForm";
import { Avatar, Badge, Card, Drawer, Empty, ErrorBox, Field, ImpactList, Spinner } from "../components/ui";
import { EMPLOYMENT_LABEL, fmtDate, location, slug, tenure } from "../format";
import { navigate, useApp, useDebounced, useQuery } from "../hooks";

export function EmployeesPage() {
  const { asOf, meta } = useApp();
  const [q, setQ] = useState("");
  const [department, setDepartment] = useState("");
  const [limit, setLimit] = useState(25);
  const [hiring, setHiring] = useState(false);
  const dq = useDebounced(q, 250);
  const params = new URLSearchParams({ asOf, limit: String(limit), ...(dq && { q: dq }), ...(department && { department }) });
  const { data, error, loading, reload } = useQuery<Page<EmployeeSummary>>(`/employees?${params}`);

  return (
    <div className="stack-16">
      <div className="toolbar">
        <input className="search" placeholder="Search name, title, department, location…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="">All departments</option>
          {meta.departments.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <div className="spacer" />
        <button className="btn btn-primary" onClick={() => setHiring(true)}>
          + New hire
        </button>
      </div>
      <Card pad={false}>
        {error ? (
          <ErrorBox error={error} onRetry={reload} />
        ) : !data ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <Empty title="No employees match">Try a different search or department.</Empty>
        ) : (
          <>
            <table className={`table table-click ${loading ? "is-loading" : ""}`}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Department</th>
                  <th>Location</th>
                  <th>Type</th>
                  <th>Manager</th>
                  <th>Start date</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((e) => (
                  <tr key={e.id} onClick={() => navigate(`/employees/${e.id}`)}>
                    <td>
                      <div className="row gap-10">
                        <Avatar name={e.name} />
                        <div>
                          <div className="strong">{e.name}</div>
                          <div className="muted small">{e.attributes.title}</div>
                        </div>
                      </div>
                    </td>
                    <td>{e.attributes.department}</td>
                    <td>{location(e.attributes)}</td>
                    <td>{EMPLOYMENT_LABEL[e.attributes.employmentType]}</td>
                    <td>{e.managerName ?? <span className="muted">—</span>}</td>
                    <td className="nowrap">
                      {fmtDate(e.startDate)}
                      {e.status === "employed" && <div className="muted small">{tenure(e.tenureYears)}</div>}
                    </td>
                    <td>
                      <StatusBadge status={e.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="table-foot">
              <span className="muted small">
                Showing {data.items.length} of {data.total}
              </span>
              {data.nextCursor && (
                <button className="btn" onClick={() => setLimit((l) => l + 25)}>
                  Load more
                </button>
              )}
            </div>
          </>
        )}
      </Card>
      {hiring && <NewHireDrawer onClose={() => setHiring(false)} />}
    </div>
  );
}

export function StatusBadge({ status }: { status: EmployeeSummary["status"] }) {
  if (status === "not_started") return <Badge tone="blue">Not started</Badge>;
  if (status === "terminated") return <Badge>Left</Badge>;
  return <Badge tone="green">Active</Badge>;
}

function NewHireDrawer({ onClose }: { onClose: () => void }) {
  const { meta, toast, refresh, policyName } = useApp();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(() => meta.today);
  const [attrs, setAttrs] = useState<EmployeeAttributes>({ department: "", title: "", employmentType: "full_time", payType: "salaried", country: "US", state: "CA", managerId: null });
  const [preview, setPreview] = useState<CommandResult>();
  const [previewError, setPreviewError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const id = useMemo(() => {
    const base = `e_${slug(name.split(" ")[0] || "new")}`;
    let candidate = base;
    for (let i = 2; meta.employees.some((e) => e.id === candidate); i++) candidate = `${base}${i}`;
    return candidate;
  }, [name, meta.employees]);

  const complete = name.trim() && attrs.title.trim() && attrs.department.trim();
  const body = { id, name: name.trim(), startDate, attributes: { ...attrs, department: attrs.department.trim(), title: attrs.title.trim() } };
  const debounced = useDebounced(complete ? body : null, 400);

  useEffect(() => {
    if (!debounced) return setPreview(undefined);
    api<CommandResult>("/employees/preview", { method: "POST", body: debounced })
      .then((r) => {
        setPreview(r);
        setPreviewError(undefined);
      })
      .catch((e) => setPreviewError(e.message));
  }, [JSON.stringify(debounced)]); // eslint-disable-line react-hooks/exhaustive-deps

  const own = preview?.affected.find((a) => a.employeeId === id)?.changes ?? [];
  const dayOne = own.filter((c) => c.change === "added" && c.segment.from === startDate);
  const later = own.filter((c) => c.change === "added" && c.segment.from !== startDate);
  const others = preview?.affected.filter((a) => a.employeeId !== id) ?? [];

  async function save() {
    setSaving(true);
    try {
      await api("/employees", { method: "POST", body, idempotencyKey: crypto.randomUUID() });
      toast(`${body.name} added · ${dayOne.length} policies assigned`);
      refresh();
      navigate(`/employees/${id}`);
    } catch (e) {
      setPreviewError((e as ApiError).message);
      setSaving(false);
    }
  }

  return (
    <Drawer
      title="New hire"
      subtitle="Policies are assigned automatically from your rules. Review them before you add the employee."
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!complete || saving || !!previewError} onClick={save}>
            {saving ? "Adding…" : "Add employee"}
          </button>
        </>
      }
    >
      <div className="split">
        <div className="stack-16">
          <div className="form-grid">
            <Field label="Full name">
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kim Adeyemi" />
            </Field>
            <Field label="Start date">
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </Field>
          </div>
          <AttributeFields value={attrs} onChange={setAttrs} />
          <div className="muted small">Employee id: {id}</div>
        </div>
        <div className="preview-panel">
          <h4>Policies they'll get</h4>
          {previewError ? (
            <div className="alert alert-red">{previewError}</div>
          ) : !complete ? (
            <div className="muted">Fill in name, title and department to see their policies.</div>
          ) : !preview ? (
            <Spinner label="Working out policies…" />
          ) : (
            <>
              <div className="muted small">On day one ({fmtDate(startDate)})</div>
              <ul className="policy-list">
                {dayOne.map((c, i) => c.change === "added" && (
                  <li key={i}>
                    <span className="muted small">{meta.policyTypes.find((t) => t.key === c.segment.typeKey)?.name}</span>
                    <span>{policyName(c.segment.policyId)}</span>
                  </li>
                ))}
              </ul>
              {later.length > 0 && (
                <>
                  <div className="muted small mt-12">Later, automatically</div>
                  <ul className="policy-list">
                    {later.map((c, i) => c.change === "added" && (
                      <li key={i}>
                        <span className="muted small">{fmtDate(c.segment.from)}</span>
                        <span>{policyName(c.segment.policyId)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {others.length > 0 && (
                <>
                  <div className="muted small mt-12">Also affects</div>
                  <ImpactList affected={others} />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </Drawer>
  );
}
