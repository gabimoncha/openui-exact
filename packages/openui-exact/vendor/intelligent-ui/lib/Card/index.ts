// Vendored from intelligent-ui/src/lib/Card/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { CardSchema } from "./schema";

export * from "./schema";

export const Card = defineComponent({
  name: "Card",
  props: CardSchema,
  description:
    "Panel with a border; soft is a filled panel for summaries.",
  component: null,
});
