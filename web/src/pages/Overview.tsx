import type { Overview } from "../api";
import { Avatar, Badge, Card, Empty, ErrorBox, Spinner } from "../components/ui";
import { fmtDate } from "../format";
import { useApp, useQuery } from "../hooks";

export function OverviewPage() {
  const { asOf } = useApp();
  const { data, error, loading, reload } = useQuery<Overview>(`/overview?asOf=${asOf}&days=120`);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data || loading) return <Spinner />;

  const kpis = [
    { label: "Employees", value: data.counts.employees, hint: `employed on ${fmtDate(asOf)}` },
    { label: "Active rules", value: data.counts.activeRules, hint: `across ${data.counts.policyTypes} policy types` },
    { label: "Upcoming changes", value: data.upcoming.length, hint: `next 120 days` },
    { label: "Needs attention", value: data.issues.length, hint: data.issues.length ? "employees missing a required policy" : "every required policy is covered", tone: data.issues.length ? "red" : "green" },
  ];

  return (
    <div className="stack-16">
      <div className="page-intro">
        <h1>Good to see you, Maria</h1>
        <p className="muted">Policies are assigned automatically from your rules. Here's what's changing soon and anything that needs a decision.</p>
      </div>
      <div className="kpis">
        {kpis.map((k) => (
          <div key={k.label} className="kpi">
            <div className="kpi-label">{k.label}</div>
            <div className={`kpi-value ${k.tone ? `text-${k.tone}` : ""}`}>{k.value}</div>
            <div className="kpi-hint">{k.hint}</div>
          </div>
        ))}
      </div>
      <div className="grid-2-1">
        <Card title="Upcoming assignment changes" actions={<span className="muted small">{fmtDate(asOf)} → {fmtDate(data.until)}</span>} pad={false}>
          {data.upcoming.length === 0 ? (
            <Empty title="Nothing scheduled">No policy starts or ends in this window.</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Change</th>
                  <th>Policy</th>
                </tr>
              </thead>
              <tbody>
                {data.upcoming.map((u, i) => (
                  <tr key={i}>
                    <td className="nowrap">{fmtDate(u.date)}</td>
                    <td>
                      <a className="row gap-8" href={`#/employees/${u.employeeId}?tab=timeline`}>
                        <Avatar name={u.employeeName} size={24} />
                        {u.employeeName}
                      </a>
                    </td>
                    <td>{u.change === "starts" ? <Badge tone="green">Starts</Badge> : <Badge tone="amber">Ends</Badge>}</td>
                    <td>{u.policyName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="stack-16">
          <Card title="Starting soon">
            {data.starters.length === 0 ? (
              <div className="muted">No new hires in the next 120 days.</div>
            ) : (
              data.starters.map((s) => (
                <a key={s.id} href={`#/employees/${s.id}`} className="list-row">
                  <Avatar name={s.name} size={28} />
                  <div>
                    <div className="strong">{s.name}</div>
                    <div className="muted small">Starts {fmtDate(s.startDate)}</div>
                  </div>
                </a>
              ))
            )}
          </Card>
          <Card title="Needs attention">
            {data.issues.length === 0 ? (
              <div className="row gap-8 text-green">✓ Every employee has all required policies.</div>
            ) : (
              data.issues.map((i, n) => (
                <a key={n} href={`#/employees/${i.employeeId}`} className="list-row">
                  <Badge tone="red">!</Badge>
                  <div>
                    <div className="strong">{i.employeeName}</div>
                    <div className="muted small">{i.message}</div>
                  </div>
                </a>
              ))
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
