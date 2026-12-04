/**
 * End-to-end walkthrough on the sample data, through the real HTTP routes (in-process).
 * Run: npm run demo
 */
import { buildApp } from "../src/app.js";

const TODAY = "2026-12-04";
const { app } = buildApp({ clock: { now: () => `${TODAY}T10:00:00.000Z` } });

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { "content-type": "application/json", "x-actor": "maria@acme (People Ops)" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json();
}

const step = (title: string) => console.log(`\n\x1b[1m━━ ${title}\x1b[0m`);
type Res = { employeeId: string; types: { typeName: string; assigned: { policyName: string }[] }[] };
const table = (r: Res) => {
  for (const t of r.types) console.log(`  ${t.typeName.padEnd(20)} ${t.assigned.map((a) => a.policyName).join(", ") || "—"}`);
};
type Change = { change: string; segment?: Seg; before?: Seg; after?: Seg };
type Seg = { typeKey: string; policyId: string; from: string; to: string | null };
const changes = (affected: { employeeId: string; changes: Change[] }[]) => {
  for (const a of affected) {
    for (const c of a.changes) {
      const s = (c.after ?? c.segment)!;
      const extra = c.change === "updated" ? ` (was ${c.before!.from} → ${c.before!.to ?? "open"})` : "";
      console.log(`  ${a.employeeId.padEnd(8)} ${c.change.padEnd(8)} ${s.policyId.padEnd(18)} ${s.from} → ${s.to ?? "open"}${extra}`);
    }
  }
};

step(`1. Resolve: Bob's policies today (${TODAY})`);
const { results } = await call("POST", "/resolve", { employeeIds: ["e_bob"], asOf: TODAY });
table(results[0]);

step("2. Explain a conflict: why does Heidi (CEO, 9 years) get Executive vacation, not Vacation Plus?");
for (const l of (await call("GET", `/employees/e_heidi/assignments/time_off_vacation/explain?asOf=${TODAY}`)).summary) console.log(`  ${l}`);

step("3. Explain a manual override and an exclusion: Frank the contractor");
for (const l of (await call("GET", `/employees/e_frank/assignments/pay_schedule/explain?asOf=${TODAY}`)).summary) console.log(`  ${l}`);
for (const l of (await call("GET", `/employees/e_frank/assignments/app_access/explain?asOf=${TODAY}`)).summary) console.log(`  ${l}`);

step("4. Tenure crossing is already in the timeline (no cron job): Bob's vacation");
for (const s of (await call("GET", "/employees/e_bob/timeline")).filter((s: Seg) => s.typeKey === "time_off_vacation")) {
  console.log(`  ${s.policyId.padEnd(14)} ${s.from} → ${s.to ?? "open"}`);
}

step("5. Preview: Bob relocates CA → NY on 2027-01-01 (nothing saved yet)");
const move = { effectiveFrom: "2027-01-01", expectedVersion: 1, changes: { state: "NY" } };
changes((await call("POST", "/employees/e_bob/attributes/preview", move)).affected);

step("6. Commit the relocation; the audit log links every assignment change to its cause");
const moved = await call("PATCH", "/employees/e_bob/attributes", move);
console.log(`  cause: #${moved.event.seq} ${moved.event.message}`);
for (const e of (await call("GET", "/audit?employeeId=e_bob&limit=4")).items.reverse()) {
  if (e.causeSeq === moved.event.seq) console.log(`  #${e.seq} ${e.type.padEnd(19)} ${e.message}`);
}

step("7. Onboarding preview: what will a new hire in London get?");
changes(
  (
    await call("POST", "/employees/preview", {
      id: "e_kim", name: "Kim Adeyemi", startDate: "2027-02-01",
      attributes: { department: "Sales", title: "Account Executive", employmentType: "full_time", payType: "salaried", country: "GB", state: null, managerId: "e_carol" },
    })
  ).affected,
);

step("8. Rule edit with impact preview: tenure threshold for Vacation Plus 2 → 3 years from 2027-01-01");
const edit = {
  name: "3+ years tenure get Vacation Plus", policyId: "vac_plus", priority: 20, effectiveFrom: "2027-01-01", expectedVersion: 1,
  condition: { attr: "tenureYears", op: "gte", value: 3 },
};
changes((await call("POST", "/rules/r_vac_tenure/preview", edit)).affected);
await call("PUT", "/rules/r_vac_tenure", edit);

step("9. History stays answerable: why did Ivan have Vacation Plus on 2026-12-31 vs 2027-01-01?");
for (const d of ["2026-12-31", "2027-01-01"]) {
  console.log(`  ${(await call("GET", `/employees/e_ivan/assignments/time_off_vacation/explain?asOf=${d}`)).summary[0]}`);
}

step("10. Validation: a rule pointing at a group that doesn't exist");
console.log(" ", JSON.stringify(await call("POST", "/rules", { id: "r_bad", name: "Bad", policyId: "app_github", effectiveFrom: TODAY, condition: { inGroup: "g_ghost" } })));
console.log();
