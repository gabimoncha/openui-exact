// Vendored from intelligent-ui/src/lib/Image/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { ImageSchema } from "./schema";

export * from "./schema";

export const Image = defineComponent({
  name: "Image",
  props: ImageSchema,
  description:
    "Photo from a URL the user or a tool gave; never invent a URL. If it fails to load, an empty photo placeholder shows. aspectRatio is 0.2 to 5 (default 1.5).",
  component: null,
});
