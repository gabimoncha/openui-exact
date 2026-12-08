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
import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { componentGroups, functions, intelligentComponents } from '../../vendor/intelligent-ui/lib/library.ts';
import { children as nodes } from '../../vendor/intelligent-ui/lib/schemas.ts';
import { dataAdapters } from './adapters/data.ts';
import { drawingAdapters } from './adapters/drawing.ts';
import { formsAdapters } from './adapters/forms.ts';
import { layoutAdapters } from './adapters/layout.ts';
import { textAdapters } from './adapters/text.ts';
import type { DefaultProps } from './generated/default.ts';
import { extendLibrary, fromLangCore } from './library.ts';
import type { Adapter, AdapterMap, LibraryFunction, OpenUILibrary } from './types.ts';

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

const TabItem = defineComponent({
  name: 'TabItem',
  props: z.object({ label: z.string(), children: nodes }),
  description: 'One tab of Tabs: its label, and what shows while it is open.',
  component: null,
});

const Tabs = defineComponent({
  name: 'Tabs',
  props: z.object({ tabs: z.array(TabItem.ref) }),
  description: 'Native tabs; one TabItem shows at a time, the first at the start.',
  component: null,
});

const AccordionItem = defineComponent({
  name: 'AccordionItem',
  props: z.object({ title: z.string(), children: nodes, open: z.boolean().optional() }),
  description: 'One section of Accordion: a title that opens and closes it.',
  component: null,
});

const Accordion = defineComponent({
  name: 'Accordion',
  props: z.object({ items: z.array(AccordionItem.ref) }),
  description: 'Native disclosure sections, each opened on its own.',
  component: null,
});

const added = [TabItem, Tabs, AccordionItem, Accordion];
type Added = 'TabItem' | 'Tabs' | 'AccordionItem' | 'Accordion';

/** The implementation of each of the default library's functions, by name. */
export const defaultFunctions: Record<string, LibraryFunction> = Object.fromEntries(
  functions.map((fn) => [fn.name, fn.fn as LibraryFunction]),
);

/**
 * Makes the default library from its zod schemas, through lang-core and
 * `extendLibrary`. Call it inside a function, never while a module loads:
 * lang-core's `createLibrary` mints an id with `crypto.randomUUID()`.
 */
export function buildDefaultLibrary(): OpenUILibrary {
  const base = createLibrary({ root: 'Col', components: intelligentComponents, functions, componentGroups });
  const { TabItem: _t, Tabs: _ts, AccordionItem: _a, Accordion: _as, ...baseAdapters } = defaultAdapters;
  const intelligentUI = fromLangCore<Omit<DefaultProps, Added>>(
    base,
    { id: DEFAULT_LIBRARY_ID, version: DEFAULT_LIBRARY_VERSION, views: DEFAULT_LIBRARY_VIEWS },
    baseAdapters,
  );
  return extendLibrary(intelligentUI, {
    id: DEFAULT_LIBRARY_ID,
    components: {
      add: added.map((component) => ({ component, adapter: defaultAdapters[component.name as Added] as Adapter })),
    },
  });
}
