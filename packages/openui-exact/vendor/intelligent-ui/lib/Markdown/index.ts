// Vendored from intelligent-ui/src/lib/Markdown/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { MarkdownSchema } from "./schema";

export * from "./schema";

export const Markdown = defineComponent({
  name: "Markdown",
  props: MarkdownSchema,
  description:
    "Prose with headings, lists, quotes, code and tables.",
  component: null,
});
