# Policy Assignment Engine

**Candidate:** Lavan Mooga

Define who gets which policy (pay schedules, time off, apps, trainings, benefits…), resolve every employee's policies on any date with deterministic conflict handling, explain *why*, and keep assignments correct as people, groups and rules change.

- **Demo video:** [docs/demo/policy-assignment-engine-demo.mp4](docs/demo/policy-assignment-engine-demo.mp4) (4½ min, narrated; [chapters and how it was made](docs/demo/README.md))
- **Development recording:** _[link]_

## Run it
Requires Node 20.19+.
```bash
npm install
npm start          # builds the admin app, then serves app + API on http://localhost:3000 (PORT to change)
```
Other commands:
```bash
npm run demo       # scripted end-to-end walkthrough on the sample data (prints to the terminal)
npm test           # 61 tests: resolver, dates, timeline/reconcile, API, setup, concurrency, idempotency
npm run typecheck  # server + web
npm run dev        # API with reload; pair with `npm run dev:web` for the UI on :5173
```

## The admin app
| Screen | What an admin does there |
|---|---|
| **Overview** | Headcount, active rules, upcoming assignment changes (e.g. tenure upgrades), new starters, employees missing a required policy |
| **Employees** | Search and filter; **New hire** shows the policies the person will get on day one and later, before you add them |
| **Employee profile** | Policies with a **Why?** drawer (winning rule, condition checklist, rules that lost and why); visual **timeline** with scheduled changes; **history**; **Edit details** with an effective date and a live impact preview |
| **Assignment rules** | Rules grouped by policy type in plain language, with priority, match count and status. The editor has a visual condition builder, live "who is affected" preview, tie warnings, version history and **Retire** |
| **Policies** | Initial setup in 3 steps: **New policy type** (one per employee / any number, default, required), **+ Policy** to add options, then rules. Shows every policy with its holder count; click for the list of holders |
| **Groups** | Hand-picked sets (Executives, On-call): create a group, add or end a membership from a date, with the impact preview; shows which rules use each group |
| **Audit log** | Every change, filterable, with assignment changes linked to their cause |

A global **As of** date in the top bar shows the whole app as of any past or future date.

Try it:
```bash
curl -s localhost:3000/api/resolve -H 'content-type: application/json' \
  -d '{"employeeIds":["e_bob","e_heidi"],"asOf":"2026-12-04"}'
curl -s 'localhost:3000/api/employees/e_heidi/assignments/time_off_vacation/explain?asOf=2026-12-04'
curl -s localhost:3000/api/employees/e_bob/attributes/preview -X POST -H 'content-type: application/json' \
  -d '{"effectiveFrom":"2027-01-01","changes":{"state":"NY"}}'
```

## Requirements coverage
| Brief asks for | Where it is |
|---|---|
| **Define:** attribute-based rules (employment type, W-2…) | `employmentType` predicates, e.g. *Hourly US W-2 employees get the shift policy*; condition DSL in `src/domain/types.ts` |
| location-based | `country` / `state` predicates: CA meal break and sick leave, UK/India holidays and health plans |
| tenure-based | derived `tenureYears` / `tenureMonths`: Vacation Plus at 2 years, 401k 6% at 5 years |
| department-based | `department` predicates: GitHub for Engineering, support rotating shifts |
| org-chart-based | `isManager`, `directReports`, `managerId`: manager training |
| manual | `kind: "manual"` rules on `employeeIds` (Frank's monthly pay); plus groups (`inGroup`) and `exclude` rules |
| **Resolve:** any set of employees, any date | `POST /api/resolve`, `src/domain/resolver.ts`; As-of date across the whole app |
| cardinality (one vs many) | per policy type; one-per-employee types never return two (tested) |
| deterministic conflicts | fixed order: manual > rule → priority → specificity → rule id; losers shown as *shadowed* with the reason |
| **Reconcile:** attribute change (relocation, department) | `PATCH /employees/:id/attributes` → timeline rebuild + diff (`src/services/engine.ts`) |
| tenure threshold | tenure dates are change points, so the timeline already holds the switch; no nightly job |
| rule edited | append-only rule versions; only employees the rule could match are reconciled |
| group membership changes | `POST /groups/:id/members`, `…/end`, effective-dated |
| Policy examples (time off per category, pay, work schedule, shift, holidays, benefits, apps, trainings, manager) | 11 policy types in `src/store/seed.ts`; manager is an attribute (see HLD, *Modelling decisions*) |
| UX: initial admin setup | Policies page steps 1–3 + Groups page |
| UX: onboarding makes policies clear | New hire drawer previews day-one and future policies with reasons |
| UX: attribute change shows downstream impact | every edit drawer previews the exact diff before Save |
| Auditability: "why does X have Y as of Z?" + tracked changes | `GET /employees/X/assignments/Y/explain?asOf=Z`, **Why?** drawer; `/audit` with cause links |
| Architecture, HLD, LLD (schema + API), diagram | `docs/design/` |
| TypeScript + Hono, one command, sample data | `npm start`; `src/store/seed.ts` |

Beyond the brief: optimistic concurrency (`expectedVersion` → 409), `Idempotency-Key` on writes, request ids + JSON logs, paginated lists, a change feed for downstream systems (`/api/events`).

## Design
Within the 5-page limit:
- [High-level design](docs/design/HLD.md): model, conflict order, components, change flow, tradeoffs
- [Low-level design](docs/design/LLD.md): PostgreSQL schema, API endpoints, algorithms
- [Architecture diagram](docs/design/ARCHITECTURE.md)

## Sample data
One company, 10 employees, 11 policy types, 25 rules (`src/store/seed.ts`). Good people to look at:
- **Bob** (`e_bob`): crosses 2 years on 2027-02-10, so the timeline already switches him to Vacation Plus. He's in the on-call group, so he gets PagerDuty. Try relocating him CA → NY.
- **Heidi** (`e_heidi`): CEO. The Executive vacation rule (priority 50) beats tenure (20); the explanation says so.
- **Frank** (`e_frank`): contractor with a manual monthly-pay override; Google Workspace is excluded for him.
- **Erin** (`e_erin`, India) and **Ivan** (`e_ivan`, UK): monthly pay and local holiday calendars.
- **Judy** (`e_judy`): starts 2027-01-04, so she is `not_employed` before then.

## Project layout
```
src/domain/    pure logic: dates, context, conditions, resolver, timeline (no I/O, no clock)
src/services/  commands, reconcile, preview, explanations, validation
src/store/     in-memory repository (same operations as the Postgres design) + seed data
src/api/       Hono routes, zod schemas, middleware (request log, idempotency)
web/           admin app (React + Vite), built into web/dist
test/          vitest suites
docs/design/   HLD, LLD, architecture
docs/specs/    feature spec
docs/demo/     demo video and the scripts that generate it
```
`.claude/` and `docs/agent/` contain the AI-assistant setup (CLAUDE.md and playbooks) used during development.

## Prototype shortcuts (deliberate)
In-memory store instead of Postgres (data resets on restart), reconciliation inside the request instead of a queue, full timeline rebuild per affected employee, single tenant, no login (the actor comes from a header). Each one is addressed in the HLD.
