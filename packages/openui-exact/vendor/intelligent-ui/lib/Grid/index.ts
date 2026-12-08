// Vendored from intelligent-ui/src/lib/Grid/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { GridSchema } from "./schema";

export * from "./schema";

export const Grid = defineComponent({
  name: "Grid",
  props: GridSchema,
  description:
    "Equal columns, 1 to 12 (default 2). With minChildWidth (px), columns drop on narrow screens.",
  component: null,
});
