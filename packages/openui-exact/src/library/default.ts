// The shipped default library, read from the spec tools/gen-library.ts writes
// from its source (default-source.ts). An app loads no lang-core
// `createLibrary` and no vendored Zod component schemas at start;
// `bun run check` fails when the spec differs from what the source gives.
import { functions } from '../../vendor/intelligent-ui/lib/functions/index.ts';
import { dataAdapters } from './adapters/data.ts';
import { drawingAdapters } from './adapters/drawing.ts';
import { formsAdapters } from './adapters/forms.ts';
import { layoutAdapters } from './adapters/layout.ts';
import { textAdapters } from './adapters/text.ts';
import type { DefaultProps } from './generated/default.ts';
import spec from './generated/default.spec.json';
import { defineLibrary } from './library.ts';
import type { AdapterMap, LibraryFunction, OpenUILibrary, OpenUISpec } from './types.ts';

export const DEFAULT_LIBRARY_ID = 'openui-exact';
export const DEFAULT_LIBRARY_VERSION = '0.1.0';
/** The prefix of the default library's leaf views in `ViewType`. */
export const DEFAULT_LIBRARY_VIEWS = 'Default';

/** Every component's adapter, by view group. */
export const defaultAdapters: AdapterMap<DefaultProps> = {
  ...layoutAdapters,
  ...textAdapters,
  ...formsAdapters,
  ...dataAdapters,
  ...drawingAdapters,
};

/** The implementation of each of the default library's functions, by name. */
export const defaultFunctions: Record<string, LibraryFunction> = Object.fromEntries(
  functions.map((fn) => [fn.name, fn.fn as LibraryFunction]),
);

/** The default library, from its generated spec. */
export const defaultLibrary: OpenUILibrary = defineLibrary<DefaultProps>(
  spec as unknown as OpenUISpec,
  defaultAdapters,
  defaultFunctions,
  { views: DEFAULT_LIBRARY_VIEWS },
);
