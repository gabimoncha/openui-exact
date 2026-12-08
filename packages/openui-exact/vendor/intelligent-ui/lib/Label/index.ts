// Vendored from intelligent-ui/src/lib/Label/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { LabelSchema } from "./schema";

export * from "./schema";

export const Label = defineComponent({
  name: "Label",
  props: LabelSchema,
  description:
    "Field or group label.",
  component: null,
});
