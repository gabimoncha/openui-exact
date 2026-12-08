// Vendored from intelligent-ui/src/lib/Svg/Rect.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { paint } from "./helpers";

export const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  ...paint,
  rx: z.number().optional(),
});

export const Rect = defineComponent({
  name: "Rect",
  props: RectSchema,
  description:
    "rx rounds the corners; fill defaults to the text color, and with only a stroke it stays unfilled.",
  component: null,
});
