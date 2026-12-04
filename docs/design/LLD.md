# Low-level design

## Database schema (PostgreSQL)
Every table carries `company_id` (tenant) and is partitioned/indexed by it. Ranges are half-open `daterange`s.

```sql
create table employees (
  company_id   uuid not null,
  id           text not null,
  name         text not null,
  employment   daterange not null,                 -- [start_date, end_date)
  primary key (company_id, id)
);

-- Effective-dated attributes. One row per version; valid until the next version's valid_from.
create table employee_attribute_versions (
  company_id   uuid not null,
  employee_id  text not null,
  version      int  not null,
  valid_from   date not null,
  attributes   jsonb not null,                     -- department, title, employmentType, payType, country, state, managerId
  recorded_at  timestamptz not null default now(),
  recorded_by  text not null,
  primary key (company_id, employee_id, version),
  foreign key (company_id, employee_id) references employees
);
create index on employee_attribute_versions (company_id, employee_id, valid_from);
create index on employee_attribute_versions (company_id, ((attributes->>'managerId')));   -- direct reports

create table groups (company_id uuid, id text, name text not null, primary key (company_id, id));
create table group_memberships (
  company_id uuid not null, group_id text not null, employee_id text not null,
  period daterange not null,
  exclude using gist (company_id with =, group_id with =, employee_id with =, period with &&)  -- no overlaps
);

create table policy_types (
  company_id uuid, key text, name text not null,
  cardinality text not null check (cardinality in ('one','many')),
  default_policy_id text, required boolean not null default false,
  primary key (company_id, key)
);
create table policies (
  company_id uuid, id text, type_key text not null, name text not null,
  primary key (company_id, id), foreign key (company_id, type_key) references policy_types
);

-- Append-only rule versions. Active version on date d = latest valid_from <= d (then highest version).
create table rule_versions (
  company_id  uuid not null,
  rule_id     text not null,
  version     int  not null,
  status      text not null check (status in ('active','retired')),
  name        text not null,
  description text not null default '',
  policy_id   text not null,
  kind        text not null check (kind in ('rule','manual')),
  effect      text not null check (effect in ('include','exclude')),
  priority    int  not null,
  condition   jsonb not null,
  valid_from  date not null,
  recorded_at timestamptz not null default now(),
  recorded_by text not null,
  primary key (company_id, rule_id, version),
  foreign key (company_id, policy_id) references policies
);

-- Materialized timeline (rebuildable cache of resolution).
create table assignment_segments (
  company_id  uuid not null,
  employee_id text not null,
  type_key    text not null,
  policy_id   text not null,
  period      daterange not null,
  computed_at timestamptz not null default now(),
  exclude using gist (company_id with =, employee_id with =, type_key with =, policy_id with =, period with &&)
);
create index on assignment_segments using gist (company_id, policy_id, period);    -- who has P on d?
create index on assignment_segments using gist (company_id, employee_id, period);  -- what does X have on d?
-- Cardinality 'one' is enforced by the resolver; a deferred trigger can double-check no two
-- segments of a 'one' type overlap for the same employee.

create table audit_events (
  company_id uuid not null,
  seq        bigserial,
  at         timestamptz not null default now(),
  actor      text not null,
  type       text not null,
  employee_id text, rule_id text, group_id text,
  cause_seq  bigint,                                -- assignment events point at their cause
  message    text not null,
  data       jsonb not null,
  primary key (company_id, seq)
);
create index on audit_events (company_id, employee_id, seq desc);
create index on audit_events (company_id, rule_id, seq desc);

create table idempotency_keys (company_id uuid, key text, method text, path text, body_hash text not null,
  status int not null, response jsonb not null, created_at timestamptz default now(),
  primary key (company_id, method, path, key));   -- purged after 24h

create table outbox (id bigserial primary key, company_id uuid, topic text, payload jsonb, created_at timestamptz default now(), published_at timestamptz);
```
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
