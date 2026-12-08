// Vendored from intelligent-ui/src/lib/Row/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";
import { align, children, justify } from "../schemas";

export const RowSchema = z.object({
  children,
  gap: z.number().optional(),
  align: align.optional(),
  justify: justify.optional(),
  wrap: z.boolean().optional(),
});

export type RowProps = z.infer<typeof RowSchema>;
