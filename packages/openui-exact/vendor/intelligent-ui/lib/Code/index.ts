// Vendored from intelligent-ui/src/lib/Code/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { CodeSchema } from "./schema";

export * from "./schema";

export const Code = defineComponent({
  name: "Code",
  props: CodeSchema,
  description:
    "Code block with a copy button.",
  component: null,
});
