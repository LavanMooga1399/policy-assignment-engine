# High-level design

## The idea in one paragraph
Every assignment feature is the same shape: **a rule** says "employees matching *condition* get *policy*", **a policy type** says how many policies of that kind an employee may hold, and **a resolver** turns rules + an employee's facts *on a date* into assignments. Every input is effective-dated, so each employee's result is a step function over time. We compute it exactly (the **assignment timeline**), store it, and recompute it when an input changes. Reads hit the stored timeline; "why?" re-runs the pure resolver on that date.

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

**Modelling decisions**
- **Time off per category** = one `one`-cardinality type per category (`vacation`, `sick_leave`, …), so each category has its own default and conflicts never cross categories.
- **Manager is an input attribute (`managerId`), not an assigned policy.** Org-chart rules read it (`directReports`, `isManager`); deriving it from rules would make resolution depend on its own output (a cycle). It is still versioned, audited and shown on the profile.
- **Defaults are fixed when a type is created.** To change "who gets what by default" from a date, add a low-priority `always` rule effective from that date: history before it is unchanged and explainable.

## Conflict resolution (deterministic and explainable)
Matching rules are sorted by one total order: **manual > rule → higher priority → more specific condition (more predicates) → lower rule id**. Then, per type:
1. For each policy, the top matching rule decides **include vs exclude** (so "contractors don't get Google Workspace" at priority 10 beats "everyone gets it" at 0, and a manual include beats both).
2. Cardinality `one` keeps the top included policy; `many` keeps all of them.
3. Nothing included → the type's default, unless it was excluded. Required types with nothing assigned produce an *issue*.

Every loser is kept as `shadowed` with a sentence built from the same comparison ("lost: higher priority (50 > 20)"), so the explanation can never disagree with the decision. The id tie-break means results never depend on load order.

## Components
See `ARCHITECTURE.md` for the diagram.
- **Admin app (React)** — overview, employees + new-hire preview, employee profile (policies + Why?, timeline, history, edit with impact preview), rule builder, policy setup + holders, groups, audit log. Every change goes through one preview-then-save drawer.
- **Admin API (Hono)** — setup (policy types, policies, groups), rule, employee and membership commands, each with a `/preview` twin; resolve / explain / timeline / audit / change-feed reads. Middleware adds request ids, JSON logs and idempotent retries.
- **Domain core (pure, no I/O or clock)** — condition evaluator, resolver, change points, timeline builder, diff.
- **Command service** — validates and applies a change, finds *who could be affected*, audits it, triggers reconcile.
- **Reconciler** — per affected employee: rebuild timeline → diff → save → audit each change (linked to its cause) → outbox.
- **Stores** — versioned source of truth (rules, employees, groups); rebuildable assignment segments; append-only audit log.

## How a change flows
1. Admin edits something (e.g. Bob moves CA → NY effective 2027-01-01). The UI first calls `…/preview`: the same command runs on a copy of the data and returns the exact diff. Nothing is saved.
2. On save, the command service appends a new attribute version and an audit event (`#115 Changed state…`).
3. It computes the affected set: Bob plus his old and new managers (`directReports` may change); for a rule edit, only employees the rule could match on or after the effective date; for a group edit, the member.
4. The reconciler rebuilds each affected timeline and diffs it: *CA Meal Break now ends 2027-01-01; Sick-CA ends 2027-01-01; Sick-Standard added from 2027-01-01*. Each change is audited with `causeSeq = 115` and (in production) published to an outbox for payroll / IT / LMS.

**Why no nightly job for tenure?** Change points include every date a tenure threshold in any rule is crossed (`startDate + threshold`). The timeline already contains Bob's switch to Vacation Plus on 2027-02-10. Future-dated relocations and rule versions work the same way; downstream systems act on segment start dates.

## Correctness and safety
- **Single source of truth** is rules + facts; segments are a rebuildable cache. `POST /reconcile` repairs drift and is idempotent.
- **Exact, not sampled:** nothing an evaluation reads changes between two change points.
- **History is preserved:** rule and attribute versions are append-only; explaining 2026-12-31 uses the rule version in force then.
- **Preview = commit:** both run the same command code on the real data vs a copy (asserted by a test).
- **Concurrent admins** send `expectedVersion` (stale → 409); **retries** send `Idempotency-Key` (no double writes); **ties** on one-per-employee types warn before Save.
- **Downstream** systems read `GET /events?after=<cursor>`, the ordered change feed (outbox).

## Auditability: "why does X have Y as of Z?"
`GET /employees/X/assignments/Y/explain?asOf=Z` replays the resolver on Z and returns: the winning rule and version, the full condition trace with actual values (`✓ tenureYears gte 2 (actual: 3)`), every shadowed or excluded rule with the reason, and the rule's version history. `GET /audit?employeeId=X` gives *when and by whom* each change happened, with assignment changes linked to their cause.

## Admin experience
- **Initial setup (3 steps on the Policies page):** ① create a policy type ("one per employee" / "any number", optional default, required?), ② add its policies, ③ write rules in a sentence builder (`Employees where [State] [is] [CA] get [CA Meal Break]`). Groups (Executives, On-call) are managed on their own page. Each step previews who is affected before saving.
- **Onboarding:** the new-hire form shows the policies the person will get, with the reason for each and future steps ("Vacation Plus from 2029-02-01").
- **Attribute, rule or membership change:** the drawer shows the downstream impact before Save ("Bob: loses CA Meal Break from Jan 1, 2027; gets Sick – Standard"), plus tie warnings.
- **Every policy has a "Why?"** in plain language, with the condition checklist and what it beat.

## Scale and tradeoffs
- Reads dominate and hit indexed segments. Writes are rare but fan out; reconcile is per employee and independent, so it shards by `(company, employee)` across queue workers. A rule edit only reconciles employees the rule could ever match.
- **Why not a rules engine or graph DB?** Conditions are small boolean trees; a ~100-line evaluator is easier to explain, test and keep deterministic. Assignments are relational (employee × policy × date range), so PostgreSQL `daterange` + exclusion constraints fit.
- **Why materialize?** Downstream needs "who has P" and change events, which resolve-on-read can't give cheaply. Explanations still resolve on read.
- **Prototype limits:** in-memory store, reconcile runs in the request (not on workers), full-timeline rebuild, single company, no auth.
