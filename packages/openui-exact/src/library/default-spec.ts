// Spec-only source of the default library (root `Col`): Intelligent UI's
// vendored zod schemas plus native `Tabs`/`TabItem` and `Accordion`/`AccordionItem`.
// Reads no generated files or adapters, so `tools/gen-library.ts` can bootstrap
// even when every generated file is missing.
import { action, createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { componentGroups, functions, intelligentComponents } from '../../vendor/intelligent-ui/lib/library.ts';
import { children as nodes } from '../../vendor/intelligent-ui/lib/schemas.ts';
import { Svg } from '../../vendor/intelligent-ui/lib/Svg/Svg.ts';
import { reactive } from '../../vendor/intelligent-ui/lang.ts';
import { extendLibrary, fromLangCore } from './library.ts';
import type { Adapter, OpenUILibrary } from './types.ts';

export const DEFAULT_SPEC_META = {
  id: 'openui-exact',
  version: '0.2.0',
  views: 'Default',
} as const;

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

const map = defineComponent({
  name: 'Map',
  props: z.object({
    selected: reactive(z.string()),
    markers: z.array(z.object({ label: z.string(), lat: z.number(), lon: z.number() })),
    route: z.array(z.array(z.number())).optional(),
    mode: z.enum(['road', 'rail']).optional(),
  }),
  description:
    'Geographic map. Use unique labels and real latitude/longitude. Selecting a pin writes its label to selected. Optional route is a list of [longitude, latitude] pairs from a routing tool. Omit unknown routes.',
  component: null,
});

const interactiveSvg = defineComponent({
  name: 'InteractiveSvg',
  props: z.object({
    selected: reactive(z.string()),
    drawing: Svg.ref,
    labels: z.array(z.string()),
    action: action().optional(),
    active: z.array(z.string()).optional(),
  }),
  description:
    'One label per top-level shape or G in the Svg. Use "" for decoration. Picking a shape sets selected before running action. For toggles, supply all active labels.',
  component: null,
});

const motion = defineComponent({
  name: 'Motion',
  props: z.object({
    drawing: Svg.ref,
    tracks: z.array(z.object({ layer: z.number(), effect: z.enum(['orbit', 'pulse']), durationMs: z.number() })),
    playing: z.boolean().optional(),
  }),
  description:
    'Loop a top-level shape or G by zero-based layer. Orbit rotates around the viewBox center. Pulse fades out and back. Set playing to false to pause.',
  component: null,
});

export const defaultAddedComponents = [TabItem, Tabs, AccordionItem, Accordion, map, interactiveSvg, motion] as const;
export type DefaultAddedName = 'TabItem' | 'Tabs' | 'AccordionItem' | 'Accordion' | 'Map' | 'InteractiveSvg' | 'Motion';

export const FIXTURES_CONTAINERS = new Set<string>(['Stack', 'Card', 'Form']);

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
  const intelligentUI = fromLangCore(base, DEFAULT_SPEC_META, stubs);
  return extendLibrary(intelligentUI, {
    id: DEFAULT_SPEC_META.id,
    components: {
      add: defaultAddedComponents.map((component) => ({ component, adapter: stubFor(component.name) })),
    },
  });
}
