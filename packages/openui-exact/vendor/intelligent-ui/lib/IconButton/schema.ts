// Vendored from intelligent-ui/src/lib/IconButton/schema.ts; see UPSTREAM for the changes.
import { action } from "../../lang";
import { z } from "zod/v4";

export const IconButtonSchema = z.object({
  icon: z.string(),
  action: action().optional(),
  label: z.string().optional(),
  variant: z.enum(["outline", "ghost", "solid"]).optional(),
});

export type IconButtonProps = z.infer<typeof IconButtonSchema>;
