// Vendored from intelligent-ui/src/lib/Quote/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { QuoteSchema } from "./schema";

export * from "./schema";

export const Quote = defineComponent({
  name: "Quote",
  props: QuoteSchema,
  description:
    "A quotation or a callout with a side rule; cite names the source.",
  component: null,
});
