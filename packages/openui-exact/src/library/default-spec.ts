// Spec-only source of the default library (root `Col`): Intelligent UI's
// vendored zod schemas plus native `Tabs`/`TabItem` and `Accordion`/`AccordionItem`.
// Reads no generated files or adapters, so `tools/gen-library.ts` can bootstrap
// even when every generated file is missing.
import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { componentGroups, functions, intelligentComponents } from '../../vendor/intelligent-ui/lib/library.ts';
import { children as nodes } from '../../vendor/intelligent-ui/lib/schemas.ts';
import { extendLibrary, fromLangCore } from './library.ts';
import type { Adapter, OpenUILibrary } from './types.ts';

export const DEFAULT_LIBRARY_ID = 'openui-exact';
export const DEFAULT_LIBRARY_VERSION = '0.1.0';
export const DEFAULT_LIBRARY_VIEWS = 'Default';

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

export const defaultAddedComponents = [TabItem, Tabs, AccordionItem, Accordion] as const;
export type DefaultAddedName = 'TabItem' | 'Tabs' | 'AccordionItem' | 'Accordion';

export const DEFAULT_CONTAINERS = new Set<string>([
  'Col',
  'Row',
  'Box',
  'Grid',
  'Card',
  'Carousel',
  'Tabs',
  'TabItem',
  'Accordion',
  'AccordionItem',
  'List',
  'ListItem',
  'Pressable',
  'Form',
]);

const leafStub: Adapter = { adapt: () => ({}) };
const containerStub: Adapter = { container: true, adapt: () => ({}) };
const stubFor = (name: string): Adapter => (DEFAULT_CONTAINERS.has(name) ? containerStub : leafStub);

/** Builds the default library's spec and prompt metadata without importing adapters or generated files. */
export function buildDefaultSpec(): OpenUILibrary {
  const base = createLibrary({ root: 'Col', components: intelligentComponents, functions, componentGroups });
  const stubs = Object.fromEntries(Object.keys(base.components).map((name) => [name, stubFor(name)]));
  const intelligentUI = fromLangCore(
    base,
    { id: DEFAULT_LIBRARY_ID, version: DEFAULT_LIBRARY_VERSION, views: DEFAULT_LIBRARY_VIEWS },
    stubs,
  );
  return extendLibrary(intelligentUI, {
    id: DEFAULT_LIBRARY_ID,
    components: {
      add: defaultAddedComponents.map((component) => ({ component, adapter: stubFor(component.name) })),
    },
  });
}
