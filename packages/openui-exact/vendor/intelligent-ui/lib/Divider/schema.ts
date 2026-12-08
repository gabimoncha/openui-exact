// Vendored from intelligent-ui/src/lib/Divider/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";

export const DividerSchema = z.object({});

export type DividerProps = z.infer<typeof DividerSchema>;
