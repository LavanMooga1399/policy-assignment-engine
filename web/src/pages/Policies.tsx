import { useState } from "react";
import type { Holder, PolicyCatalogType } from "../api";
import { Avatar, Badge, Card, Drawer, Empty, ErrorBox, Spinner } from "../components/ui";
import { fmtDate } from "../format";
import { useApp, useQuery } from "../hooks";

export function PoliciesPage() {
  const { asOf } = useApp();
  const { data, error, reload } = useQuery<PolicyCatalogType[]>(`/policies?asOf=${asOf}`);
  const [open, setOpen] = useState<{ id: string; name: string }>();
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  return (
    <div className="stack-16">
      <p className="muted">Every policy and how many people hold it on {fmtDate(asOf)}. Select a policy to see who has it.</p>
      <div className="catalog">
        {data.map((t) => (
          <Card
            key={t.key}
            title={t.name}
            actions={<Badge>{t.cardinality === "one" ? "One per employee" : "Any number"}</Badge>}
            pad={false}
          >
            <ul className="catalog-list">
              {t.policies.map((p) => (
                <li key={p.id}>
                  <button className="catalog-item" onClick={() => setOpen({ id: p.id, name: p.name })}>
                    <span>
                      {p.name} {p.isDefault && <Badge tone="blue">Default</Badge>}
                    </span>
                    <span className="count">{p.holderCount}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      {open && <HoldersDrawer policy={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

function HoldersDrawer({ policy, onClose }: { policy: { id: string; name: string }; onClose: () => void }) {
  const { asOf } = useApp();
  const { data, error } = useQuery<Holder[]>(`/policies/${policy.id}/holders?asOf=${asOf}`);
  return (
    <Drawer title={policy.name} subtitle={`Holders on ${fmtDate(asOf)}`} onClose={onClose}>
      {error ? (
        <ErrorBox error={error} />
      ) : !data ? (
        <Spinner />
      ) : data.length === 0 ? (
        <Empty title="No one holds this policy on this date" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Since</th>
              <th>Until</th>
            </tr>
          </thead>
          <tbody>
            {data.map((h) => (
              <tr key={h.employeeId}>
                <td>
                  <a className="row gap-8" href={`#/employees/${h.employeeId}`}>
                    <Avatar name={h.name} size={24} />
                    <span>
                      {h.name}
                      <div className="muted small">{h.department}</div>
                    </span>
                  </a>
                </td>
                <td className="nowrap">{fmtDate(h.from)}</td>
                <td className="nowrap">{h.to ? fmtDate(h.to) : <span className="muted">Ongoing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Drawer>
  );
}
