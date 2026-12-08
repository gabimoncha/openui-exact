// Vendored from intelligent-ui/src/lib/Quote/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";

export const QuoteSchema = z.object({ text: z.string(), cite: z.string().optional() });

export type QuoteProps = z.infer<typeof QuoteSchema>;
