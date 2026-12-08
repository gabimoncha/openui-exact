// The openui-exact default library (root `Col`): Intelligent UI's components
// and functions, vendored from thesysdev/openui without its renderers
// (vendor/intelligent-ui), minus the components a native host cannot draw
// (`YouTube`, `HtmlView`, `Math`, `Flashcard`, `Celebration`), plus native
// `Tabs`/`TabItem` and `Accordion`/`AccordionItem` added through `extendLibrary`.
//
// Its adapters are placeholders until each group's views land: a component
// with a child slot is a generic container, anything else a leaf that shows
// its main text. A group's workstream replaces them with typed adapters.
import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { componentGroups, functions, intelligentComponents } from '../../vendor/intelligent-ui/lib/library.ts';
import { children as nodes } from '../../vendor/intelligent-ui/lib/schemas.ts';
import type { DefaultProps } from './generated/default.ts';
import { extendLibrary, fromLangCore } from './library.ts';
import { list, text } from './props.ts';
import type { Adapter, AdapterMap, OpenUILibrary } from './types.ts';

type Json = Record<string, unknown>;

export const DEFAULT_LIBRARY_ID = 'openui-exact';
export const DEFAULT_LIBRARY_VERSION = '0.1.0';

const base = createLibrary({ root: 'Col', components: intelligentComponents, functions, componentGroups });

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

const MAIN_TEXT = ['title', 'label', 'text', 'name', 'value', 'content'];

/** The props of a component's schema that hold child components. */
function childSlots(schema: Json, components: Set<string>): string[] {
  const holdsComponents = (item: Json | undefined): boolean => {
    if (!item) return false;
    const target = typeof item.$ref === 'string' ? item.$ref.replace('#/$defs/', '') : null;
    if (target) return target === 'Node' || components.has(target);
    return Array.isArray(item.anyOf) && (item.anyOf as Json[]).some(holdsComponents);
  };
  return Object.entries((schema.properties ?? {}) as Record<string, Json>)
    .filter(([, prop]) => prop.type === 'array' && holdsComponents(prop.items as Json | undefined))
    .map(([key]) => key);
}

/** A placeholder adapter, chosen from the component's JSON Schema. */
function placeholder(name: string, schema: Json, components: Set<string>, inputs: Set<string>): Adapter {
  const slots = childSlots(schema, components);
  const props = (schema.properties ?? {}) as Json;
  const labelKey = MAIN_TEXT.find((key) => key in props);
  if (slots.length > 0) {
    return {
      container: true,
      adapt: ({ props: p }) => ({
        node: {
          label: labelKey ? text(p[labelKey]) : '',
          direction: name === 'Row' ? 'row' : 'column',
          gap: 'm',
          surface: name === 'Card' ? 'card' : name === 'Form' ? 'form' : '',
        },
        children: slots.flatMap((slot) => list(p[slot])),
      }),
    };
  }
  return {
    control: inputs.has(name) || 'action' in props,
    adapt: ({ props: p }) => ({ node: { label: labelKey ? text(p[labelKey]) : '' } }),
  };
}

const added = [TabItem, Tabs, AccordionItem, Accordion];
type Added = 'TabItem' | 'Tabs' | 'AccordionItem' | 'Accordion';

const adapters = (() => {
  const all = createLibrary({ components: [...intelligentComponents, ...added] });
  const defs = ((all.toJSONSchema() as { $defs?: Record<string, Json> }).$defs ?? {}) as Record<string, Json>;
  const components = new Set(Object.keys(all.components));
  const inputs = new Set(componentGroups.find((g) => g.name === 'Inputs')?.components ?? []);
  return Object.fromEntries(
    [...components].map((name) => [name, placeholder(name, defs[name] ?? {}, components, inputs)]),
  ) as AdapterMap<DefaultProps>;
})();

/** Intelligent UI as vendored, before Tabs and Accordion join. */
const { TabItem: _t, Tabs: _ts, AccordionItem: _a, Accordion: _as, ...baseAdapters } = adapters;
const intelligentUI = fromLangCore<Omit<DefaultProps, Added>>(
  base,
  { id: DEFAULT_LIBRARY_ID, version: DEFAULT_LIBRARY_VERSION },
  baseAdapters,
);

export const defaultLibrary: OpenUILibrary = extendLibrary(intelligentUI, {
  id: DEFAULT_LIBRARY_ID,
  components: {
    add: added.map((component) => ({ component, adapter: adapters[component.name as Added] as Adapter })),
  },
});
