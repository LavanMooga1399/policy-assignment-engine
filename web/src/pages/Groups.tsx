import { useState } from "react";
import type { RuleRow } from "../api";
import { ChangeDrawer } from "../components/ChangeDrawer";
import { Avatar, Badge, Card, Empty, ErrorBox, Field, Spinner } from "../components/ui";
import { fmtDate, slug } from "../format";
import { useApp, useQuery } from "../hooks";

interface GroupRow {
  id: string;
  name: string;
  members: { employeeId: string; from: string; to: string | null }[];
}

type Action = { kind: "new" } | { kind: "add"; group: GroupRow } | { kind: "end"; group: GroupRow; employeeId: string; from: string };

export function GroupsPage() {
  const { asOf, meta } = useApp();
  const { data, error, reload } = useQuery<GroupRow[]>("/groups");
  const rules = useQuery<RuleRow[]>(`/rules?asOf=${asOf}`);
  const [action, setAction] = useState<Action>();
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const name = (id: string) => meta.employees.find((e) => e.id === id)?.name ?? id;

  return (
    <div className="stack-16">
      <div className="toolbar">
        <p className="muted" style={{ margin: 0 }}>
          Groups are hand-picked sets of people (e.g. Executives, on-call). Rules can target a group; adding or removing a member updates their policies from that date.
        </p>
        <div className="spacer" />
        <button className="btn btn-primary" onClick={() => setAction({ kind: "new" })}>
          + New group
        </button>
      </div>
      <div className="catalog">
        {data.map((g) => {
          const usedBy = (rules.data ?? []).filter((r) => JSON.stringify(r.condition).includes(`"inGroup":"${g.id}"`));
          const members = [...g.members].sort((a, b) => name(a.employeeId).localeCompare(name(b.employeeId)));
          return (
            <Card
              key={g.id}
              title={g.name}
              actions={
                <button className="btn btn-sm" onClick={() => setAction({ kind: "add", group: g })}>
                  + Add member
                </button>
              }
              pad={false}
            >
              {members.length === 0 ? (
                <Empty title="No members yet" />
              ) : (
                <table className="table">
                  <tbody>
                    {members.map((m, i) => {
                      const current = m.from <= asOf && (!m.to || asOf < m.to);
                      const future = m.from > asOf;
                      return (
                        <tr key={i}>
                          <td>
                            <a className="row gap-8" href={`#/employees/${m.employeeId}`}>
                              <Avatar name={name(m.employeeId)} size={24} />
                              {name(m.employeeId)}
                            </a>
                          </td>
                          <td className="small muted nowrap">
                            {fmtDate(m.from)} → {m.to ? fmtDate(m.to) : "ongoing"}
                          </td>
                          <td>{current ? <Badge tone="green">Member</Badge> : future ? <Badge tone="blue">Joins</Badge> : <Badge>Left</Badge>}</td>
                          <td className="num">
                            {!m.to && (
                              <button className="btn btn-link small" onClick={() => setAction({ kind: "end", group: g, employeeId: m.employeeId, from: m.from })}>
                                End…
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              <div className="table-foot small muted">
                {usedBy.length ? (
                  <span>
                    Used by:{" "}
                    {usedBy.map((r, i) => (
                      <span key={r.ruleId}>
                        {i > 0 && ", "}
                        <a href={`#/rules?rule=${r.ruleId}`}>{r.name}</a>
                      </span>
                    ))}
                  </span>
                ) : (
                  <span>Not used by any rule yet</span>
                )}
              </div>
            </Card>
          );
        })}
      </div>
      {action?.kind === "new" && <NewGroup existing={data.map((g) => g.id)} onClose={() => setAction(undefined)} />}
      {action?.kind === "add" && <AddMember group={action.group} onClose={() => setAction(undefined)} />}
      {action?.kind === "end" && <EndMember group={action.group} employeeId={action.employeeId} from={action.from} onClose={() => setAction(undefined)} />}
    </div>
  );
}

function NewGroup({ existing, onClose }: { existing: string[]; onClose: () => void }) {
  const [name, setName] = useState("");
  let id = `g_${slug(name)}`;
  for (let i = 2; existing.includes(id); i++) id = `g_${slug(name)}_${i}`;
  return (
    <ChangeDrawer title="New group" subtitle="Create the group, then add members and target it from a rule." path="/groups" body={name.trim() ? { id, name: name.trim() } : null} saveLabel="Create group" onClose={onClose} showImpact={false}>
      <Field label="Group name" hint={`Id: ${id}`}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hackathon crew" />
      </Field>
    </ChangeDrawer>
  );
}

function AddMember({ group, onClose }: { group: GroupRow; onClose: () => void }) {
  const { meta } = useApp();
  const [employeeId, setEmployeeId] = useState("");
  const [from, setFrom] = useState(meta.today);
  const [to, setTo] = useState("");
  return (
    <ChangeDrawer
      title={`Add to ${group.name}`}
      subtitle="Membership is effective-dated. Policies from rules that target this group follow it."
      path={`/groups/${group.id}/members`}
      body={employeeId ? { employeeId, from, to: to || null } : null}
      saveLabel="Add member"
      onClose={onClose}
    >
      <Field label="Employee">
        <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">Choose…</option>
          {meta.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="form-grid">
        <Field label="From">
          <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </Field>
        <Field label="Until (optional)" hint="Leave empty for ongoing">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
    </ChangeDrawer>
  );
}

function EndMember({ group, employeeId, from, onClose }: { group: GroupRow; employeeId: string; from: string; onClose: () => void }) {
  const { meta } = useApp();
  const [to, setTo] = useState(meta.today > from ? meta.today : from);
  const who = meta.employees.find((e) => e.id === employeeId)?.name ?? employeeId;
  return (
    <ChangeDrawer
      title={`Remove ${who} from ${group.name}`}
      subtitle="Their membership ends on this date; history before it is kept."
      path={`/groups/${group.id}/members/${employeeId}/end`}
      body={to > from ? { to } : null}
      saveLabel="End membership"
      onClose={onClose}
    >
      <Field label="Leaves on" hint={to <= from ? "Must be after the membership started" : "No longer a member from this date"}>
        <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
      </Field>
    </ChangeDrawer>
  );
}
