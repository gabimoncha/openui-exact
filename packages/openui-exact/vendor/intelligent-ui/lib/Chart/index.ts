// Vendored from intelligent-ui/src/lib/Chart/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { ChartSchema } from "./schema";

export * from "./schema";

export const Chart = defineComponent({
  name: "Chart",
  props: ChartSchema,
  description:
    'Rows of data; x is the category key (a number key for scatter), series the value keys (default: every number key). format applies to pie and donut only: "percent" shows each slice as a share of the total, "number" its value. stacked stacks bar and area series. height sets the plot height in px; pie and donut ignore it and size themselves.',
  component: null,
});
