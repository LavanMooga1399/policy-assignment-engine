# High-level design

## The idea in one paragraph
Every assignment feature (pay schedule, time off, apps, trainings, manager) is the same shape: **a rule** says "employees matching *condition* get *policy*", **a policy type** says how many policies of that kind an employee may hold, and **a resolver** turns rules + an employee's facts *on a date* into assignments. Because every input is effective-dated (employee attributes, group memberships, rule versions, tenure anniversaries), the result for an employee is a step function over time. We compute that step function exactly — the **assignment timeline** — store it, and keep it correct by recomputing it whenever an input changes. Reads hit the stored timeline; "why?" questions re-run the pure resolver on that date.

## Concepts
| Concept | What it is | Example |
|---|---|---|
| Policy type | A slot with a cardinality (`one` / `many`), optional default | `pay_schedule` (one, default bi-weekly), `app_access` (many) |
| Policy | A concrete option within a type | "Monthly", "GitHub" |
| Rule | `condition → include/exclude policy`, with `priority` and `kind` (`rule` / `manual`); append-only versions with `validFrom` | "Non-US employees are paid monthly" |
| Condition | JSON tree: `all` / `any` / `not` / attribute predicate / `inGroup` / `employeeIds` | `{ attr: "tenureYears", op: "gte", value: 2 }` |
| Context | The employee's facts on a date: stored attributes + derived `tenureYears`, `tenureMonths`, `directReports`, `isManager`, group ids | |
| Assignment segment | `(employee, type, policy, [from, to))` | Bob · sick_ca · 2025-02-10 → 2027-01-01 |

All six rule families from the brief map onto this one model: employment type, location and department are attribute predicates; tenure is a derived attribute; org chart is `isManager` / `directReports` / `managerId`; groups are `inGroup`; manual overrides are `kind: manual` rules on `employeeIds`.

## Conflict resolution (deterministic and explainable)
Matching rules are sorted by one total order: **manual > rule → higher priority → more specific condition (more predicates) → lower rule id**. Then, per type:
1. For each policy, the top matching rule decides **include vs exclude** (so "contractors don't get Google Workspace" at priority 10 beats "everyone gets it" at 0, and a manual include beats both).
2. Cardinality `one` keeps the top included policy; `many` keeps all of them.
3. Nothing included → the type's default, unless it was excluded. Required types with nothing assigned produce an *issue*.

Every loser is kept as `shadowed` with a sentence built from the same comparison ("lost: higher priority (50 > 20)"), so the explanation can never disagree with the decision. The id tie-break means results never depend on load order.

## Components
See `ARCHITECTURE.md` for the diagram.
- **Admin app (React)** — overview, employees + new-hire preview, employee profile (policies + Why?, timeline, history, edit with impact preview), rule builder with impact preview, policy holders, audit log.
- **Admin API (Hono)** — rule, employee and group commands, each with a `/preview` twin; resolve / explain / timeline / audit / change-feed reads. Middleware adds request ids, JSON logs and idempotent retries.
- **Domain core (pure)** — condition evaluator, resolver, change-point finder, timeline builder, timeline diff. No I/O, no clock: trivially testable and reusable in a worker, the API, or a batch job.
- **Command service** — validates and applies a change, works out *who could be affected*, writes the audit event, triggers reconcile.
- **Reconciler** — for each affected employee: rebuild timeline → diff with stored → save → one audit event per change (linked to the cause) → outbox event for downstream systems.
- **Stores** — rules, employees, groups (source of truth, versioned); assignment segments (materialized, rebuildable); audit log (append-only).

## How a change flows
1. Admin edits something (e.g. Bob moves CA → NY effective 2027-01-01). The UI first calls `…/preview`: the same command runs on a copy of the data and returns the exact diff. Nothing is saved.
2. On save, the command service appends a new attribute version and an audit event (`#115 Changed state…`).
3. It computes the affected set: Bob, plus his old and new managers (their `directReports` may change). For a rule edit, only employees that some version of the rule could match on or after the effective date (checked at their change points, without rebuilding timelines). For group edits, the member.
4. The reconciler rebuilds each affected timeline and diffs it: *CA Meal Break now ends 2027-01-01; Sick-CA ends 2027-01-01; Sick-Standard added from 2027-01-01*. Each change is audited with `causeSeq = 115` and (in production) published to an outbox for payroll / IT / LMS.

**Why no nightly job for tenure?** Change points include every date a tenure threshold in any rule is crossed (`startDate + threshold`). The timeline already contains Bob's switch to Vacation Plus on 2027-02-10. Future-dated relocations and rule versions work the same way. Downstream systems that need to act *on the day* subscribe to segment start/end dates (a cheap "segments starting today" query).

## Safe under real use
- **Two admins, one rule:** edits carry `expectedVersion`; a stale edit gets 409 `stale_version` and the UI asks to reload instead of overwriting.
- **Retries:** writes accept `Idempotency-Key`; a retried request returns the first response and writes nothing twice.
- **Ties:** saving a rule that ties on priority with another rule for a one-per-employee type returns a warning shown before Save.
- **Downstream:** `GET /events?after=<cursor>` is the change feed (outbox) for payroll, IT and LMS: every assignment change, in order.

## Correctness over time
- **Single source of truth:** rules + facts. Segments are a cache that can always be rebuilt; `POST /reconcile` repairs drift and is idempotent (a second run emits nothing).
- **Exactness:** between two change points nothing an evaluation reads can change, so resolving once per change point is exact, not sampled.
- **History is preserved:** rule versions are append-only and selected by `validFrom`; explaining 2026-12-31 uses v1 even after v2 is written.
- **Preview = commit:** both run the same command code; a test asserts they produce identical diffs.

## Auditability: "why does X have Y as of Z?"
`GET /employees/X/assignments/Y/explain?asOf=Z` replays the resolver on Z and returns: the winning rule and version, the full condition trace with actual values (`✓ tenureYears gte 2 (actual: 3)`), every shadowed or excluded rule with the reason, and the rule's version history. `GET /audit?employeeId=X` gives *when and by whom* each change happened, with assignment changes linked to their cause.

## Admin experience
- **Setup:** start from templates per type (one default per type, e.g. "US bi-weekly"), then add rules in a sentence builder (`[Employees] where [state] [is] [CA] get [CA Meal Break]`). The engine's JSON condition is what the builder produces.
- **Onboarding:** the new-hire form calls `POST /employees/preview` and shows the policies the person will get, including future steps ("Vacation Plus from 2029-02-01").
- **Editing an attribute or rule:** always show the impact preview ("3 employees change; Dan loses Vacation Plus on 2027-01-01") before Save. Rule saves with large impact require a confirmation.
- **Every policy has a "Why?"** in the employee page, in plain language, with the condition checklist.

## Scale and tradeoffs
- Reads (`what does X have today?`, `who has policy P?`) dominate and hit indexed segments. Writes are rare but fan out: a rule edit can touch a whole company. Reconcile is per-employee and independent, so it shards trivially by `(company, employee)` across queue workers.
- **Rule-change fan-out:** a rule edit only reconciles employees that any version of the rule can match on or after the effective date; everyone else is skipped. Direct-report counts come from a manager index, not a company scan.
- **Why not a rules engine / graph DB?** Conditions are small boolean trees over a few dozen attributes; a 100-line evaluator is easier to explain, test and keep deterministic. Assignment data is relational (employee × policy × date range) and needs range queries, so PostgreSQL with `daterange` + exclusion constraints fits.
- **Why materialize at all instead of resolving on read?** Downstream systems need "who has P" and change events; computing on read cannot emit events or answer reverse queries efficiently. We still resolve on read for explanations.
- **Known limits of the prototype:** in-memory store (resets on restart, idempotency keys never expire); reconcile runs in the request rather than on queue workers; full-timeline rebuild rather than from the earliest changed date; single company; no authentication.
