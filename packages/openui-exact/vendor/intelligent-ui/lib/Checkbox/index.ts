// Vendored from intelligent-ui/src/lib/Checkbox/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { CheckboxSchema } from "./schema";

export * from "./schema";

export const Checkbox = defineComponent({
  name: "Checkbox",
  props: CheckboxSchema,
  description:
    "lineThrough strikes the label when checked, for to-do lists. rules takes only required.",
  component: null,
});
