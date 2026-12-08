// Vendored from intelligent-ui/src/lib/Timer/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { TimerSchema } from "./schema";

export * from "./schema";

export const Timer = defineComponent({
  name: "Timer",
  props: TimerSchema,
  description:
    "Countdown with start, pause and reset. It counts the bound seconds down to 0, so other statements can react, e.g. $left == 0.",
  component: null,
});
