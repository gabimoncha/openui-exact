// Vendored from intelligent-ui/src/lib/TextArea/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { TextAreaSchema } from "./schema";

export * from "./schema";

export const TextArea = defineComponent({
  name: "TextArea",
  props: TextAreaSchema,
  description:
    "Multi-line text field; rows is 2 to 20 (default 3).",
  component: null,
});
