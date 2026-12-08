import { generateSystemPrompt, type SystemPromptOptions } from '@openuidev/lang-core';
import type { Adapter, LibraryExtension, LibraryFunction, OpenUILibrary, OpenUISpec } from './types.ts';

type Json = Record<string, unknown>;

/** Makes a library from its spec, its adapters and its function implementations. */
export function defineLibrary(
  spec: OpenUISpec,
  adapters: Record<string, Adapter>,
  functions: Record<string, LibraryFunction> = {},
): OpenUILibrary {
  for (const name of Object.keys(spec.components)) {
    if (!adapters[name]) throw new Error(`library ${spec.id}: component ${name} has no adapter`);
  }
  for (const name of Object.keys(spec.functions ?? {})) {
    if (!functions[name]) throw new Error(`library ${spec.id}: function @${name} has no implementation`);
  }
  return Object.freeze({ spec, adapters: Object.freeze({ ...adapters }), functions: Object.freeze({ ...functions }) });
}

/** The system prompt for a library, byte-identical to lang-core's `generateSystemPrompt`. */
export function generatePrompt(library: OpenUILibrary, promptOptions?: SystemPromptOptions): string {
  return generateSystemPrompt({ library: library.spec, promptOptions });
}

const ref = (name: string) => ({ $ref: `#/$defs/${name}` });
const isRef = (value: unknown, name: string) => (value as Json | null)?.$ref === `#/$defs/${name}`;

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

/** Adds `name` to the union of each slot ("Parent.prop", or "Parent" with one slot). */
function joinSlots(defs: Record<string, Json>, name: string, slots: string[]): void {
  for (const slot of slots) {
    const [parent, wanted] = slot.split('.');
    const props = (defs[parent ?? '']?.properties ?? {}) as Record<string, Json>;
    const unions = Object.entries(props).filter(([key, prop]) => (!wanted || key === wanted) && slotUnion(prop));
    if (unions.length !== 1) throw new Error(`slot ${slot}: expected one slot prop, found ${unions.length}`);
    const union = slotUnion(unions[0]![1])!;
    if (!union.some((item) => isRef(item, name))) union.push(ref(name));
  }
}

/**
 * Derives a library (prompt.md §2.8): adds, overrides and removes components,
 * adds functions and actions. The base stays as it was. As the spec says, the
 * result drops the base's `id`; `extension.id` names it.
 */
export function extendLibrary(base: OpenUILibrary, extension: LibraryExtension): OpenUILibrary {
  const spec = structuredClone(base.spec) as OpenUISpec;
  const defs = (spec.schema.$defs ??= {}) as Record<string, Json>;
  const properties = (spec.schema.properties ??= {}) as Record<string, unknown>;
  const adapters: Record<string, Adapter> = { ...base.adapters };
  const functions: Record<string, LibraryFunction> = { ...base.functions };

  for (const name of extension.components?.remove ?? []) {
    if (!spec.components[name]) throw new Error(`cannot remove ${name}: not in ${base.spec.id}`);
    delete spec.components[name];
    delete defs[name];
    delete properties[name];
    delete adapters[name];
    dropRefs(defs, name);
    spec.componentGroups = spec.componentGroups
      ?.map((group) => ({ ...group, components: group.components.filter((c) => c !== name) }))
      .filter((group) => group.components.length > 0);
  }
  for (const [verb, list] of [
    ['override', extension.components?.override ?? []],
    ['add', extension.components?.add ?? []],
  ] as const) {
    for (const component of list) {
      const exists = !!spec.components[component.name];
      if (verb === 'override' && !exists) throw new Error(`cannot override ${component.name}: not in ${base.spec.id}`);
      if (verb === 'add' && exists) throw new Error(`cannot add ${component.name}: already in ${base.spec.id}`);
      spec.components[component.name] = { signature: component.signature, description: component.description };
      defs[component.name] = component.schema;
      properties[component.name] = ref(component.name);
      adapters[component.name] = component.adapter;
      if (component.slots) joinSlots(defs, component.name, component.slots);
    }
  }
  for (const fn of extension.functions?.add ?? []) {
    spec.functions = { ...spec.functions, [fn.name]: { signature: fn.signature, description: fn.description } };
    spec.schema.functions = {
      ...spec.schema.functions,
      [fn.name]: { description: fn.description, params: fn.params, ...(fn.returns ? { returns: fn.returns } : {}) },
    };
    functions[fn.name] = fn.fn;
  }
  for (const action of extension.actions?.add ?? []) {
    spec.actions = { ...spec.actions, [action.name]: { signature: action.signature, description: action.description } };
    spec.schema.actions = {
      ...spec.schema.actions,
      [action.name]: { description: action.description, params: action.params },
    };
  }
  if (extension.id) spec.id = extension.id;
  else delete spec.id;
  return defineLibrary(spec, adapters, functions);
}
