// Vendored from intelligent-ui/src/lib/Carousel/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { CarouselSchema } from "./schema";

export * from "./schema";

export const Carousel = defineComponent({
  name: "Carousel",
  props: CarouselSchema,
  description:
    "Horizontal row that scrolls and snaps, each child an item itemWidth px wide (default 240): photos, cards, options, days.",
  component: null,
});
