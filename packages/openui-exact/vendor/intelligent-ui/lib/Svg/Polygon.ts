// Vendored from intelligent-ui/src/lib/Svg/Polygon.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { paint } from "./helpers";

export const PolygonSchema = z.object({ points: z.string(), ...paint });

export const Polygon = defineComponent({
  name: "Polygon",
  props: PolygonSchema,
  description:
    'Closed shape; points like "0,0 10,5 20,0". fill defaults to the text color; with only a stroke it stays unfilled.',
  component: null,
});
