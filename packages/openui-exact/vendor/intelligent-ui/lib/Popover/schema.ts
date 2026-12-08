// Vendored from intelligent-ui/src/lib/Popover/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";
import { slot } from "../schemas";

export const PopoverSchema = z.object({ trigger: slot, content: slot });

export type PopoverProps = z.infer<typeof PopoverSchema>;
