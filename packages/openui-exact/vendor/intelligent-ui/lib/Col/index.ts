// Vendored from intelligent-ui/src/lib/Col/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { ColSchema } from "./schema";

export * from "./schema";

export const Col = defineComponent({
  name: "Col",
  props: ColSchema,
  description:
    "Vertical layout. Without gap it spaces blocks like an article.",
  component: null,
});
