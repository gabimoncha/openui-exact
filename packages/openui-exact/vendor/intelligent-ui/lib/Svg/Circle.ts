// Vendored from intelligent-ui/src/lib/Svg/Circle.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { paint } from "./helpers";

export const CircleSchema = z.object({ cx: z.number(), cy: z.number(), r: z.number(), ...paint });

export const Circle = defineComponent({
  name: "Circle",
  props: CircleSchema,
  description:
    "fill defaults to the text color; with only a stroke it stays unfilled.",
  component: null,
});
