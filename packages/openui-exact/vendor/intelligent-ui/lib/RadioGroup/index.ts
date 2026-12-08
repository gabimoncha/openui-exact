// Vendored from intelligent-ui/src/lib/RadioGroup/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { RadioGroupSchema } from "./schema";

export * from "./schema";

export const RadioGroup = defineComponent({
  name: "RadioGroup",
  props: RadioGroupSchema,
  description:
    "pills for short choices; cards for choices that need a description line.",
  component: null,
});
