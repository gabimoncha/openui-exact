// Vendored from intelligent-ui/src/lib/Text/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { TextSchema } from "./schema";

export * from "./schema";

export const Text = defineComponent({
  name: "Text",
  props: TextSchema,
  description:
    'Paragraph; supports **bold**, *italic*, `code` and [links](https://…). text may be a list mixing strings and inline components: [Icon("clock", "sm"), " 25 min · ", Badge("Easy")].',
  component: null,
});
