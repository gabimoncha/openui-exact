// Vendored from intelligent-ui/src/lib/Button/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { ButtonSchema } from "./schema";

export * from "./schema";

export const Button = defineComponent({
  name: "Button",
  props: ButtonSchema,
  description:
    "icon is a lucide name. Without an action it sends its label to the assistant.",
  component: null,
});
