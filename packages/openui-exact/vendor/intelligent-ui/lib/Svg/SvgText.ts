// Vendored from intelligent-ui/src/lib/Svg/SvgText.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { color } from "../schemas";

export const SvgTextSchema = z.object({
  text: z.string(),
  x: z.number(),
  y: z.number(),
  size: z.number().optional(),
  fill: color.optional(),
  anchor: z.enum(["start", "middle", "end"]).optional(),
  weight: z.enum(["normal", "medium", "semibold"]).optional(),
});

export const SvgText = defineComponent({
  name: "SvgText",
  props: SvgTextSchema,
  description:
    "A text label at x, y; anchor sets which end sits on x.",
  component: null,
});
