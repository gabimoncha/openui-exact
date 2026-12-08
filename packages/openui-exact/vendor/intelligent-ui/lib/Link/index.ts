// Vendored from intelligent-ui/src/lib/Link/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { LinkSchema } from "./schema";

export * from "./schema";

export const Link = defineComponent({
  name: "Link",
  props: LinkSchema,
  description:
    "Opens an http(s) URL in a new tab.",
  component: null,
});
