// Vendored from intelligent-ui/src/lib/Select/schema.ts; see UPSTREAM for the changes.
import { reactive } from "../../lang";
import { z } from "zod/v4";
import { options } from "../controls";
import { rulesSchema } from "../schemas";

export const SelectSchema = z.object({
  value: reactive(z.string()),
  options,
  label: z.string().optional(),
  placeholder: z.string().optional(),
  rules: rulesSchema.optional(),
});
export type SelectProps = z.infer<typeof SelectSchema>;
