// Vendored from intelligent-ui/src/lib/Svg/Ellipse.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { paint } from "./helpers";

export const EllipseSchema = z.object({
  cx: z.number(),
  cy: z.number(),
  rx: z.number(),
  ry: z.number(),
  ...paint,
});

export const Ellipse = defineComponent({
  name: "Ellipse",
  props: EllipseSchema,
  description:
    "fill defaults to the text color; with only a stroke it stays unfilled.",
  component: null,
});
