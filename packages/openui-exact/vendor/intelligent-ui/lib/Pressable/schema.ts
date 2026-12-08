// Vendored from intelligent-ui/src/lib/Pressable/schema.ts; see UPSTREAM for the changes.
import { action } from "../../lang";
import { z } from "zod/v4";
import { children, color, radiusSchema } from "../schemas";

export const PressableSchema = z.object({
  children,
  action: action().optional(),
  selected: z.boolean().optional(),
  padding: z.number().optional(),
  background: color.optional(),
  radius: radiusSchema.optional(),
});

export type PressableProps = z.infer<typeof PressableSchema>;
