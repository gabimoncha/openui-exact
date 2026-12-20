// tools/movie-mobile.ts writes these values into the staged app.
import type { LibraryJSONSchema } from '@openuidev/lang-core';

declare const catalog: {
  schema: LibraryJSONSchema;
  pairs: string[];
  prices: { mood: string; price: number }[];
};
export default catalog;
