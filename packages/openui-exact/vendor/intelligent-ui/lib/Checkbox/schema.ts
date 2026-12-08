// Vendored from intelligent-ui/src/lib/Checkbox/schema.ts; see UPSTREAM for the changes.
import { reactive } from "../../lang";
import { z } from "zod/v4";
import { rulesSchema } from "../schemas";

export const CheckboxSchema = z.object({
  checked: reactive(z.boolean()),
  label: z.string(),
  lineThrough: z.boolean().optional(),
  rules: rulesSchema.optional(),
});
export type CheckboxProps = z.infer<typeof CheckboxSchema>;
