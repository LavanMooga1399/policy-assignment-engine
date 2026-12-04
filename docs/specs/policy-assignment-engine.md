## Spec: Policy assignment engine (prototype)

1. **Goal** — Given employees, groups, policy types and assignment rules, compute which policies apply to each employee on any date, explain why, and keep a stored assignment timeline correct when inputs change. This is the core of the take-home (tasks 1–3); task 2 (resolve) is the must-have.

2. **Inputs**
   - *Employees* with effective-dated attribute versions: `department`, `title`, `employmentType` (`full_time` | `part_time` | `contractor`), `payType` (`salaried` | `hourly`), `country`, `state`, `managerId`, plus `startDate` (fixed). Derived at resolve time: `tenureYears`, `tenureMonths`, `directReports`, `isManager`.
   - *Groups*: static, with effective-dated memberships (`employeeId`, `from`, `to`).
   - *Policy types*: `key`, `name`, `cardinality` (`one` | `many`), optional `defaultPolicyId`.
   - *Policies*: `id`, `typeKey`, `name`.
   - *Rules* (append-only versions): `policyId`, `effect` (`include` | `exclude`), `kind` (`rule` | `manual`), `priority` (int, higher wins), condition tree (`all` / `any` / `not` / attribute predicate / `inGroup` / `employeeIds`), `effectiveFrom`, `effectiveTo`.
   - Requests: `employeeIds[]` (1–500) + `asOf` date; attribute change + effective date; rule create/edit/delete + effective date.

3. **Outputs**
   - `resolve`: per employee, per policy type: assigned policies, each with the winning rule (id, version, name), the condition trace, and the candidates it beat (shadowed) and why; plus `issues` (e.g. required type with no match).
   - `timeline`: per employee, half-open segments `[from, to)` of resolved assignments, merged where unchanged.
   - `reconcile`: diff of stored vs. recomputed timeline, written as audit events (`assignment.started`, `assignment.ended`).
   - `preview`: the same diff for a hypothetical attribute or rule change, without committing.
   - Audit log of every rule change, attribute change and assignment change, queryable per employee.

4. **Edge Cases**
   - Two rules for a cardinality-`one` type match with equal priority → tie broken by specificity, then rule id; loser is reported as shadowed, never both returned.
   - No rule matches a type that has a default → the default policy is assigned with reason `default`; no default → the type is omitted, with an issue listed if the type is required.
   - `exclude` rule and `include` rule match the same policy → the higher-precedence one wins (manual include beats rule exclude; rule exclude at higher priority beats rule include).
   - Employee not started yet / `asOf` before `startDate` → no attributes for that date → `404`-style "not employed on date" result, not a crash.
   - Future-dated changes (relocation next month, tenure crossing in 3 months, rule effective next quarter) → appear in the timeline at the right date with no scheduled job needed.
   - Rule references an unknown group or policy, uses a wrong value type (e.g. text for tenure), or is manual without an explicit id list → rejected at validation time (400). (A rule's type comes from its policy, so a type mismatch cannot occur.)
   - Unknown employee id in a batch → reported per id; other ids still resolve.
   - Invalid dates or oversized batches → 400 with zod error details.
   - Reconcile run twice with no changes → no new events (idempotent).

5. **Definition of Done**
   - `npm start` serves the API with seeded sample data; `npm run demo` runs the end-to-end scenario.
   - All edge cases above covered by tests in `test/`; `npm test` and `npm run typecheck` pass.
   - README documents run steps, endpoints and design links; HLD, LLD and diagram exist in `docs/design/` within 5 pages.

6. **Constraints**
   - TypeScript + Hono (required stack). No database server: in-memory store behind a repository interface; the PostgreSQL schema is a design deliverable.
   - Domain logic pure and clock-free; deterministic ordering everywhere (sort by id, never rely on Map/insertion order for results).
   - No new dependencies beyond hono, @hono/node-server, zod, vitest, tsx, typescript.

### Changes after build
- Rules are retired with `POST /rules/:id/retire { effectiveFrom }`, which writes a `retired` version, rather than with an `effectiveTo` on each version.
- Every write endpoint has a `/preview` twin that runs the same command on a copy of the data.
- A back-dated attribute change is carried into later versions for fields those versions did not change themselves.
- No scheduled job is needed: tenure anniversaries are change points in the timeline.
