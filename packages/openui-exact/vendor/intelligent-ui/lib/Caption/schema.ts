// Vendored from intelligent-ui/src/lib/Caption/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";
import { color } from "../schemas";

export const CaptionSchema = z.object({ text: z.string(), color: color.optional() });

export type CaptionProps = z.infer<typeof CaptionSchema>;
