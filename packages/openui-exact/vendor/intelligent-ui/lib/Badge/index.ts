// Vendored from intelligent-ui/src/lib/Badge/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { BadgeSchema } from "./schema";

export * from "./schema";

export const Badge = defineComponent({
  name: "Badge",
  props: BadgeSchema,
  description:
    "Pill tag; icon is an optional leading lucide name.",
  component: null,
});
