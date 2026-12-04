import type { EmployeeAttributes } from "../api";
import { COUNTRY_LABEL, EMPLOYMENT_LABEL, PAY_LABEL } from "../format";
import { useApp } from "../hooks";
import { Field } from "./ui";

/** Shared attribute form for new hires and edits. Dropdowns wherever the value set is known. */
export function AttributeFields({ value, onChange, selfId }: { value: EmployeeAttributes; onChange: (v: EmployeeAttributes) => void; selfId?: string }) {
  const { meta } = useApp();
  const set = <K extends keyof EmployeeAttributes>(k: K, v: EmployeeAttributes[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="form-grid">
      <Field label="Job title">
        <input value={value.title} onChange={(e) => set("title", e.target.value)} />
      </Field>
      <Field label="Department">
        <input list="departments" value={value.department} onChange={(e) => set("department", e.target.value)} />
        <datalist id="departments">
          {meta.departments.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </Field>
      <Field label="Country">
        <select value={value.country} onChange={(e) => onChange({ ...value, country: e.target.value, state: e.target.value === "US" ? value.state : null })}>
          {Object.entries(COUNTRY_LABEL).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="State / region" hint={value.country === "US" ? "Two-letter code, e.g. CA" : "Optional outside the US"}>
        <input value={value.state ?? ""} maxLength={10} onChange={(e) => set("state", e.target.value.toUpperCase() || null)} />
      </Field>
      <Field label="Employment type">
        <select value={value.employmentType} onChange={(e) => set("employmentType", e.target.value as EmployeeAttributes["employmentType"])}>
          {meta.employmentTypes.map((t) => (
            <option key={t} value={t}>
              {EMPLOYMENT_LABEL[t] ?? t}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Pay type">
        <select value={value.payType} onChange={(e) => set("payType", e.target.value as EmployeeAttributes["payType"])}>
          {meta.payTypes.map((t) => (
            <option key={t} value={t}>
              {PAY_LABEL[t] ?? t}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Manager">
        <select value={value.managerId ?? ""} onChange={(e) => set("managerId", e.target.value || null)}>
          <option value="">No manager</option>
          {meta.employees
            .filter((e) => e.id !== selfId)
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
        </select>
      </Field>
    </div>
  );
}
