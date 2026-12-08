// Vendored from intelligent-ui/src/lib/Spacer/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";

export const SpacerSchema = z.object({});

export type SpacerProps = z.infer<typeof SpacerSchema>;
