// Vendored from intelligent-ui/src/lib/Label/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";

export const LabelSchema = z.object({ text: z.string() });

export type LabelProps = z.infer<typeof LabelSchema>;
