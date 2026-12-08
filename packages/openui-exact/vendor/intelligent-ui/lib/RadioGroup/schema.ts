// Vendored from intelligent-ui/src/lib/RadioGroup/schema.ts; see UPSTREAM for the changes.
import { reactive } from "../../lang";
import { z } from "zod/v4";
import { choice } from "../controls";
import { rulesSchema } from "../schemas";

export const RadioGroupSchema = z.object({
  value: reactive(z.string()),
  options: z.array(choice),
  label: z.string().optional(),
  variant: z.enum(["list", "pills", "cards"]).optional(),
  rules: rulesSchema.optional(),
});
export type RadioGroupProps = z.infer<typeof RadioGroupSchema>;
