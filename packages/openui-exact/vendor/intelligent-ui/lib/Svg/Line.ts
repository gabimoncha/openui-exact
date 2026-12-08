// Vendored from intelligent-ui/src/lib/Svg/Line.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { color } from "../schemas";

export const LineSchema = z.object({
  x1: z.number(),
  y1: z.number(),
  x2: z.number(),
  y2: z.number(),
  stroke: color.optional(),
  strokeWidth: z.number().optional(),
  opacity: z.number().optional(),
});

export const Line = defineComponent({
  name: "Line",
  props: LineSchema,
  description:
    "Stroked in the text color, 2 wide, unless stroke and strokeWidth are set.",
  component: null,
});
