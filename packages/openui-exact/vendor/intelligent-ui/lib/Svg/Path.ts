// Vendored from intelligent-ui/src/lib/Svg/Path.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { z } from "zod/v4";
import { paint } from "./helpers";

export const PathSchema = z.object({ d: z.string(), ...paint });

export const Path = defineComponent({
  name: "Path",
  props: PathSchema,
  description:
    "d is SVG path data only (M, L, C, A, Z...), else nothing draws; unfilled unless fill is set.",
  component: null,
});
