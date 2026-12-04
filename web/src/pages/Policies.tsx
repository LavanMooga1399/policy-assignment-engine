import { useState } from "react";
import type { Holder, PolicyCatalogType } from "../api";
import { ChangeDrawer } from "../components/ChangeDrawer";
import { Avatar, Badge, Card, Drawer, Empty, ErrorBox, Field, Spinner } from "../components/ui";
import { fmtDate, slug } from "../format";
import { useApp, useQuery } from "../hooks";

export function PoliciesPage() {
  const { asOf } = useApp();
  const { data, error, reload } = useQuery<PolicyCatalogType[]>(`/policies?asOf=${asOf}`);
  const [open, setOpen] = useState<{ id: string; name: string }>();
  const [newType, setNewType] = useState(false);
  const [addTo, setAddTo] = useState<PolicyCatalogType>();
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  return (
    <div className="stack-16">
      <div className="setup-steps">
        <div className="setup-step">
          <span className="step-num">1</span>
          <div>
            <div className="strong">Create a policy type</div>
            <div className="muted small">A slot like "Pay schedule" (one per employee) or "App access" (any number), with an optional default.</div>
          </div>
        </div>
        <div className="setup-step">
          <span className="step-num">2</span>
          <div>
            <div className="strong">Add its policies</div>
            <div className="muted small">The options, e.g. "Bi-weekly" and "Monthly".</div>
          </div>
        </div>
        <div className="setup-step">
          <span className="step-num">3</span>
          <div>
            <div className="strong">
              <a href="#/rules">Write rules</a>
            </div>
            <div className="muted small">Say who gets which policy. Everyone is assigned automatically.</div>
          </div>
        </div>
      </div>
      <div className="toolbar">
        <p className="muted" style={{ margin: 0 }}>Every policy and how many people hold it on {fmtDate(asOf)}. Select a policy to see who has it.</p>
        <div className="spacer" />
        <button className="btn btn-primary" onClick={() => setNewType(true)}>
          + New policy type
        </button>
      </div>
      <div className="catalog">
        {data.map((t) => (
          <Card
            key={t.key}
            title={t.name}
            actions={
              <>
                <Badge>{t.cardinality === "one" ? "One per employee" : "Any number"}</Badge>
                <button className="btn btn-sm" onClick={() => setAddTo(t)}>
                  + Policy
                </button>
              </>
            }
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
      {newType && <NewPolicyType existing={data.map((t) => t.key)} onClose={() => setNewType(false)} />}
      {addTo && <AddPolicy type={addTo} onClose={() => setAddTo(undefined)} />}
    </div>
  );
}

function NewPolicyType({ existing, onClose }: { existing: string[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [cardinality, setCardinality] = useState<"one" | "many">("one");
  const [required, setRequired] = useState(false);
  const [defaultName, setDefaultName] = useState("");
  let key = slug(name) || "type";
  for (let i = 2; existing.includes(key); i++) key = `${slug(name)}_${i}`;
  const body = name.trim()
    ? { key, name: name.trim(), cardinality, required, defaultPolicy: cardinality === "one" && defaultName.trim() ? { id: `${key}_default`, name: defaultName.trim() } : null }
    : null;
  return (
    <ChangeDrawer title="New policy type" subtitle="Step 1 of setup. Add its policies and rules next." path="/policy-types" body={body} saveLabel="Create policy type" onClose={onClose}>
      <Field label="Name" hint={`Key: ${key}`}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Commuter benefit" />
      </Field>
      <Field label="How many can an employee have?">
        <div className="segmented">
          <button className={cardinality === "one" ? "on" : ""} onClick={() => setCardinality("one")}>
            Exactly one
          </button>
          <button className={cardinality === "many" ? "on" : ""} onClick={() => setCardinality("many")}>
            Any number
          </button>
        </div>
      </Field>
      {cardinality === "one" && (
        <Field label="Default policy (optional)" hint="Given to anyone no rule covers, e.g. “Standard”">
          <input value={defaultName} onChange={(e) => setDefaultName(e.target.value)} />
        </Field>
      )}
      <label className="check">
        <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        Every employee must have one (flag anyone without it)
      </label>
    </ChangeDrawer>
  );
}

function AddPolicy({ type, onClose }: { type: PolicyCatalogType; onClose: () => void }) {
  const [name, setName] = useState("");
  let id = `${type.key}_${slug(name)}`;
  for (let i = 2; type.policies.some((p) => p.id === id); i++) id = `${type.key}_${slug(name)}_${i}`;
  return (
    <ChangeDrawer
      title={`Add a ${type.name} policy`}
      subtitle="Nobody gets it until a rule assigns it."
      path="/policies"
      body={name.trim() ? { id, typeKey: type.key, name: name.trim() } : null}
      saveLabel="Add policy"
      onClose={onClose}
      showImpact={false}
    >
      <Field label="Policy name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Transit pass" />
      </Field>
    </ChangeDrawer>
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
