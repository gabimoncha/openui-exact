// Vendored from intelligent-ui/src/lib/Title/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { TitleSchema } from "./schema";

export * from "./schema";

export const Title = defineComponent({
  name: "Title",
  props: TitleSchema,
  description:
    "Heading; md for a card title, lg for a section, 2xl for a big number.",
  component: null,
});
