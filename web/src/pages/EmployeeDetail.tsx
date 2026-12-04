import { useEffect, useMemo, useState } from "react";
import {
  api,
  ApiError,
  type AssignmentSegment,
  type AuditEvent,
  type CommandResult,
  type EmployeeAttributes,
  type EmployeeDetail,
  type EmployeeResolution,
  type Explanation,
  type Page,
} from "../api";
import { AttributeFields } from "../components/EmployeeForm";
import { Avatar, Badge, Card, Drawer, Empty, ErrorBox, Field, ImpactList, impactSummary, Spinner, Tabs } from "../components/ui";
import { EMPLOYMENT_LABEL, fmtDate, fmtDateTime, location, PAY_LABEL, tenure } from "../format";
import { navigate, useApp, useDebounced, useQuery } from "../hooks";
import { StatusBadge } from "./Employees";

type Tab = "policies" | "timeline" | "history";

export function EmployeeDetailPage({ id, tab }: { id: string; tab: string }) {
  const { asOf } = useApp();
  const { data: emp, error, reload } = useQuery<EmployeeDetail>(`/employees/${id}?asOf=${asOf}`);
  const [editing, setEditing] = useState(false);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!emp) return <Spinner />;
  const a = emp.attributes;

  return (
    <div className="stack-16">
      <a href="#/employees" className="back">
        ← Employees
      </a>
      <div className="profile card">
        <Avatar name={emp.name} size={56} />
        <div className="profile-main">
          <div className="row gap-10">
            <h1>{emp.name}</h1>
            <StatusBadge status={emp.status} />
          </div>
          <div className="muted">
            {a.title} · {a.department}
          </div>
          <div className="chips">
            <span className="chip">📍 {location(a)}</span>
            <span className="chip">{EMPLOYMENT_LABEL[a.employmentType]}</span>
            <span className="chip">{PAY_LABEL[a.payType]}</span>
            <span className="chip">Started {fmtDate(emp.startDate)}{emp.status === "employed" && ` · ${tenure(emp.tenureYears)}`}</span>
            {a.managerId && (
              <a className="chip chip-link" href={`#/employees/${a.managerId}`}>
                Reports to {emp.managerName}
              </a>
            )}
            {emp.reports.length > 0 && <span className="chip">{emp.reports.length} direct report{emp.reports.length > 1 ? "s" : ""}</span>}
            {emp.groups.map((g) => (
              <span key={g.id} className="chip chip-purple">
                {g.name}
              </span>
            ))}
          </div>
        </div>
        <button className="btn" onClick={() => setEditing(true)}>
          Edit details
        </button>
      </div>
      <Tabs<Tab>
        value={(["policies", "timeline", "history"].includes(tab) ? tab : "policies") as Tab}
        onChange={(t) => navigate(`/employees/${id}?tab=${t}`)}
        tabs={[
          { id: "policies", label: "Policies" },
          { id: "timeline", label: "Timeline" },
          { id: "history", label: "History" },
        ]}
      />
      {tab === "timeline" ? <TimelineTab emp={emp} /> : tab === "history" ? <HistoryTab id={id} /> : <PoliciesTab emp={emp} />}
      {editing && <EditDrawer emp={emp} onClose={() => setEditing(false)} onStale={reload} />}
    </div>
  );
}

// ---------------- Policies ----------------

function PoliciesTab({ emp }: { emp: EmployeeDetail }) {
  const { asOf } = useApp();
  const { data, error } = useQuery<EmployeeResolution>(`/employees/${emp.id}/assignments?asOf=${asOf}`);
  const [why, setWhy] = useState<string>();
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  if (data.status === "not_employed") {
    return (
      <Card>
        <Empty title={`${emp.name} isn't employed on ${fmtDate(asOf)}`}>
          {emp.status === "not_started" ? `They start on ${fmtDate(emp.startDate)}. Change the "As of" date to see their policies, or open the Timeline.` : "Pick a date within their employment."}
        </Empty>
      </Card>
    );
  }
  return (
    <>
      {data.issues.map((i) => (
        <div key={i} className="alert alert-red">
          {i}
        </div>
      ))}
      <div className="policy-grid">
        {data.types.map((t) => (
          <div key={t.typeKey} className="policy-card">
            <div className="policy-card-head">
              <div>
                <div className="strong">{t.typeName}</div>
                <div className="muted small">{t.cardinality === "one" ? "One per employee" : "Any number"}</div>
              </div>
              <button className="btn btn-sm" onClick={() => setWhy(t.typeKey)}>
                Why?
              </button>
            </div>
            {t.assigned.length === 0 ? (
              <div className="muted">None assigned</div>
            ) : (
              t.assigned.map((p) => (
                <div key={p.policyId} className="assigned">
                  <span>{p.policyName}</span>
                  {p.source.type === "default" ? (
                    <Badge title="No rule assigns another policy of this type">Default</Badge>
                  ) : p.source.type === "manual" ? (
                    <Badge tone="purple" title={p.source.rule.name}>
                      Manual override
                    </Badge>
                  ) : (
                    <Badge tone="blue" title={p.source.rule.name}>
                      Rule
                    </Badge>
                  )}
                </div>
              ))
            )}
            {t.shadowed.length + t.excluded.length > 0 && (
              <button className="btn btn-link small" onClick={() => setWhy(t.typeKey)}>
                {t.shadowed.length + t.excluded.length} other rule{t.shadowed.length + t.excluded.length > 1 ? "s" : ""} considered
              </button>
            )}
          </div>
        ))}
      </div>
      {why && <WhyDrawer employee={emp} typeKey={why} onClose={() => setWhy(undefined)} />}
    </>
  );
}

function WhyDrawer({ employee, typeKey, onClose }: { employee: EmployeeDetail; typeKey: string; onClose: () => void }) {
  const { asOf, meta } = useApp();
  const { data, error } = useQuery<Explanation>(`/employees/${employee.id}/assignments/${typeKey}/explain?asOf=${asOf}`);
  const type = meta.policyTypes.find((t) => t.key === typeKey);
  return (
    <Drawer title={`Why: ${type?.name}`} subtitle={`${employee.name} · as of ${fmtDate(asOf)}`} onClose={onClose}>
      {error ? (
        <ErrorBox error={error} />
      ) : !data ? (
        <Spinner />
      ) : (
        <div className="stack-16">
          <div className="explain-summary">
            {data.summary.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </div>
          {data.assigned?.map((a) => (
            <div key={a.policyId} className="explain-block">
              <div className="row gap-8">
                <strong>{a.policyName}</strong>
                {a.source.type !== "default" && (
                  <a href={`#/rules?rule=${a.source.rule.ruleId}`} className="small">
                    {a.source.rule.name} · v{a.source.rule.version} · priority {a.source.rule.priority}
                  </a>
                )}
              </div>
              {a.conditionTrace.length > 0 ? (
                <ul className="trace">
                  {a.conditionTrace.map((line, i) => {
                    const depth = line.match(/^ */)![0].length / 2;
                    const ok = line.trim().startsWith("✓");
                    return (
                      <li key={i} style={{ paddingLeft: depth * 18 }} className={ok ? "trace-ok" : "trace-no"}>
                        <span className="trace-mark">{ok ? "✓" : "✗"}</span>
                        {line.trim().slice(2)}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="muted small">Default for {type?.name}: applies when no rule assigns another policy.</div>
              )}
            </div>
          ))}
          {(data.shadowed?.length ?? 0) + (data.excluded?.length ?? 0) > 0 && (
            <div>
              <h4>Also considered</h4>
              {[...(data.excluded ?? []), ...(data.shadowed ?? [])].map((s, i) => (
                <div key={i} className="considered">
                  <div className="row gap-8">
                    <span className="strong">{s.rule.name}</span>
                    <Badge tone={s.effect === "exclude" ? "amber" : "gray"}>{s.effect === "exclude" ? "Withholds" : "Gives"} {s.policyName}</Badge>
                  </div>
                  <div className="muted small">{s.reason}</div>
                </div>
              ))}
            </div>
          )}
          <div className="muted small">
            Conflicts resolve in a fixed order: manual overrides, then higher priority, then the more specific rule, then rule id.
          </div>
        </div>
      )}
    </Drawer>
  );
}

// ---------------- Timeline (Gantt) ----------------

function TimelineTab({ emp }: { emp: EmployeeDetail }) {
  const { asOf, meta, policyName } = useApp();
  const { data, error } = useQuery<AssignmentSegment[]>(`/employees/${emp.id}/timeline`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  if (data.length === 0) return <Card><Empty title="No assignments yet" /></Card>;

  const ms = (d: string) => new Date(`${d}T00:00:00Z`).getTime();
  const boundaries = data.flatMap((s) => [s.from, s.to ?? s.from]);
  const start = emp.startDate;
  const lastChange = boundaries.sort().at(-1)!;
  const endMs = Math.max(ms(meta.today), ms(asOf), ms(lastChange)) + 365 * 86_400_000;
  const span = endMs - ms(start);
  const pct = (d: string) => ((ms(d) - ms(start)) / span) * 100;
  const years: number[] = [];
  for (let y = Number(start.slice(0, 4)) + 1; ms(`${y}-01-01`) < endMs; y++) years.push(y);

  const rows = meta.policyTypes
    .map((t) => ({ type: t, segs: data.filter((s) => s.typeKey === t.key) }))
    .filter((r) => r.segs.length > 0);

  return (
    <Card title="Assignment timeline" actions={<span className="muted small">Bars show when each policy applies. Future changes are already scheduled.</span>}>
      <div className="gantt">
        <div className="gantt-axis">
          {years.map((y) => (
            <span key={y} style={{ left: `${pct(`${y}-01-01`)}%` }}>
              {y}
            </span>
          ))}
        </div>
        {rows.map((r) => {
          // "Many" types get one lane per policy so overlapping assignments stay readable.
          const lanes = r.type.cardinality === "many" ? [...new Set(r.segs.map((s) => s.policyId))].sort() : [];
          const lane = (s: AssignmentSegment) => Math.max(0, lanes.indexOf(s.policyId));
          return (
          <div key={r.type.key} className="gantt-row">
            <div className="gantt-label">{r.type.name}</div>
            <div className="gantt-track" style={{ height: Math.max(1, lanes.length) * 30 + 10 }}>
              {years.map((y) => (
                <span key={y} className="gantt-grid" style={{ left: `${pct(`${y}-01-01`)}%` }} />
              ))}
              {r.segs.map((s, i) => {
                const left = pct(s.from);
                const width = (s.to ? pct(s.to) : 100) - left;
                const future = s.from > meta.today;
                return (
                  <div
                    key={i}
                    className={`gantt-bar ${future ? "gantt-future" : ""} ${s.to ? "" : "gantt-open"}`}
                    style={{ left: `${left}%`, width: `${Math.max(width, 0.6)}%`, top: 6 + lane(s) * 30 }}
                    title={`${policyName(s.policyId)}: ${fmtDate(s.from)} → ${s.to ? fmtDate(s.to) : "ongoing"}`}
                  >
                    <span>{policyName(s.policyId)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          );
        })}
        <div className="gantt-marker gantt-today" style={{ left: `calc(180px + (100% - 180px) * ${pct(meta.today) / 100})` }}>
          <span>Today</span>
        </div>
        {asOf !== meta.today && (
          <div className="gantt-marker gantt-asof" style={{ left: `calc(180px + (100% - 180px) * ${pct(asOf) / 100})` }}>
            <span>Viewing</span>
          </div>
        )}
      </div>
      <TimelineChanges segments={data} />
    </Card>
  );
}

function TimelineChanges({ segments }: { segments: AssignmentSegment[] }) {
  const { meta, policyName } = useApp();
  const upcoming = segments
    .flatMap((s) => [
      ...(s.from > meta.today ? [{ date: s.from, text: `Starts ${policyName(s.policyId)}`, tone: "green" as const }] : []),
      ...(s.to && s.to > meta.today ? [{ date: s.to, text: `Ends ${policyName(s.policyId)}`, tone: "amber" as const }] : []),
    ])
    .sort((a, b) => a.date.localeCompare(b.date));
  if (upcoming.length === 0) return null;
  return (
    <div className="mt-16">
      <h4>Scheduled changes</h4>
      <ul className="schedule">
        {upcoming.map((u, i) => (
          <li key={i}>
            <span className="nowrap muted">{fmtDate(u.date)}</span>
            <Badge tone={u.tone}>{u.tone === "green" ? "Starts" : "Ends"}</Badge>
            {u.text.replace(/^(Starts|Ends) /, "")}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- History ----------------

function HistoryTab({ id }: { id: string }) {
  const [limit, setLimit] = useState(30);
  const { data, error } = useQuery<Page<AuditEvent>>(`/audit?employeeId=${id}&limit=${limit}`);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  return (
    <Card pad={false}>
      <AuditTable events={data.items} />
      {data.nextCursor && (
        <div className="table-foot">
          <span />
          <button className="btn" onClick={() => setLimit((l) => l + 30)}>
            Load more
          </button>
        </div>
      )}
    </Card>
  );
}

export function AuditTable({ events, showEmployee }: { events: AuditEvent[]; showEmployee?: boolean }) {
  const { meta } = useApp();
  if (events.length === 0) return <Empty title="No history yet" />;
  const tone = (t: string) => (t.startsWith("assignment") ? "blue" : t.startsWith("rule") ? "purple" : t.startsWith("employee") ? "green" : "gray");
  return (
    <table className="table">
      <thead>
        <tr>
          <th>#</th>
          <th>When</th>
          <th>Event</th>
          {showEmployee && <th>Employee</th>}
          <th>What happened</th>
          <th>By</th>
        </tr>
      </thead>
      <tbody>
        {events.map((e) => (
          <tr key={e.seq} id={`ev-${e.seq}`}>
            <td className="muted">{e.seq}</td>
            <td className="nowrap small">{fmtDateTime(e.at)}</td>
            <td>
              <Badge tone={tone(e.type)}>{e.type.replace(".", " · ").replace("_", " ")}</Badge>
            </td>
            {showEmployee && <td>{e.employeeId ? <a href={`#/employees/${e.employeeId}`}>{meta.employees.find((x) => x.id === e.employeeId)?.name ?? e.employeeId}</a> : e.ruleId ? <a href={`#/rules?rule=${e.ruleId}`}>Rule</a> : "—"}</td>}
            <td>
              {e.message}
              {e.causeSeq && <div className="muted small">Caused by #{e.causeSeq}</div>}
            </td>
            <td className="small">{e.actor}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------- Edit ----------------

function EditDrawer({ emp, onClose, onStale }: { emp: EmployeeDetail; onClose: () => void; onStale: () => void }) {
  const { meta, toast, refresh } = useApp();
  const [effectiveFrom, setEffectiveFrom] = useState(() => (meta.today > emp.startDate ? meta.today : emp.startDate));
  // Start from the attributes in force on the effective date (a later relocation may already be scheduled).
  const base = useMemo(() => [...emp.versions].reverse().find((v) => v.from <= effectiveFrom)?.attributes ?? emp.versions[0].attributes, [emp, effectiveFrom]);
  const [attrs, setAttrs] = useState<EmployeeAttributes>(base);
  useEffect(() => setAttrs(base), [base]);

  const changes = Object.fromEntries(
    (Object.keys(attrs) as (keyof EmployeeAttributes)[]).filter((k) => (attrs[k] ?? null) !== (base[k] ?? null)).map((k) => [k, attrs[k]]),
  ) as Partial<EmployeeAttributes>;
  const changed = Object.keys(changes).length > 0;
  const body = { effectiveFrom, expectedVersion: emp.version, changes };
  const debounced = useDebounced(changed ? body : null, 400);
  const [preview, setPreview] = useState<CommandResult>();
  const [err, setErr] = useState<ApiError>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setErr(undefined);
    if (!debounced) return setPreview(undefined);
    api<CommandResult>(`/employees/${emp.id}/attributes/preview`, { method: "POST", body: debounced }).then(setPreview).catch(setErr);
  }, [JSON.stringify(debounced)]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setSaving(true);
    try {
      const r = await api<CommandResult>(`/employees/${emp.id}/attributes`, { method: "PATCH", body, idempotencyKey: crypto.randomUUID() });
      toast(`Saved · ${impactSummary(r.affected)}`);
      refresh();
      onClose();
    } catch (e) {
      setErr(e as ApiError);
      setSaving(false);
    }
  }

  const stale = err?.code === "stale_version";
  return (
    <Drawer
      title={`Edit ${emp.name}`}
      subtitle="Changes take effect on the date you choose. Past and future assignments update automatically."
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!changed || saving || !!err || !preview} onClick={save}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      <div className="split">
        <div className="stack-16">
          <Field label="Effective from" hint={`Earliest: ${fmtDate(emp.startDate)}`}>
            <input type="date" min={emp.startDate} value={effectiveFrom} onChange={(e) => e.target.value && setEffectiveFrom(e.target.value)} />
          </Field>
          <AttributeFields value={attrs} onChange={setAttrs} selfId={emp.id} />
        </div>
        <div className="preview-panel">
          <h4>Impact</h4>
          {stale ? (
            <div className="alert alert-amber">
              {err!.message}
              <button
                className="btn btn-link"
                onClick={() => {
                  onStale();
                  onClose();
                }}
              >
                Reload
              </button>
            </div>
          ) : err ? (
            <div className="alert alert-red">{err.message}</div>
          ) : !changed ? (
            <div className="muted">Change a field to see which policies would change.</div>
          ) : !preview ? (
            <Spinner label="Calculating impact…" />
          ) : (
            <>
              <div className="impact-headline">{impactSummary(preview.affected)}</div>
              <ImpactList affected={preview.affected} />
            </>
          )}
        </div>
      </div>
    </Drawer>
  );
}
