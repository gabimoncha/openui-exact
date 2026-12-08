// Vendored from intelligent-ui/src/lib/Input/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { InputSchema } from "./schema";

export * from "./schema";

export const Input = defineComponent({
  name: "Input",
  props: InputSchema,
  description:
    "Text or number field; a number field stores numbers, and null when emptied.",
  component: null,
});
