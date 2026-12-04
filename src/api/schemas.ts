import { z } from "zod";
import { isISODate } from "../domain/dates.js";
import { ATTRIBUTE_NAMES, EMPLOYMENT_TYPES, OPERATORS, PAY_TYPES, type Condition } from "../domain/types.js";

export const isoDate = z.string().refine(isISODate, "must be a valid date in YYYY-MM-DD format");
const id = z.string().regex(/^[a-z0-9_]{1,64}$/, "lowercase letters, digits and _ only (max 64)");
const scalar = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);

/** Recursive condition DSL. Depth and fan-out are bounded so a rule can't be made arbitrarily expensive. */
export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.strictObject({ always: z.literal(true) }),
    z.strictObject({ all: z.array(conditionSchema).min(1).max(20) }),
    z.strictObject({ any: z.array(conditionSchema).min(1).max(20) }),
    z.strictObject({ not: conditionSchema }),
    z.strictObject({
      attr: z.enum(ATTRIBUTE_NAMES),
      op: z.enum(OPERATORS),
      value: z.union([scalar, z.array(scalar).min(1).max(100)]),
    }),
    z.strictObject({ inGroup: id }),
    z.strictObject({ employeeIds: z.array(id).min(1).max(500) }),
  ]),
) as z.ZodType<Condition>;

export const ruleInputSchema = z.strictObject({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  policyId: id,
  kind: z.enum(["rule", "manual"]).optional(),
  effect: z.enum(["include", "exclude"]).optional(),
  priority: z.number().int().min(-1000).max(1000).optional(),
  condition: conditionSchema,
});

export const createRuleSchema = ruleInputSchema.extend({ id, effectiveFrom: isoDate });
const expectedVersion = z.number().int().min(1);
export const updateRuleSchema = ruleInputSchema.extend({ effectiveFrom: isoDate, expectedVersion });

export const resolveSchema = z.strictObject({
  employeeIds: z.array(id).min(1).max(500),
  asOf: isoDate,
});

const attributesSchema = z.strictObject({
  department: z.string().min(1).max(100),
  title: z.string().min(1).max(100),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  payType: z.enum(PAY_TYPES),
  country: z.string().regex(/^[A-Z]{2}$/, "ISO country code, e.g. US"),
  state: z.string().min(1).max(10).nullable(),
  managerId: id.nullable(),
});

export const changeAttributesSchema = z.strictObject({
  effectiveFrom: isoDate,
  expectedVersion,
  changes: attributesSchema.partial().refine((c) => Object.keys(c).length > 0, "at least one attribute must change"),
});

export const createEmployeeSchema = z.strictObject({
  id,
  name: z.string().min(1).max(200),
  startDate: isoDate,
  attributes: attributesSchema,
});

export const addMemberSchema = z.strictObject({
  employeeId: id,
  from: isoDate,
  to: isoDate.nullable().optional(),
});

export const endMemberSchema = z.strictObject({ to: isoDate });

export const retireRuleSchema = z.strictObject({ effectiveFrom: isoDate, expectedVersion });

const key = z.string().regex(/^[a-z0-9_]{1,64}$/, "lowercase letters, digits and _ only (max 64)");
export const createGroupSchema = z.strictObject({ id: key, name: z.string().min(1).max(100) });
export const createPolicyTypeSchema = z.strictObject({
  key,
  name: z.string().min(1).max(100),
  cardinality: z.enum(["one", "many"]),
  required: z.boolean().default(false),
  defaultPolicy: z.strictObject({ id: key, name: z.string().min(1).max(200) }).nullable().default(null),
});
export const createPolicySchema = z.strictObject({ id: key, typeKey: key, name: z.string().min(1).max(200) });
