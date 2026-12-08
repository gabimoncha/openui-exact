// Vendored from intelligent-ui/src/lib/Box/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { BoxSchema } from "./schema";

export * from "./schema";

export const Box = defineComponent({
  name: "Box",
  props: BoxSchema,
  description:
    "Flex container, a column by default. radius also clips the content.",
  component: null,
});
