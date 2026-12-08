// Vendored from intelligent-ui/src/lib/List/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { createListSchema, ListItemSchema } from "./schema";

export * from "./schema";

export const ListItem = defineComponent({
  name: "ListItem",
  props: ListItemSchema,
  description:
    "marker replaces the bullet or number, e.g. a time or an emoji.",
  component: null,
});

export const List = defineComponent({
  name: "List",
  props: createListSchema(ListItem),
  description:
    "timeline joins the markers with a line.",
  component: null,
});
