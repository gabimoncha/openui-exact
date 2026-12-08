// Vendored from intelligent-ui/src/lib/Spacer/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { SpacerSchema } from "./schema";

export * from "./schema";

export const Spacer = defineComponent({
  name: "Spacer",
  props: SpacerSchema,
  description:
    "Fills the free space in a Row.",
  component: null,
});
