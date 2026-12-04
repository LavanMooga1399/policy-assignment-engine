# Policy Assignment Engine

**Candidate:** _[Your name]_

Define who gets which policy (pay schedules, time off, apps, trainings, benefits…), resolve every employee's policies on any date with deterministic conflict handling, explain *why*, and keep assignments correct as people, groups and rules change.

- **Demo video:** _[link]_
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
npm test           # 55 tests: resolver, dates, timeline/reconcile, API, concurrency, idempotency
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
| **Policies** | Every policy and how many people hold it; click for the list of holders |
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

## What's covered
| Task | Where |
|---|---|
| 1. Define rules (attribute, location, tenure, department, org chart, group, manual, exclude) | Condition DSL `src/domain/types.ts`; rule API with versioning + validation; examples in `src/store/seed.ts` |
| 2. Resolve any set of employees on any date, cardinality + deterministic conflicts | `src/domain/resolver.ts`, `POST /api/resolve` |
| 3. Reconcile on attribute / rule / group changes, incl. future-dated changes and tenure crossings | `src/domain/timeline.ts`, `src/services/engine.ts` |
| Explain + audit ("why does X have Y on Z?") | `/explain` endpoint, `/audit` with cause links |
| Admin experience | React app in `web/` (see above); every write has a `/preview` twin |
| Production behaviour | Optimistic concurrency (`expectedVersion` → 409), `Idempotency-Key` on writes, request ids + JSON logs, paginated lists, change feed for downstream (`/api/events`), rule edits only reconcile employees the rule could match |

## Design
Within the 5-page limit:
- [High-level design](docs/design/HLD.md): model, conflict order, components, change flow, tradeoffs
- [Low-level design](docs/design/LLD.md): PostgreSQL schema, API endpoints, algorithms
- [Architecture diagram](docs/design/ARCHITECTURE.md)

## Sample data
One company, 10 employees, 9 policy types, 21 rules (`src/store/seed.ts`). Good people to look at:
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
```
`.claude/` and `docs/agent/` contain the AI-assistant setup (CLAUDE.md and playbooks) used during development.

## Prototype shortcuts (deliberate)
In-memory store instead of Postgres (data resets on restart), reconciliation inside the request instead of a queue, full timeline rebuild per affected employee, single tenant, no login (the actor comes from a header). Each one is addressed in the HLD.
