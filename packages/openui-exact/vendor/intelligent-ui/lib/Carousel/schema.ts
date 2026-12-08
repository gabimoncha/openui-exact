// Vendored from intelligent-ui/src/lib/Carousel/schema.ts; see UPSTREAM for the changes.
import { z } from "zod/v4";
import { children } from "../schemas";

export const CarouselSchema = z.object({
  children,
  itemWidth: z.number().optional(),
  gap: z.number().optional(),
});

export type CarouselProps = z.infer<typeof CarouselSchema>;
