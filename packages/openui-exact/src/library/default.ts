// The shipped default library, read from the spec tools/gen-library.ts writes
// from its source (default-source.ts). An app loads no lang-core
// `createLibrary` at start, and derives no JSON Schema; `bun run check` fails
// when the spec differs from what the source gives.
import { DEFAULT_LIBRARY_VIEWS, defaultAdapters, defaultFunctions } from './default-source.ts';
import type { DefaultProps } from './generated/default.ts';
import spec from './generated/default.spec.json';
import { defineLibrary } from './library.ts';
import type { OpenUILibrary, OpenUISpec } from './types.ts';

export { buildDefaultLibrary, DEFAULT_LIBRARY_ID, DEFAULT_LIBRARY_VERSION } from './default-source.ts';

/** The default library, from its generated spec. */
export const defaultLibrary: OpenUILibrary = defineLibrary<DefaultProps>(
  spec as unknown as OpenUISpec,
  defaultAdapters,
  defaultFunctions,
  { views: DEFAULT_LIBRARY_VIEWS },
);
