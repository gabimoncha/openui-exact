// The source of the openui-exact default library (root `Col`): Intelligent
// UI's components and functions, vendored from thesysdev/openui without its
// renderers (vendor/intelligent-ui), minus the components a native host cannot
// draw (`YouTube`, `HtmlView`, `Math`, `Flashcard`, `Celebration`), plus native
// `Tabs`/`TabItem` and `Accordion`/`AccordionItem` added through `extendLibrary`.
//
// `buildDefaultLibrary()` makes it from the zod schemas with lang-core, and
// tools/gen-library.ts writes its spec to generated/default.spec.json. This
// module reads no generated file, so the generator can always run; default.ts
// makes the shipped `defaultLibrary` from that spec.
//
// Its adapters live in adapters/<group>.ts, one file per view group, and its
// leaves draw through `Default<Type>View` (`views: "Default"`).
import { createLibrary } from '@openuidev/lang-core';
import { componentGroups, functions, intelligentComponents } from '../../vendor/intelligent-ui/lib/library.ts';
import { dataAdapters } from './adapters/data.ts';
import { drawingAdapters } from './adapters/drawing.ts';
import { formsAdapters } from './adapters/forms.ts';
import { layoutAdapters } from './adapters/layout.ts';
import { textAdapters } from './adapters/text.ts';
import {
  DEFAULT_LIBRARY_ID,
  DEFAULT_LIBRARY_VERSION,
  DEFAULT_LIBRARY_VIEWS,
  defaultAddedComponents,
  type DefaultAddedName,
} from './default-spec.ts';
import type { DefaultProps } from './generated/default.ts';
import { extendLibrary, fromLangCore } from './library.ts';
import type { Adapter, AdapterMap, OpenUILibrary } from './types.ts';

const defaultAdapters: AdapterMap<DefaultProps> = {
  ...layoutAdapters,
  ...textAdapters,
  ...formsAdapters,
  ...dataAdapters,
  ...drawingAdapters,
};

/**
 * Makes the default library from its zod schemas, through lang-core and
 * `extendLibrary`. Call it inside a function, never while a module loads:
 * lang-core's `createLibrary` mints an id with `crypto.randomUUID()`.
 */
export function buildDefaultLibrary(): OpenUILibrary {
  const base = createLibrary({ root: 'Col', components: intelligentComponents, functions, componentGroups });
  const { TabItem: _t, Tabs: _ts, AccordionItem: _a, Accordion: _as, ...baseAdapters } = defaultAdapters;
  const intelligentUI = fromLangCore<Omit<DefaultProps, DefaultAddedName>>(
    base,
    { id: DEFAULT_LIBRARY_ID, version: DEFAULT_LIBRARY_VERSION, views: DEFAULT_LIBRARY_VIEWS },
    baseAdapters,
  );
  return extendLibrary(intelligentUI, {
    id: DEFAULT_LIBRARY_ID,
    components: {
      add: defaultAddedComponents.map((component) => ({
        component,
        adapter: defaultAdapters[component.name as DefaultAddedName] as Adapter,
      })),
    },
  });
}
