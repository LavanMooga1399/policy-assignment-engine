## Spec: Initial admin setup + group management (brief-coverage pass)

1. **Goal** — Close the gaps found when auditing against the brief: admins can do the *initial setup* (policy types, policies) and manage *groups* from the UI, and the sample data covers every policy example in the brief.

2. **Inputs**
   - `POST /policy-types` `{ key, name, cardinality, required?, defaultPolicy?: { id, name } | null }`
   - `POST /policies` `{ id, typeKey, name }`, `POST /groups` `{ id, name }`
   - Existing membership commands (`/groups/:id/members`, `…/end`), each with `/preview`.

3. **Outputs**
   - Audit events `policy_type.created`, `policy.created`, `group.created`; affected employees reconciled (a new type with a default or `required` touches everyone; a new policy or group touches no one).
   - UI: Policies page with a 3-step setup guide, "New policy type" and "+ Policy" drawers; a Groups page (cards, members, "used by" rules, add/end membership with impact preview).
   - Seed: work schedule and health plan types; shift policy limited to hourly US W-2 employees.

4. **Edge Cases**
   - Default policy on an "any number" type → 400.
   - Duplicate type, policy or group id → 409.
   - Policy for an unknown type → 404.
   - Required type with no default → every employee shows a "missing required policy" issue until a rule assigns one.
   - Adding a member before the employee starts → assignments begin at the later of the two dates.

5. **Definition of Done** — tests in `test/setup.test.ts`; both type checks pass; screens work without console errors; README coverage table, HLD (modelling decisions) and LLD (endpoints, audit types) updated; design docs ≤ 5 pages.

6. **Constraints** — no new dependencies; conflict order unchanged; defaults are fixed at type creation (change them from a date with a low-priority `always` rule).
