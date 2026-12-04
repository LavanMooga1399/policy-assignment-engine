## Spec: Production-readiness upgrade (backend hardening + admin app)

1. **Goal** — Make the prototype feel and behave like a production HR admin tool: a multi-screen admin app non-engineers can use end to end, and a backend that handles concurrent admins, scale and downstream consumers safely. Storage stays in memory (decision: keep in-memory).

2. **Inputs**
   - Admin actions from the new UI: create/edit/retire rules via a condition builder, onboard employees, edit employee details, browse policies, audit and upcoming changes.
   - API clients: `Idempotency-Key` header on writes; `expectedVersion` on rule and employee edits; cursors for lists.

3. **Outputs**
   - Backend: optimistic concurrency (409 on stale `expectedVersion`), idempotent writes, request ids + structured JSON logs, paginated/filterable lists, current-rule view with match counts, "who holds policy P on date D", overview (stats, upcoming changes, issues), assignment change feed for downstream (`/events?after=`), rule-edit warnings (ties), rule impact limited to employees the rule could ever match.
   - Frontend (React + Vite, built by `npm start`): Overview, Employees (search, new-hire flow with live preview), Employee detail (policies + Why drawer, visual timeline, history, edit drawer with live impact preview and stale-edit handling), Rules (grouped by type, plain-language conditions, condition builder, impact preview, version history, retire), Policies (holders per policy), Audit log (filters, cause links, load more).

4. **Edge Cases**
   - Two admins edit the same rule/employee → second save gets 409 with the current version; UI says "changed by someone else, reload".
   - Retried POST with the same `Idempotency-Key` → same response, no duplicate audit events; same key with a different body → 409.
   - Rule edit that cannot affect an employee (condition never matches them on/after the effective date) → that employee is not reconciled.
   - Existing rule with nested conditions the builder can't show → editor falls back to an advanced JSON editor, never silently drops clauses.
   - Preview request fails validation → UI shows the server message inline; Save stays disabled.
   - Empty lists / unknown ids / not-employed dates → explicit empty or not-found states in UI.

5. **Definition of Done**
   - `npm start` builds the UI and serves it; every screen works on the sample data without console errors.
   - New backend behaviour covered by tests; all tests and both type checks (server, web) pass.
   - README, HLD and LLD updated; demo script still runs.

6. **Constraints**
   - In-memory storage; no database server.
   - New dependencies limited to react, react-dom, vite, @vitejs/plugin-react and their type packages.
   - Domain core stays pure; conflict order unchanged.
