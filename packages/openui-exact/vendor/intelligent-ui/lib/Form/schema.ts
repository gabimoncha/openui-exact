// Vendored from intelligent-ui/src/lib/Form/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";
import { children } from "../schemas";

export const FormSchema = z.object({
  children,
});

export type FormProps = z.infer<typeof FormSchema>;
