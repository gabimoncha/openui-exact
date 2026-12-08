// The openui-exact default library (root `Col`): Intelligent UI's components
// and functions, vendored from thesysdev/openui without its renderers
// (vendor/intelligent-ui), minus the components a native host cannot draw
// (`YouTube`, `HtmlView`, `Math`, `Flashcard`, `Celebration`), plus native
// `Tabs`/`TabItem` and `Accordion`/`AccordionItem` added through `extendLibrary`.
//
// `buildDefaultLibrary()` makes it from the zod schemas with lang-core; that
// is the source, and tools/gen-library.ts writes its spec to
// generated/default.spec.json. `defaultLibrary` reads that file, so an app
// loads no lang-core `createLibrary` at start: it mints an id with
// `crypto.randomUUID()`, which Exact refuses while a module initializes, and
// derives every JSON Schema on each start. `bun run check` fails when the
// file differs from what the zod schemas give.
//
// Its adapters are placeholders until each group's views land: a component
// with a child slot is a generic container, anything else a leaf that shows
// its main text. A group's workstream replaces them with typed adapters.
import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { componentGroups, functions, intelligentComponents } from '../../vendor/intelligent-ui/lib/library.ts';
import { children as nodes } from '../../vendor/intelligent-ui/lib/schemas.ts';
import type { DefaultProps } from './generated/default.ts';
import spec from './generated/default.spec.json';
import { defineLibrary, extendLibrary, fromLangCore } from './library.ts';
import { list, text } from './props.ts';
import type { Adapter, AdapterMap, LibraryFunction, OpenUILibrary, OpenUISpec } from './types.ts';

type Json = Record<string, unknown>;

export const DEFAULT_LIBRARY_ID = 'openui-exact';
export const DEFAULT_LIBRARY_VERSION = '0.1.0';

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

const MAIN_TEXT = ['title', 'label', 'text', 'name', 'value', 'content'];
const INPUTS = new Set(componentGroups.find((g) => g.name === 'Inputs')?.components ?? []);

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
function placeholder(name: string, schema: Json, components: Set<string>): Adapter {
  const slots = childSlots(schema, components);
  const props = (schema.properties ?? {}) as Json;
  const labelKey = MAIN_TEXT.find((key) => key in props);
  if (slots.length > 0) {
    return {
      container: true,
      adapt: ({ props: p }) => ({
        node: {
          // A container's memo compares its child elements by id only, so it reads plain text alone.
          label:
            labelKey && (typeof p[labelKey] === 'string' || typeof p[labelKey] === 'number') ? text(p[labelKey]) : '',
          direction: name === 'Row' ? 'row' : 'column',
          gap: 'm',
          surface: name === 'Card' ? 'card' : name === 'Form' ? 'form' : '',
        },
        children: slots.flatMap((slot) => list(p[slot])),
      }),
    };
  }
  return {
    control: INPUTS.has(name) || 'action' in props,
    adapt: ({ props: p }) => ({ node: { label: labelKey ? text(p[labelKey]) : '' } }),
  };
}

/** A placeholder adapter for each component of a spec. */
function placeholders(of: {
  components: Record<string, unknown>;
  schema?: { $defs?: unknown };
}): Record<string, Adapter> {
  const defs = (of.schema?.$defs ?? {}) as Record<string, Json>;
  const components = new Set(Object.keys(of.components));
  return Object.fromEntries([...components].map((name) => [name, placeholder(name, defs[name] ?? {}, components)]));
}

const implementations: Record<string, LibraryFunction> = Object.fromEntries(
  functions.map((fn) => [fn.name, fn.fn as LibraryFunction]),
);

/**
 * Makes the default library from its zod schemas, through lang-core and
 * `extendLibrary`. Call it inside a function, never while a module loads:
 * lang-core's `createLibrary` mints an id with `crypto.randomUUID()`.
 */
export function buildDefaultLibrary(): OpenUILibrary {
  const base = createLibrary({ root: 'Col', components: intelligentComponents, functions, componentGroups });
  const all = createLibrary({ components: [...intelligentComponents, ...added] });
  const adapters = placeholders({ components: all.components, schema: all.toJSONSchema() }) as AdapterMap<DefaultProps>;
  const { TabItem: _t, Tabs: _ts, AccordionItem: _a, Accordion: _as, ...baseAdapters } = adapters;
  const intelligentUI = fromLangCore<Omit<DefaultProps, Added>>(
    base,
    { id: DEFAULT_LIBRARY_ID, version: DEFAULT_LIBRARY_VERSION },
    baseAdapters,
  );
  return extendLibrary(intelligentUI, {
    id: DEFAULT_LIBRARY_ID,
    components: {
      add: added.map((component) => ({ component, adapter: adapters[component.name as Added] as Adapter })),
    },
  });
}

/** The default library, from its generated spec. */
export const defaultLibrary: OpenUILibrary = defineLibrary<DefaultProps>(
  spec as unknown as OpenUISpec,
  placeholders(spec) as AdapterMap<DefaultProps>,
  implementations,
);
