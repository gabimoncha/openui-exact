// Vendored from intelligent-ui/src/lib/Svg/Polyline.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { color } from "../schemas";

export const PolylineSchema = z.object({
  points: z.string(),
  fill: color.optional(),
  stroke: color.optional(),
  strokeWidth: z.number().optional(),
  opacity: z.number().optional(),
});

export const Polyline = defineComponent({
  name: "Polyline",
  props: PolylineSchema,
  description:
    'points like "0,0 10,5 20,0".',
  component: null,
});
