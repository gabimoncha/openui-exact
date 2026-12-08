// Vendored from intelligent-ui/src/lib/Svg/G.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { Circle } from "./Circle";
import { Ellipse } from "./Ellipse";
import { Line } from "./Line";
import { Path } from "./Path";
import { Polygon } from "./Polygon";
import { Polyline } from "./Polyline";
import { Rect } from "./Rect";
import { SvgText } from "./SvgText";

/** The shapes, in prompt order. Svg's drawable set and the library's list derive from this. */
export const shapeComponents = [Circle, Ellipse, Rect, Line, Path, Polyline, Polygon, SvgText];

/** What a group holds: shapes, so the prompt shows a model what fits. */
export const shapes = z.array(
  z.union(
    shapeComponents.map((shape) => shape.ref) as [
      (typeof shapeComponents)[number]["ref"],
      ...(typeof shapeComponents)[number]["ref"][],
    ],
  ),
);

export const GSchema = z.object({
  children: shapes,
  transform: z.string().optional(),
  opacity: z.number().optional(),
});

export const G = defineComponent({
  name: "G",
  props: GSchema,
  description:
    'Group; transform like "rotate(30 50 50)" or "translate(10 0)"; one with the wrong number of arguments is dropped.',
  component: null,
});
