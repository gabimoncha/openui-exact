// Vendored from intelligent-ui/src/lib/Icon/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { IconSchema } from "./schema";

export * from "./schema";

export const Icon = defineComponent({
  name: "Icon",
  props: IconSchema,
  description:
    'Lucide icon by name, e.g. "map-pin".',
  component: null,
});
