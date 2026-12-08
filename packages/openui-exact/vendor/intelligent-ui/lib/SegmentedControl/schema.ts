// Vendored from intelligent-ui/src/lib/SegmentedControl/schema.ts; see UPSTREAM for the changes.
import { reactive } from "../../lang";
import { z } from "zod/v4";
import { options } from "../controls";

export const SegmentedControlSchema = z.object({
  value: reactive(z.string()),
  options,
  block: z.boolean().optional(),
});

export type SegmentedControlProps = z.infer<typeof SegmentedControlSchema>;
