// Vendored from intelligent-ui/src/lib/Row/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { RowSchema } from "./schema";

export * from "./schema";

export const Row = defineComponent({
  name: "Row",
  props: RowSchema,
  description:
    "Horizontal layout; items are vertically centered.",
  component: null,
});
