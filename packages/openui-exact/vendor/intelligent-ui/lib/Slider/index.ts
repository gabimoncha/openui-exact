// Vendored from intelligent-ui/src/lib/Slider/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { SliderSchema } from "./schema";

export * from "./schema";

export const Slider = defineComponent({
  name: "Slider",
  props: SliderSchema,
  description:
    'Shows label and value; unit like "%" or "$" formats the value.',
  component: null,
});
