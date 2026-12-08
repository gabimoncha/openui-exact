// Vendored from intelligent-ui/src/lib/Select/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { SelectSchema } from "./schema";

export * from "./schema";

export const Select = defineComponent({
  name: "Select",
  props: SelectSchema,
  description:
    "Dropdown, for long option lists.",
  component: null,
});
