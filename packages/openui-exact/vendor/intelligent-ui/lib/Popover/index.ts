// Vendored from intelligent-ui/src/lib/Popover/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { PopoverSchema } from "./schema";

export * from "./schema";

export const Popover = defineComponent({
  name: "Popover",
  props: PopoverSchema,
  description:
    'Shows content in a small panel when the trigger is clicked: a definition, a source, details behind an Icon("info", "sm"). The trigger is text or an Icon, never a Button: it is a button already.',
  component: null,
});
