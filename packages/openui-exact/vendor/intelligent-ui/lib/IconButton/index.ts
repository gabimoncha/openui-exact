// Vendored from intelligent-ui/src/lib/IconButton/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { IconButtonSchema } from "./schema";

export * from "./schema";

export const IconButton = defineComponent({
  name: "IconButton",
  props: IconButtonSchema,
  description:
    "Round icon-only button; label is read aloud. Needs an action.",
  component: null,
});
