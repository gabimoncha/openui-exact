import {
  createLibrary,
  generateSystemPrompt,
  type DefinedComponent,
  type Library,
  type SystemPromptOptions,
} from '@openuidev/lang-core';
import type {
  Adapter,
  AdapterMap,
  JsonComponentDefinition,
  LibraryExtension,
  LibraryFunction,
  OpenUILibrary,
  OpenUISpec,
  ZodComponentDefinition,
} from './types.ts';

type Json = Record<string, unknown>;

/**
 * Makes a library from its spec, its adapters and its function implementations.
 * `Props` is the library's generated prop map (`src/library/generated/<library>.ts`),
 * so each adapter reads its own component's props. `views` names the prefix of
 * its leaf views in `ViewType` (`OpenUILibrary.views`); `source` is the
 * lang-core library a zod spec came from.
 */
export function defineLibrary<Props = Record<string, Json>>(
  spec: OpenUISpec,
  adapters: AdapterMap<Props>,
  functions: Record<string, LibraryFunction> = {},
  { source, views }: Pick<OpenUILibrary, 'source' | 'views'> = {},
): OpenUILibrary {
  const byName = adapters as Record<string, Adapter>;
  for (const name of Object.keys(spec.components)) {
    if (!byName[name]) throw new Error(`library ${spec.id}: component ${name} has no adapter`);
  }
  for (const name of Object.keys(spec.functions ?? {})) {
    if (!functions[name]) throw new Error(`library ${spec.id}: function @${name} has no implementation`);
  }
  return Object.freeze({
    spec,
    adapters: Object.freeze({ ...byName }),
    functions: Object.freeze({ ...functions }),
    ...(source ? { source } : {}),
    ...(views ? { views } : {}),
  });
}

/** The LibrarySpec of a lang-core library: its `toSpec()` with its JSON Schema, as lang-core's parser reads it. */
export function specOf(library: Library, id: string, version: string): OpenUISpec {
  return { id, version, ...library.toSpec(), schema: library.toJSONSchema() } as OpenUISpec;
}

/**
 * Makes a library from a lang-core library defined with zod (`createLibrary`):
 * the spec is the one lang-core derives, and the function implementations are
 * the library's own.
 */
export function fromLangCore<Props = Record<string, Json>>(
  library: Library,
  meta: { id: string; version: string; views?: string },
  adapters: AdapterMap<Props>,
): OpenUILibrary {
  const functions = Object.fromEntries(
    Object.entries(library.functions ?? {}).map(([name, def]) => [name, def.fn as LibraryFunction]),
  );
  return defineLibrary(specOf(library, meta.id, meta.version), adapters, functions, {
    source: library,
    views: meta.views,
  });
}

/** The system prompt for a library, byte-identical to lang-core's `generateSystemPrompt`. */
export function generatePrompt(library: OpenUILibrary, promptOptions: SystemPromptOptions = {}): string {
  return generateSystemPrompt({ library: library.spec, promptOptions });
}

const ref = (name: string) => ({ $ref: `#/$defs/${name}` });
const isRef = (value: unknown, name: string) => (value as Json | null)?.$ref === `#/$defs/${name}`;
const isZod = (c: JsonComponentDefinition | ZodComponentDefinition): c is ZodComponentDefinition => 'component' in c;

/**
 * A library made by `make` the first time any of its fields is read. lang-core
 * turns zod into a spec only through `createLibrary`, which mints a library id
 * with `crypto.randomUUID()`; Exact refuses that while a data module loads (its
 * `crypto` is frozen), but allows it inside an answer, where a bridge first
 * reads its library.
 */
function lazyLibrary(make: () => OpenUILibrary): OpenUILibrary {
  let made: OpenUILibrary | undefined;
  const get = () => (made ??= make());
  return Object.freeze({
    get spec() {
      return get().spec;
    },
    get adapters() {
      return get().adapters;
    },
    get functions() {
      return get().functions;
    },
    get source() {
      return get().source;
    },
    get views() {
      return get().views;
    },
  });
}

/** A zod component as JSON: its signature, its schema, and the shared `$defs` it refers to. */
function toJson(definition: ZodComponentDefinition): { json: JsonComponentDefinition; defs: Record<string, Json> } {
  const { component } = definition;
  const one = createLibrary({ components: [component as DefinedComponent] });
  const spec = one.toSpec();
  const defs = { ...(one.toJSONSchema() as { $defs?: Record<string, Json> }).$defs };
  const schema = defs[component.name] ?? {};
  delete defs[component.name];
  return {
    json: {
      name: component.name,
      signature: spec.components[component.name]!.signature,
      description: component.description,
      schema,
      adapter: definition.adapter,
      ...(definition.slots ? { slots: definition.slots } : {}),
    },
    defs,
  };
}

/** The slot props of a parent: array items or values whose schema lists component refs. */
function slotUnion(prop: Json): Json[] | null {
  const target = (prop.type === 'array' ? prop.items : prop) as Json | undefined;
  if (!target) return null;
  if (Array.isArray(target.anyOf)) return target.anyOf as Json[];
  return null;
}

/** Removes `name` from every union in the schema; throws when a prop is left with no type. */
function dropRefs(defs: Record<string, Json>, name: string): void {
  for (const [parent, def] of Object.entries(defs)) {
    for (const [key, prop] of Object.entries((def.properties ?? {}) as Record<string, Json>)) {
      const union = slotUnion(prop);
      if (union) {
        const kept = union.filter((item) => !isRef(item, name));
        if (kept.length === 0)
          throw new Error(`removing ${name} leaves ${parent}.${key} with no type: override ${parent} instead`);
        union.splice(0, union.length, ...kept);
      } else if (isRef(prop, name) || isRef(prop.items, name)) {
        throw new Error(`removing ${name} leaves ${parent}.${key} with no type: override ${parent} instead`);
      }
    }
  }
}

/** Splits a signature's parameter list at its top-level commas. */
function params(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[' || c === '{' || c === '<') depth++;
    else if (c === ')' || c === ']' || c === '}' || c === '>') depth--;
    else if (c === ',' && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (list.trim()) out.push(list.slice(start).trim());
  return out;
}

/**
 * The parent's signature with `name` in the type of its prop `prop`, as
 * lang-core prints a union it joined: `(A | B)[]` and `A[]` become
 * `(A | B | Name)[]` and `(A | Name)[]`, and `A | B` becomes `A | B | Name`.
 */
function joinSignature(signature: string, prop: string, name: string): string {
  const open = signature.indexOf('(');
  if (open < 0 || !signature.endsWith(')')) return signature;
  const joined = params(signature.slice(open + 1, -1)).map((param) => {
    const m = /^(\w+\??): (.+)$/.exec(param);
    if (!m || m[1]!.replace('?', '') !== prop) return param;
    const type = m[2]!;
    const list = /^\((.+)\)\[\]$/.exec(type) ?? /^([^|]+)\[\]$/.exec(type);
    return `${m[1]}: ${list ? `(${list[1]} | ${name})[]` : `${type} | ${name}`}`;
  });
  return `${signature.slice(0, open)}(${joined.join(', ')})`;
}

/**
 * The parent's signature without `name` in its props' unions, the reverse of
 * `joinSignature`: `(A | Name)[]` becomes `A[]`, and `A | Name` becomes `A`.
 */
function dropSignature(signature: string, name: string): string {
  const open = signature.indexOf('(');
  if (open < 0 || !signature.endsWith(')')) return signature;
  const dropped = params(signature.slice(open + 1, -1)).map((param) => {
    const m = /^(\w+\??): (.+)$/.exec(param);
    if (!m) return param;
    const list = /^\((.+)\)\[\]$/.exec(m[2]!);
    const members = (list ? list[1]! : m[2]!).split(' | ');
    const kept = members.filter((t) => t !== name && t !== `${name}[]`);
    if (kept.length === members.length || kept.length === 0) return param;
    if (!list) return `${m[1]}: ${kept.join(' | ')}`;
    return `${m[1]}: ${kept.length === 1 ? `${kept[0]}[]` : `(${kept.join(' | ')})[]`}`;
  });
  return `${signature.slice(0, open)}(${dropped.join(', ')})`;
}

/**
 * Adds `name` to the union of each slot ("Parent.prop", or "Parent" with one
 * slot), in the schema the parser validates with and in the parent's signature
 * the prompt shows.
 */
function joinSlots(
  defs: Record<string, Json>,
  components: OpenUISpec['components'],
  name: string,
  slots: string[],
): void {
  for (const slot of slots) {
    const [parent = '', wanted] = slot.split('.');
    const props = (defs[parent]?.properties ?? {}) as Record<string, Json>;
    const unions = Object.entries(props).filter(([key, prop]) => (!wanted || key === wanted) && slotUnion(prop));
    if (unions.length !== 1) throw new Error(`slot ${slot}: expected one slot prop, found ${unions.length}`);
    const [key, prop] = unions[0]!;
    const union = slotUnion(prop)!;
    if (union.some((item) => isRef(item, name))) continue;
    union.push(ref(name));
    const spec = components[parent];
    if (spec) components[parent] = { ...spec, signature: joinSignature(spec.signature, key, name) };
  }
}

/** Extends a lang-core library with lang-core's `extend`; null when the extension holds JSON definitions. */
function extendSource(base: OpenUILibrary, extension: LibraryExtension): Library | null {
  const { source } = base;
  const components = extension.components;
  const all = [...(components?.add ?? []), ...(components?.override ?? [])];
  if (!source?.extend || !all.every(isZod) || extension.functions?.add?.length || extension.actions?.add?.length)
    return null;
  const add = (components?.add ?? []) as ZodComponentDefinition[];
  const override = (components?.override ?? []) as ZodComponentDefinition[];
  return source.extend({
    components: {
      add: add.map((c) => (c.slots ? { component: c.component, slots: c.slots } : c.component)),
      override: override.map((c) => c.component),
      remove: components?.remove ?? [],
    },
  });
}

/**
 * Derives a library (prompt.md §2.8): adds, overrides and removes components,
 * adds functions and actions. The base stays as it was. As the spec says, the
 * result drops the base's `id`; `extension.id` names it.
 *
 * A component comes as JSON (`signature` and `schema`) or as a lang-core
 * `defineComponent` (zod). A library made with `fromLangCore` extended with
 * zod components only goes through lang-core's own `extend`, so its spec and
 * prompt stay the ones lang-core writes; any other extension edits the JSON
 * spec, which works the same for every library.
 *
 * With zod components the result is made on its first read, so an app may
 * extend a library while its data module loads; a mistake in the extension
 * then throws at that read, not here.
 */
export function extendLibrary(base: OpenUILibrary, extension: LibraryExtension): OpenUILibrary {
  const components = [...(extension.components?.add ?? []), ...(extension.components?.override ?? [])];
  return components.some(isZod) ? lazyLibrary(() => extendNow(base, extension)) : extendNow(base, extension);
}

// Preserve the distinction between an omitted description and an empty one.
const descriptionOf = ({ description }: { description?: string }) => (description === undefined ? {} : { description });

function extendNow(base: OpenUILibrary, extension: LibraryExtension): OpenUILibrary {
  const adapters: Record<string, Adapter> = { ...base.adapters };
  for (const name of extension.components?.remove ?? []) delete adapters[name];
  for (const c of [...(extension.components?.override ?? []), ...(extension.components?.add ?? [])])
    adapters[isZod(c) ? c.component.name : c.name] = c.adapter;

  const source = extendSource(base, extension);
  if (source) {
    const spec = specOf(source, extension.id ?? '', base.spec.version);
    if (!extension.id) delete spec.id;
    for (const name of Object.keys(adapters)) if (!spec.components[name]) delete adapters[name];
    return defineLibrary(spec, adapters, { ...base.functions }, { source, views: base.views });
  }

  // JSON round-trip rather than structuredClone, which Hermes lacks.
  const spec = JSON.parse(JSON.stringify(base.spec)) as OpenUISpec;
  const defs = (spec.schema.$defs ??= {}) as Record<string, Json>;
  const properties = (spec.schema.properties ??= {}) as Record<string, unknown>;
  const top = spec.schema as { required?: string[] };
  const functions: Record<string, LibraryFunction> = { ...base.functions };

  for (const name of extension.components?.remove ?? []) {
    if (!spec.components[name]) throw new Error(`cannot remove ${name}: not in ${base.spec.id}`);
    delete spec.components[name];
    delete defs[name];
    delete properties[name];
    if (Array.isArray(top.required)) top.required = top.required.filter((n) => n !== name);
    dropRefs(defs, name);
    for (const [parent, component] of Object.entries(spec.components))
      spec.components[parent] = { ...component, signature: dropSignature(component.signature, name) };
    if (spec.componentGroups) {
      spec.componentGroups = spec.componentGroups
        .map((group) => ({ ...group, components: group.components.filter((c) => c !== name) }))
        .filter((group) => group.components.length > 0);
    }
  }
  for (const [verb, list] of [
    ['override', extension.components?.override ?? []],
    ['add', extension.components?.add ?? []],
  ] as const) {
    for (const definition of list) {
      let component: JsonComponentDefinition;
      if (isZod(definition)) {
        const converted = toJson(definition);
        for (const [name, def] of Object.entries(converted.defs)) defs[name] ??= def;
        component = converted.json;
      } else component = definition;
      const exists = !!spec.components[component.name];
      if (verb === 'override' && !exists) throw new Error(`cannot override ${component.name}: not in ${base.spec.id}`);
      if (verb === 'add' && exists) throw new Error(`cannot add ${component.name}: already in ${base.spec.id}`);
      spec.components[component.name] = { signature: component.signature, ...descriptionOf(component) };
      defs[component.name] = component.schema;
      properties[component.name] = ref(component.name);
      // A schema lang-core wrote lists every component as required; keep a new one in that list.
      if (Array.isArray(top.required) && !top.required.includes(component.name)) top.required.push(component.name);
      if (component.slots) joinSlots(defs, spec.components, component.name, component.slots);
    }
  }
  for (const fn of extension.functions?.add ?? []) {
    const description = descriptionOf(fn);
    spec.functions = { ...spec.functions, [fn.name]: { signature: fn.signature, ...description } };
    spec.schema.functions = {
      ...spec.schema.functions,
      [fn.name]: { ...description, params: fn.params, ...(fn.returns ? { returns: fn.returns } : {}) },
    };
    functions[fn.name] = fn.fn;
  }
  for (const action of extension.actions?.add ?? []) {
    const description = descriptionOf(action);
    spec.actions = { ...spec.actions, [action.name]: { signature: action.signature, ...description } };
    spec.schema.actions = {
      ...spec.schema.actions,
      [action.name]: { ...description, params: action.params },
    };
  }
  if (extension.id) spec.id = extension.id;
  else delete spec.id;
  return defineLibrary(spec, adapters, functions, { views: base.views });
}
