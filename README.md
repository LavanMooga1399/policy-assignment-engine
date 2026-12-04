# Policy Assignment Engine

**Candidate:** _[Your name]_

Define who gets which policy (pay schedules, time off, apps, trainings, benefits…), resolve every employee's policies on any date with deterministic conflict handling, explain *why*, and keep assignments correct as people, groups and rules change.

- **Demo video:** _[link]_
- **Development recording:** _[link]_

## Run it
Requires Node 20+.
```bash
npm install
npm start          # API + admin UI on http://localhost:3000 (PORT to change), sample data preloaded
```
Other commands:
```bash
npm run demo       # scripted end-to-end walkthrough on the sample data (prints to the terminal)
npm test           # 41 tests: resolver, dates, timeline/reconcile, API
npm run typecheck
```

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
| Admin experience | `public/index.html` (policies + Why?, timeline, change preview, audit), `/preview` twin on every write |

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
src/api/       Hono routes + zod schemas
public/        admin UI
test/          vitest suites
docs/design/   HLD, LLD, architecture
docs/specs/    feature spec
```
`.claude/` and `docs/agent/` contain the AI-assistant setup (CLAUDE.md and playbooks) used during development.

## Prototype shortcuts (deliberate)
In-memory store instead of Postgres, synchronous in-request reconciliation instead of a queue, full timeline rebuild per affected employee, single tenant. Each one is addressed in the HLD.
