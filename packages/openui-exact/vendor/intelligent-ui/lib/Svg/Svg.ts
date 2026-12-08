// Vendored from intelligent-ui/src/lib/Svg/Svg.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { length } from "../schemas";
import { G, shapes } from "./G";

export const SvgSchema = z.object({
  children: z.array(z.union([...shapes.element.options, G.ref])),
  viewBox: z.string(),
  label: z.string().optional(),
  width: length.optional(),
  height: length.optional(),
});

export const Svg = defineComponent({
  name: "Svg",
  props: SvgSchema,
  description:
    "A drawing for steps, parts, mechanisms, diagrams and layouts. Scales to its width; its shapes take expressions, so state can move them. label says in a few words what it shows, for screen readers: always give one.",
  component: null,
});
