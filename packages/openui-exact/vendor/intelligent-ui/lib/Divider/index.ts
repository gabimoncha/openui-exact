// Vendored from intelligent-ui/src/lib/Divider/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { DividerSchema } from "./schema";

export * from "./schema";

export const Divider = defineComponent({
  name: "Divider",
  props: DividerSchema,
  description:
    "A thin horizontal rule between blocks.",
  component: null,
});
