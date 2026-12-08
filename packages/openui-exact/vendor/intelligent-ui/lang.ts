// What the vendored modules imported from @openuidev/react-lang, taken from
// @openuidev/lang-core instead, so no React, DOM or Node module loads.
import { markReactive } from '@openuidev/lang-core';

export { action, createLibrary, defineComponent, defineFunction, tagSchemaId } from '@openuidev/lang-core';
export type { ElementNode, Library } from '@openuidev/lang-core';

/** Marks a prop schema as a `$binding<…>`, as react-lang's `reactive` does, and returns it. */
export function reactive<T extends object>(schema: T): T {
  markReactive(schema);
  return schema;
}
