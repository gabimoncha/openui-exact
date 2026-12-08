// Vendored from intelligent-ui/src/lib/Pressable/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { PressableSchema } from "./schema";

export * from "./schema";

export const Pressable = defineComponent({
  name: "Pressable",
  props: PressableSchema,
  description:
    "Makes any content clickable, such as a tile or a swatch. Needs an action.",
  component: null,
});
