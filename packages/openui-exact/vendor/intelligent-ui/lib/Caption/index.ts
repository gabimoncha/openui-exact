// Vendored from intelligent-ui/src/lib/Caption/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { CaptionSchema } from "./schema";

export * from "./schema";

export const Caption = defineComponent({
  name: "Caption",
  props: CaptionSchema,
  description:
    "Small secondary text.",
  component: null,
});
