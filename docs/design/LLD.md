# Low-level design

## Database schema (PostgreSQL)
Every table carries `company_id` (tenant) and is partitioned/indexed by it. Ranges are half-open `daterange`s.

```sql
-- Every table also has company_id uuid (tenant) leading its primary key and indexes.
employees(id pk, name, employment daterange)                        -- [start, end)
employee_attribute_versions(employee_id fk, version, valid_from date, attributes jsonb,  -- dept, title, employmentType,
  recorded_at, recorded_by, pk(employee_id, version))                --   payType, country, state, managerId
  index (employee_id, valid_from);  index ((attributes->>'managerId'))           -- direct reports
groups(id pk, name)
group_memberships(group_id fk, employee_id fk, period daterange,
  exclude using gist (group_id with =, employee_id with =, period with &&))      -- no overlapping memberships
policy_types(key pk, name, cardinality check in ('one','many'), default_policy_id, required bool)
policies(id pk, type_key fk, name)
rule_versions(rule_id, version, status check in ('active','retired'), name, description, policy_id fk,
  kind check in ('rule','manual'), effect check in ('include','exclude'), priority int, condition jsonb,
  valid_from date, recorded_at, recorded_by, pk(rule_id, version))   -- append-only; in force on d = latest valid_from <= d
assignment_segments(employee_id, type_key, policy_id, period daterange, computed_at,   -- materialized, rebuildable
  exclude using gist (employee_id with =, type_key with =, policy_id with =, period with &&))
  gist index (policy_id, period)   -- who has P on d?      gist index (employee_id, period)   -- what does X have on d?
audit_events(seq bigserial pk, at, actor, type, employee_id, rule_id, group_id,
  cause_seq bigint,                -- assignment events point at the command that caused them
  message, data jsonb)   index (employee_id, seq desc);  index (rule_id, seq desc)
idempotency_keys(key, method, path, body_hash, status, response jsonb, created_at, pk(method, path, key))  -- purged after 24h
outbox(id bigserial pk, topic, payload jsonb, created_at, published_at)
```
Cardinality `one` is enforced by the resolver; a deferred trigger can double-check that no two segments of a `one` type overlap for an employee. Audit `type`s: `rule.created/updated/retired`, `employee.created/attributes_changed`, `group.created`, `group.member_added/ended`, `policy_type.created`, `policy.created`, `assignment.added/removed/updated`.
A command writes its source row(s), its audit event and the work-queue entry in **one transaction**; the reconciler writes segments, assignment audit events and outbox rows in one transaction per employee, holding a per-employee advisory lock so two reconciles of the same person can't interleave.

## API
Base path `/api`. Bodies are JSON and validated with zod (unknown fields rejected; 400 with details). Headers: `x-actor` (audit), `Idempotency-Key` (writes; replays return `idempotent-replay: true`), `x-request-id` (echoed; generated if absent). Errors: `{ "error": { "code", "message", "details?" } }` with 400 / 404 / 409 (`conflict`, `stale_version` + `currentVersion`, `idempotency_mismatch`). Write responses are `{ event, affected, warnings }`; previews `{ affected, warnings }`.

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/resolve` | `{ employeeIds: string[1..500], asOf: "YYYY-MM-DD" }` | `{ asOf, results: (EmployeeResolution \| { employeeId, error: "not_found" })[] }` |
| GET | `/employees/:id/assignments?asOf=` | — (asOf defaults to today) | `EmployeeResolution` |
| GET | `/employees/:id/assignments/:typeKey/explain?asOf=` | — | `{ summary: string[], assigned[] (with conditionTrace), shadowed[], excluded[], ruleHistory[] }` |
| GET | `/employees/:id/timeline` | — | `AssignmentSegment[]` |
| POST | `/employees` · `/employees/preview` | `{ id, name, startDate, attributes }` | `201 { event, affected }` · `{ affected }` |
| PATCH | `/employees/:id/attributes` | `{ effectiveFrom, expectedVersion, changes: Partial<attributes> }` | `{ event, affected }` |
| POST | `/employees/:id/attributes/preview` | same | `{ affected }` |
| GET | `/rules?asOf=` · `/rules/:id` | — | one row per rule (version in force, plain-language condition, match count, state) · `{ ruleId, versions[] }` |
| POST | `/rules` · `/rules/preview` | `{ id, name, policyId, condition, priority?, kind?, effect?, description?, effectiveFrom }` | `201 { event, affected }` · `{ affected }` |
| PUT | `/rules/:id` · POST `/rules/:id/preview` | same without `id`, plus `expectedVersion` | `{ event, affected, warnings }` |
| POST | `/rules/:id/retire` (+ `/preview`) | `{ effectiveFrom, expectedVersion }` | `{ event, affected }` |
| POST | `/policy-types` (+ `/preview`) | `{ key, name, cardinality: "one"\|"many", required?, defaultPolicy?: { id, name } \| null }` | `201 { event, affected }` (400 if `many` has a default; 409 if key exists) |
| POST | `/policies` (+ `/preview`) | `{ id, typeKey, name }` | `201 { event, affected }` (unassigned until a rule targets it) |
| POST | `/groups` (+ `/preview`) | `{ id, name }` | `201 { event, affected }` |
| POST | `/groups/:id/members` (+ `/preview`) | `{ employeeId, from, to? }` | `{ event, affected }` |
| POST | `/groups/:id/members/:employeeId/end` (+ `/preview`) | `{ to }` | `{ event, affected }` |
| POST | `/reconcile` | — | `{ affected }` (repairs drift; idempotent) |
| GET | `/audit?employeeId=&ruleId=&type=&before=&limit=` | — | `{ items: AuditEvent[], nextCursor }` newest first |
| GET | `/events?after=&limit=` | — | `{ items, nextCursor }` assignment changes oldest first (downstream feed) |
| GET | `/employees?asOf=&q=&department=&limit=&cursor=` · `/employees/:id?asOf=` | — | `{ items, total, nextCursor }` · profile with reports and groups |
| GET | `/policies?asOf=` · `/policies/:id/holders?asOf=` | — | catalog with holder counts · who holds P on D |
| GET | `/overview?asOf=&days=` | — | counts, upcoming starts/ends, new starters, missing required policies |
| GET | `/meta` · `/policy-types` · `/groups` | — | reference data for the app |

Key shapes (full types in `src/domain/types.ts`):
```ts
EmployeeResolution = { employeeId, asOf, status: "employed" | "not_employed", issues: string[],
  types: { typeKey, typeName, cardinality, assigned: AssignedPolicy[], shadowed: Shadowed[], excluded: Shadowed[] }[] }
AssignedPolicy     = { policyId, policyName, source: { type: "rule" | "manual", rule: { ruleId, version, name, kind, priority }, trace } | { type: "default" } }
Shadowed           = { policyId, policyName, rule, effect, reason }
affected           = { employeeId, changes: ({ change: "added" | "removed", segment } | { change: "updated", before, after })[] }[]
```

## Algorithms
- **Rules in force on d:** per rule, the version with the greatest `validFrom <= d` (tie: highest version); drop `retired`.
- **Change points for employee E:** E's start/end and attribute `valid_from`s; start/end/attribute dates of anyone who ever reported to E; E's group membership bounds; every rule version's `valid_from`; `start + n` and `start + n+1` months/years for every tenure value in any condition.
- **Timeline:** resolve at each change point in order; open a segment when a (type, policy) appears, close it when it disappears. Cost: O(change points × rules).
- **Diff:** match segments on (type, policy, from); same start but new end = `updated`.
- **Back-dated attribute edits:** the change is carried into later versions for fields those versions didn't change themselves (a department change today survives next month's relocation).
