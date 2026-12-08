// Vendored from intelligent-ui/src/lib/SegmentedControl/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { SegmentedControlSchema } from "./schema";

export * from "./schema";

export const SegmentedControl = defineComponent({
  name: "SegmentedControl",
  props: SegmentedControlSchema,
  description:
    "2 to 4 short choices in a row.",
  component: null,
});
