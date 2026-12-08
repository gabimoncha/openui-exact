// Vendored from intelligent-ui/src/lib/Form/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { FormSchema } from "./schema";

export * from "./schema";

/**
 * Lays its children out freely, like a Col; the fields inside carry their own
 * labels and rules. A send inside (an @ToAssistant button) checks those rules
 * first and carries the form's values.
 */
export const Form = defineComponent({
  name: "Form",
  props: FormSchema,
  description:
    "Groups fields; their values go with any @ToAssistant inside, once every field's rules pass.",
  component: null,
});
