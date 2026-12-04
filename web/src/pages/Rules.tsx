import { useEffect, useMemo, useState } from "react";
import { api, ApiError, type CommandResult, type Condition, type RuleRow, type RuleVersion } from "../api";
import { Badge, Card, Drawer, Empty, ErrorBox, Field, ImpactList, impactSummary, Spinner } from "../components/ui";
import { COUNTRY_LABEL, EMPLOYMENT_LABEL, fmtDate, fmtDateTime, PAY_LABEL, slug } from "../format";
import { navigate, useApp, useDebounced, useQuery } from "../hooks";

export function RulesPage({ openRule }: { openRule: string | null }) {
  const { asOf, meta } = useApp();
  const { data, error, reload } = useQuery<RuleRow[]>(`/rules?asOf=${asOf}`);
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [creating, setCreating] = useState(false);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const editing = openRule ? data.find((r) => r.ruleId === openRule) : undefined;
  const ql = q.toLowerCase();
  const rows = data.filter((r) => (!typeFilter || r.typeKey === typeFilter) && (!ql || `${r.name} ${r.conditionText} ${r.policyName}`.toLowerCase().includes(ql)));

  return (
    <div className="stack-16">
      <div className="page-intro">
        <p className="muted">
          Rules decide who gets which policy. When several rules apply, <strong>manual overrides</strong> win, then the <strong>higher priority</strong>, then the more specific rule.
        </p>
      </div>
      <div className="toolbar">
        <input className="search" placeholder="Search rules…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">All policy types</option>
          {meta.policyTypes.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          + New rule
        </button>
      </div>
      {rows.length === 0 && <Card><Empty title="No rules match" /></Card>}
      {meta.policyTypes
        .filter((t) => rows.some((r) => r.typeKey === t.key))
        .map((t) => (
          <Card
            key={t.key}
            title={
              <span className="row gap-8">
                {t.name}
                <Badge>{t.cardinality === "one" ? "One per employee" : "Any number"}</Badge>
              </span>
            }
            actions={t.defaultPolicyId && <span className="muted small">Default: {meta.policies.find((p) => p.id === t.defaultPolicyId)?.name}</span>}
            pad={false}
          >
            <table className="table table-click">
              <thead>
                <tr>
                  <th style={{ width: "28%" }}>Rule</th>
                  <th>Applies to</th>
                  <th>Outcome</th>
                  <th className="num">Priority</th>
                  <th className="num">Matches</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter((r) => r.typeKey === t.key)
                  .map((r) => (
                    <tr key={r.ruleId} onClick={() => navigate(`/rules?rule=${r.ruleId}`)}>
                      <td>
                        <div className="strong">{r.name}</div>
                        <div className="muted small">
                          v{r.version} · since {fmtDate(r.validFrom)}
                        </div>
                      </td>
                      <td>{r.conditionText}</td>
                      <td>
                        {r.effect === "exclude" ? <Badge tone="amber">Withholds</Badge> : <Badge tone="green">Gives</Badge>} {r.policyName}
                      </td>
                      <td className="num">{r.kind === "manual" ? <Badge tone="purple">Override</Badge> : r.priority}</td>
                      <td className="num">{r.matchCount}</td>
                      <td>
                        <RuleState r={r} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Card>
        ))}
      {(creating || editing) && (
        <RuleEditor
          rule={editing}
          existingIds={data.map((r) => r.ruleId)}
          onClose={() => {
            setCreating(false);
            if (openRule) navigate("/rules");
          }}
        />
      )}
    </div>
  );
}

function RuleState({ r }: { r: RuleRow }) {
  if (r.state === "scheduled") return <Badge tone="blue">Starts {fmtDate(r.validFrom)}</Badge>;
  if (r.state === "retired") return <Badge>Retired</Badge>;
  if (r.state === "retiring") return <Badge tone="amber">Ends {fmtDate(r.pendingChange?.validFrom)}</Badge>;
  return (
    <span className="row gap-6">
      <Badge tone="green">Active</Badge>
      {r.pendingChange && <Badge tone="blue">v{r.pendingChange.version} from {fmtDate(r.pendingChange.validFrom)}</Badge>}
    </span>
  );
}

// ---------------- Condition builder ----------------

type AttrKind = "text" | "number" | "boolean";
const ATTRS: { id: string; label: string; kind: AttrKind }[] = [
  { id: "department", label: "Department", kind: "text" },
  { id: "title", label: "Job title", kind: "text" },
  { id: "country", label: "Country", kind: "text" },
  { id: "state", label: "State / region", kind: "text" },
  { id: "employmentType", label: "Employment type", kind: "text" },
  { id: "payType", label: "Pay type", kind: "text" },
  { id: "managerId", label: "Manager", kind: "text" },
  { id: "tenureYears", label: "Tenure (years)", kind: "number" },
  { id: "tenureMonths", label: "Tenure (months)", kind: "number" },
  { id: "directReports", label: "Direct reports", kind: "number" },
  { id: "isManager", label: "Is a manager", kind: "boolean" },
];
const OPS: Record<AttrKind, { id: string; label: string }[]> = {
  text: [
    { id: "eq", label: "is" },
    { id: "neq", label: "is not" },
    { id: "in", label: "is one of" },
    { id: "notIn", label: "is not one of" },
  ],
  number: [
    { id: "gte", label: "is at least" },
    { id: "gt", label: "is more than" },
    { id: "lte", label: "is at most" },
    { id: "lt", label: "is less than" },
    { id: "eq", label: "is exactly" },
  ],
  boolean: [{ id: "eq", label: "is" }],
};

type Row = { kind: "attr"; attr: string; op: string; value: string } | { kind: "group"; groupId: string };
interface Builder {
  mode: "all" | "any";
  rows: Row[];
}

const kindOf = (attr: string) => ATTRS.find((a) => a.id === attr)?.kind ?? "text";

function leafToRow(c: Condition): Row | null {
  if ("inGroup" in c) return { kind: "group", groupId: c.inGroup };
  if ("attr" in c) return { kind: "attr", attr: c.attr, op: c.op, value: Array.isArray(c.value) ? c.value.join(", ") : String(c.value) };
  return null;
}

/** Rule conditions the builder can show; anything deeper opens the JSON editor instead of losing clauses. */
function toBuilder(c: Condition): Builder | null {
  if ("always" in c) return { mode: "all", rows: [] };
  const list = "all" in c ? c.all : "any" in c ? c.any : null;
  const rows = (list ?? [c]).map(leafToRow);
  if (rows.some((r) => r === null)) return null;
  return { mode: "any" in c ? "any" : "all", rows: rows as Row[] };
}

function rowToCondition(r: Row): Condition {
  if (r.kind === "group") return { inGroup: r.groupId };
  const kind = kindOf(r.attr);
  const parse = (s: string) => (kind === "number" ? Number(s) : kind === "boolean" ? s === "true" : s.trim());
  const value = r.op === "in" || r.op === "notIn" ? r.value.split(",").map((s) => s.trim()).filter(Boolean) : parse(r.value);
  return { attr: r.attr, op: r.op, value } as Condition;
}

function fromBuilder(b: Builder): Condition {
  if (b.rows.length === 0) return { always: true };
  if (b.rows.length === 1) return rowToCondition(b.rows[0]);
  return b.mode === "all" ? { all: b.rows.map(rowToCondition) } : { any: b.rows.map(rowToCondition) };
}

function ValueInput({ row, onChange }: { row: Extract<Row, { kind: "attr" }>; onChange: (v: string) => void }) {
  const { meta } = useApp();
  const multi = row.op === "in" || row.op === "notIn";
  const kind = kindOf(row.attr);
  if (kind === "boolean")
    return (
      <select value={row.value} onChange={(e) => onChange(e.target.value)}>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  if (kind === "number") return <input type="number" min={0} value={row.value} onChange={(e) => onChange(e.target.value)} />;
  if (multi) return <input value={row.value} placeholder="Comma-separated, e.g. CA, NY" onChange={(e) => onChange(e.target.value)} />;
  const options: Record<string, [string, string][]> = {
    employmentType: meta.employmentTypes.map((t) => [t, EMPLOYMENT_LABEL[t] ?? t]),
    payType: meta.payTypes.map((t) => [t, PAY_LABEL[t] ?? t]),
    country: Object.entries(COUNTRY_LABEL),
    managerId: meta.employees.map((e) => [e.id, e.name]),
    department: meta.departments.map((d) => [d, d]),
  };
  if (options[row.attr])
    return (
      <select value={row.value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {options[row.attr].map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    );
  return <input value={row.value} onChange={(e) => onChange(e.target.value)} />;
}

function ConditionBuilder({ value, onChange }: { value: Builder; onChange: (b: Builder) => void }) {
  const { meta } = useApp();
  const setRow = (i: number, r: Row) => onChange({ ...value, rows: value.rows.map((x, j) => (j === i ? r : x)) });
  return (
    <div className="builder">
      {value.rows.length === 0 ? (
        <div className="muted">Applies to everyone. Add a condition to narrow it down.</div>
      ) : (
        value.rows.length > 1 && (
          <div className="row gap-8 small">
            Employees who match
            <select value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as Builder["mode"] })}>
              <option value="all">all</option>
              <option value="any">any</option>
            </select>
            of these conditions
          </div>
        )
      )}
      {value.rows.map((r, i) => (
        <div key={i} className="builder-row">
          <span className="builder-join">{i === 0 ? "Where" : value.mode === "all" ? "and" : "or"}</span>
          <select
            value={r.kind === "group" ? "__group" : r.attr}
            onChange={(e) =>
              setRow(i, e.target.value === "__group" ? { kind: "group", groupId: meta.groups[0]?.id ?? "" } : { kind: "attr", attr: e.target.value, op: OPS[kindOf(e.target.value)][0].id, value: kindOf(e.target.value) === "boolean" ? "true" : "" })
            }
          >
            {ATTRS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
            <option value="__group">Group membership</option>
          </select>
          {r.kind === "group" ? (
            <>
              <span className="builder-op">is a member of</span>
              <select value={r.groupId} onChange={(e) => setRow(i, { ...r, groupId: e.target.value })}>
                {meta.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <select value={r.op} onChange={(e) => setRow(i, { ...r, op: e.target.value })}>
                {OPS[kindOf(r.attr)].map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
              <ValueInput row={r} onChange={(v) => setRow(i, { ...r, value: v })} />
            </>
          )}
          <button className="icon-btn" aria-label="Remove condition" onClick={() => onChange({ ...value, rows: value.rows.filter((_, j) => j !== i) })}>
            ×
          </button>
        </div>
      ))}
      <button className="btn btn-sm" onClick={() => onChange({ ...value, rows: [...value.rows, { kind: "attr", attr: "department", op: "eq", value: "" }] })}>
        + Add condition
      </button>
    </div>
  );
}

// ---------------- Editor ----------------

function RuleEditor({ rule, existingIds, onClose }: { rule?: RuleRow; existingIds: string[]; onClose: () => void }) {
  const { meta, toast, refresh, asOf } = useApp();
  const isNew = !rule;
  const [name, setName] = useState(rule?.name ?? "");
  const [description, setDescription] = useState(rule?.description ?? "");
  const [kind, setKind] = useState<"rule" | "manual">(rule?.kind ?? "rule");
  const [typeKey, setTypeKey] = useState(rule?.typeKey ?? meta.policyTypes[0].key);
  const [policyId, setPolicyId] = useState(rule?.policyId ?? "");
  const [effect, setEffect] = useState<"include" | "exclude">(rule?.effect ?? "include");
  const [priority, setPriority] = useState(rule?.priority ?? 10);
  const [effectiveFrom, setEffectiveFrom] = useState(asOf > meta.today ? asOf : meta.today);
  const initialBuilder = rule && rule.kind === "rule" ? toBuilder(rule.condition) : { mode: "all" as const, rows: [] };
  const [builder, setBuilder] = useState<Builder | null>(initialBuilder);
  const [json, setJson] = useState(rule ? JSON.stringify(rule.condition, null, 2) : "");
  const [manualIds, setManualIds] = useState<string[]>(rule && "employeeIds" in rule.condition ? rule.condition.employeeIds : []);
  const [preview, setPreview] = useState<CommandResult>();
  const [err, setErr] = useState<ApiError | Error>();
  const [saving, setSaving] = useState(false);
  const [retiring, setRetiring] = useState(false);

  const policies = meta.policies.filter((p) => p.typeKey === typeKey);
  useEffect(() => {
    if (!policies.some((p) => p.id === policyId)) setPolicyId(policies[0]?.id ?? "");
  }, [typeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const id = useMemo(() => {
    if (rule) return rule.ruleId;
    let base = `r_${slug(name) || "rule"}`;
    for (let i = 2; existingIds.includes(base); i++) base = `r_${slug(name)}_${i}`;
    return base;
  }, [name, rule, existingIds]);

  let condition: Condition | null = null;
  let conditionError: string | undefined;
  if (kind === "manual") condition = manualIds.length ? { employeeIds: manualIds } : null;
  else if (builder) condition = fromBuilder(builder);
  else {
    try {
      condition = JSON.parse(json);
    } catch {
      conditionError = "Not valid JSON";
    }
  }
  const incompleteRow = kind === "rule" && builder?.rows.some((r) => r.kind === "attr" && r.value.trim() === "");

  const input = { name: name.trim(), description, policyId, kind, effect, priority, condition };
  const body = isNew ? { id, ...input, effectiveFrom } : { ...input, effectiveFrom, expectedVersion: rule!.latestVersion };
  const ready = !!name.trim() && !!policyId && !!condition && !incompleteRow;
  const debounced = useDebounced(ready && !retiring ? body : null, 450);

  useEffect(() => {
    setErr(undefined);
    if (!debounced) return setPreview(undefined);
    api<CommandResult>(isNew ? "/rules/preview" : `/rules/${id}/preview`, { method: "POST", body: debounced }).then(setPreview).catch(setErr);
  }, [JSON.stringify(debounced)]); // eslint-disable-line react-hooks/exhaustive-deps

  const history = useQuery<{ versions: RuleVersion[] }>(rule ? `/rules/${rule.ruleId}` : null);

  async function save() {
    setSaving(true);
    try {
      const r = await api<CommandResult>(isNew ? "/rules" : `/rules/${id}`, { method: isNew ? "POST" : "PUT", body, idempotencyKey: crypto.randomUUID() });
      toast(`Rule ${isNew ? "created" : "saved"} · ${impactSummary(r.affected)}`);
      refresh();
      onClose();
    } catch (e) {
      setErr(e as ApiError);
      setSaving(false);
    }
  }

  const stale = err instanceof ApiError && err.code === "stale_version";
  return (
    <Drawer
      title={isNew ? "New rule" : rule!.name}
      subtitle={isNew ? "Describe who should get a policy. You'll see exactly who is affected before saving." : `v${rule!.latestVersion} · ${rule!.conditionText}`}
      onClose={onClose}
      wide
      footer={
        retiring ? null : (
          <>
            {!isNew && rule!.state !== "retired" && (
              <button className="btn btn-danger-ghost" onClick={() => setRetiring(true)}>
                Retire rule…
              </button>
            )}
            <div className="spacer" />
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!ready || saving || !preview || !!err} onClick={save}>
              {saving ? "Saving…" : isNew ? "Create rule" : "Save new version"}
            </button>
          </>
        )
      }
    >
      {retiring ? (
        <RetirePanel rule={rule!} onCancel={() => setRetiring(false)} onDone={onClose} />
      ) : (
        <div className="split">
          <div className="stack-16">
            <div className="form-grid">
              <Field label="Rule name">
                <input autoFocus={isNew} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. California employees get CA sick leave" />
              </Field>
              <Field label="Takes effect" hint={isNew ? undefined : "Earlier dates keep the previous version"}>
                <input type="date" value={effectiveFrom} onChange={(e) => e.target.value && setEffectiveFrom(e.target.value)} />
              </Field>
            </div>
            <Field label="Description (optional)">
              <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Why this rule exists, e.g. policy doc link" />
            </Field>

            <div className="section-label">Who it applies to</div>
            <div className="segmented">
              <button className={kind === "rule" ? "on" : ""} onClick={() => setKind("rule")}>
                Employees matching conditions
              </button>
              <button className={kind === "manual" ? "on" : ""} onClick={() => setKind("manual")}>
                Specific people (override)
              </button>
            </div>
            {kind === "manual" ? (
              <div className="checklist">
                {meta.employees.map((e) => (
                  <label key={e.id} className="check">
                    <input type="checkbox" checked={manualIds.includes(e.id)} onChange={(ev) => setManualIds((ids) => (ev.target.checked ? [...ids, e.id] : ids.filter((x) => x !== e.id)))} />
                    {e.name}
                  </label>
                ))}
              </div>
            ) : builder ? (
              <>
                <ConditionBuilder value={builder} onChange={setBuilder} />
                <button className="btn btn-link small" onClick={() => { setJson(JSON.stringify(fromBuilder(builder), null, 2)); setBuilder(null); }}>
                  Edit as JSON (advanced)
                </button>
              </>
            ) : (
              <Field label="Condition (JSON)" error={conditionError} hint="This condition uses nesting the visual builder can't show, so it's edited as JSON.">
                <textarea className="code" rows={8} value={json} onChange={(e) => setJson(e.target.value)} />
              </Field>
            )}

            <div className="section-label">What they get</div>
            <div className="form-grid">
              <Field label="Policy type">
                <select value={typeKey} onChange={(e) => setTypeKey(e.target.value)}>
                  {meta.policyTypes.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name} ({t.cardinality === "one" ? "one per employee" : "any number"})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Policy">
                <select value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
                  {policies.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Outcome">
                <select value={effect} onChange={(e) => setEffect(e.target.value as "include" | "exclude")}>
                  <option value="include">Give this policy</option>
                  <option value="exclude">Withhold this policy</option>
                </select>
              </Field>
              <Field label="Priority" hint={kind === "manual" ? "Overrides always beat rules" : "Higher wins when rules conflict"}>
                <input type="number" value={priority} onChange={(e) => setPriority(Number(e.target.value))} />
              </Field>
            </div>

            {!isNew && history.data && (
              <details className="history">
                <summary>Version history ({history.data.versions.length})</summary>
                <ul>
                  {[...history.data.versions].reverse().map((v) => (
                    <li key={v.version}>
                      <strong>v{v.version}</strong> {v.status === "retired" ? "retired" : v.name} · effective {fmtDate(v.validFrom)}
                      <div className="muted small">
                        {v.recordedBy} · {fmtDateTime(v.recordedAt)}
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="preview-panel">
            <h4>Impact</h4>
            {stale ? (
              <div className="alert alert-amber">
                {err!.message}
                <button className="btn btn-link" onClick={() => { refresh(); onClose(); }}>
                  Reload
                </button>
              </div>
            ) : err ? (
              <div className="alert alert-red">{err.message}</div>
            ) : !ready ? (
              <div className="muted">{incompleteRow ? "Finish each condition to see who it affects." : "Name the rule and choose who it applies to."}</div>
            ) : !preview ? (
              <Spinner label="Calculating impact…" />
            ) : (
              <>
                {preview.warnings.map((w, i) => (
                  <div key={i} className="alert alert-amber">
                    {w}
                  </div>
                ))}
                <div className="impact-headline">{impactSummary(preview.affected)}</div>
                <ImpactList affected={preview.affected} emptyText="Saving this won't change anyone's policies." />
              </>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

function RetirePanel({ rule, onCancel, onDone }: { rule: RuleRow; onCancel: () => void; onDone: () => void }) {
  const { meta, toast, refresh } = useApp();
  const [date, setDate] = useState(meta.today);
  const [preview, setPreview] = useState<CommandResult>();
  const [err, setErr] = useState<Error>();
  const body = { effectiveFrom: date, expectedVersion: rule.latestVersion };
  useEffect(() => {
    setErr(undefined);
    setPreview(undefined);
    api<CommandResult>(`/rules/${rule.ruleId}/retire/preview`, { method: "POST", body }).then(setPreview).catch(setErr);
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  async function confirm() {
    try {
      const r = await api<CommandResult>(`/rules/${rule.ruleId}/retire`, { method: "POST", body, idempotencyKey: crypto.randomUUID() });
      toast(`Rule retired · ${impactSummary(r.affected)}`);
      refresh();
      onDone();
    } catch (e) {
      setErr(e as Error);
    }
  }

  return (
    <div className="stack-16">
      <div className="alert alert-amber">
        Retiring stops <strong>{rule.name}</strong> from assigning <strong>{rule.policyName}</strong> from the date below. History before that date is kept.
      </div>
      <Field label="Stop applying from">
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </Field>
      {err ? (
        <div className="alert alert-red">{err.message}</div>
      ) : !preview ? (
        <Spinner label="Calculating impact…" />
      ) : (
        <>
          <div className="impact-headline">{impactSummary(preview.affected)}</div>
          <ImpactList affected={preview.affected} />
        </>
      )}
      <div className="row gap-8">
        <button className="btn" onClick={onCancel}>
          Back
        </button>
        <button className="btn btn-danger" disabled={!preview} onClick={confirm}>
          Retire rule
        </button>
      </div>
    </div>
  );
}
