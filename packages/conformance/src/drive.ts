// Drives openui-exact's bridge the way a host does, and reads back what the
// conformance cases compare: the evaluated tree (through the bridge's
// `inspect` hook), the errors, the state, the host events and the tool calls.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  createLibrary,
  defineComponent,
  evaluate,
  isElementNode,
  isReactiveAssign,
  markReactive,
  type ElementNode,
  type EvaluationContext,
  type Library,
  type LibraryJSONSchema,
  type ParseResult,
} from '@openuidev/lang-core';
import * as z from 'zod';
import { createOpenUIBridge, type OpenUIBridge } from '../../openui-exact/src/bridge/bridge.ts';
import type { ToolProvider } from '../../openui-exact/src/runtime/runtime.ts';
import { defineLibrary } from '../../openui-exact/src/library/library.ts';
import type { Adapter, OpenUILibrary, OpenUISpec } from '../../openui-exact/src/library/types.ts';
import type { OpenUIView } from '../../openui-exact/src/schema.ts';

export type Dict = Record<string, unknown>;

export const ROOT = resolve(import.meta.dir, '../../..');
export const SPEC_DIR = join(ROOT, 'fixtures/spec/1.0');
export const UPSTREAM = join(ROOT, 'fixtures/upstream');

export const readText = (...p: string[]) => readFileSync(join(...p), 'utf8');
export const readJson = <T = unknown>(...p: string[]) => JSON.parse(readText(...p)) as T;
export const dirs = (...p: string[]) =>
  readdirSync(join(...p), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

/** JSON round trip: `undefined` drops, as in the fixtures. */
export const json = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
export const same = (a: unknown, b: unknown) => isDeepStrictEqual(json(a), json(b));
export const str = (v: unknown) => JSON.stringify(v);

/** The first place two JSON values differ, as `path: a ≠ b`. */
export function whereDiffers(a: unknown, b: unknown, path = ''): string {
  const ja = json(a);
  const jb = json(b);
  if (ja && jb && typeof ja === 'object' && typeof jb === 'object' && Array.isArray(ja) === Array.isArray(jb)) {
    const keys = [...new Set([...Object.keys(ja), ...Object.keys(jb)])];
    for (const k of keys) {
      const va = (ja as Dict)[k];
      const vb = (jb as Dict)[k];
      if (!isDeepStrictEqual(va, vb)) return whereDiffers(va, vb, `${path}.${k}`);
    }
  }
  return `${path || '.'}: ${str(ja)?.slice(0, 200)} ≠ ${str(jb)?.slice(0, 200)}`;
}

/**
 * A lang-core Library over a LibrarySpec JSON, for what only lang-core does
 * (serializing a tree for the roundtrip check): `z.any()` props, with the
 * reactive mark on `$binding<` props, as upstream's runner builds it.
 */
export function langCoreLibrary(spec: {
  root: string;
  components: Record<string, { signature: string; description?: string }>;
  schema: unknown;
}): Library {
  const schema = spec.schema as LibraryJSONSchema & { $defs: Record<string, { properties?: Dict }> };
  return {
    ...createLibrary({
      components: Object.entries(spec.components).map(([name, { signature, description }]) => {
        const bindable = new Set([...signature.matchAll(/(\w+)\??: \$binding</g)].map((m) => m[1]));
        const props = Object.keys(schema.$defs[name]?.properties ?? {}).map((key) => {
          const s = z.any();
          if (bindable.has(key)) markReactive(s);
          return [key, s];
        });
        return defineComponent({
          name,
          description: description ?? '',
          props: z.object(Object.fromEntries(props)),
          component: null,
        });
      }),
      root: spec.root,
    }),
    toJSONSchema: () => schema,
  } as Library;
}

/**
 * A test-only OpenUILibrary over any LibrarySpec: each component is a
 * container of the elements in its props, in prop order, or a leaf with none.
 * Functions return null. Enough to stream and flatten programs of libraries
 * that openui-exact has no views for.
 */
export function genericLibrary(spec: Dict): OpenUILibrary {
  const elementsIn = (value: unknown): unknown[] =>
    Array.isArray(value) ? value.flatMap(elementsIn) : isElementNode(value) ? [value] : [];
  const adapter: Adapter = {
    container: true,
    adapt: ({ props }) => ({
      node: { label: typeof props.title === 'string' ? props.title : '' },
      children: Object.values(props).flatMap(elementsIn),
    }),
  };
  const components = Object.keys((spec as { components: Dict }).components);
  const functions = Object.keys((spec as { functions?: Dict }).functions ?? {});
  return defineLibrary(
    spec as unknown as OpenUISpec,
    Object.fromEntries(components.map((name) => [name, adapter])),
    Object.fromEntries(functions.map((name) => [name, () => null])),
  );
}

/** One render as the bridge's `inspect` hook saw it. */
type Render = { result: ParseResult; root: ElementNode | null; ctx: EvaluationContext };

/** A bridge with the last render of each message kept. */
export function inspectedBridge(library: OpenUILibrary, tools?: ToolProvider) {
  const renders = new Map<string, Render>();
  const bridge = createOpenUIBridge({
    library,
    ...(tools && { tools }),
    inspect: (message, render) => void renders.set(message, render),
  });
  return { bridge, last: (message: string) => renders.get(message) };
}

// ─── The tree summary (spec/fixtures/1.0/README.md, "How the tree is summarized") ───

type Ev = (ast: unknown) => unknown;

function summarizeAction(s: Dict, ev: Ev, actionParams: Record<string, string[]>): Dict {
  switch (s.type) {
    case 'continue_conversation':
      return { action: 'ToAssistant', args: s.context == null ? [s.message] : [s.message, s.context] };
    case 'open_url':
      return { action: 'OpenUrl', args: [s.url] };
    case 'set':
      return { action: 'Set', args: [s.target, ev(s.valueAST) ?? null] };
    case 'reset':
      return { action: 'Reset', args: s.targets };
    case 'run':
      return { action: 'Run', args: [s.statementId] };
    default: {
      const params = (s.params as Dict) ?? {};
      const keys = actionParams[s.name as string] ?? Object.keys(params);
      return { action: s.name, args: keys.map((k) => summarize(params[k], ev, actionParams)) };
    }
  }
}

function summarize(v: unknown, ev: Ev, actionParams: Record<string, string[]>): unknown {
  if (v == null || typeof v !== 'object') return v ?? null;
  if (Array.isArray(v)) return v.map((x) => summarize(x, ev, actionParams));
  const o = v as Dict;
  if (o.type === 'element') {
    const props = Object.entries(o.props as Dict)
      .map(([k, pv]) => [k, summarize(pv, ev, actionParams)] as const)
      .filter(([, s]) => s !== null);
    return { type: o.typeName, props: Object.fromEntries(props) };
  }
  if (Array.isArray(o.steps)) return { actions: (o.steps as Dict[]).map((s) => summarizeAction(s, ev, actionParams)) };
  if (isReactiveAssign(o)) return { $binding: o.target };
  return Object.fromEntries(Object.entries(o).map(([k, pv]) => [k, summarize(pv, ev, actionParams)]));
}

const actionParamsOf = (library: OpenUILibrary): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(library.spec.schema.actions ?? {}).map(([name, a]) => [
      name,
      Object.keys((a as { params?: { properties?: Dict } }).params?.properties ?? {}),
    ]),
  );

/** "" in the bridge's error rows means absent. */
const present = (v: string) => (v === '' ? undefined : v);

/** The canonical level 1 result of a message, read from the bridge after its stream ended. */
export function canonical(view: OpenUIView, render: Render | undefined, library: OpenUILibrary) {
  const ctx = render?.ctx;
  const ev: Ev = (ast) => (ctx ? evaluate(ast as never, ctx) : null);
  const errorObjects = view.errors.map((e) => ({
    source: e.source,
    code: e.code,
    statementId: present(e.statementId),
    component: present(e.component),
    path: present(e.path),
  }));
  return {
    tree: render?.root ?? null,
    root: summarize(render?.root ?? null, ev, actionParamsOf(library)),
    errors: errorObjects.map(({ code, statementId }) => ({ code, statementId })),
    errorObjects,
    unresolved: render?.result.meta.unresolved ?? [],
    orphans: render?.result.meta.orphaned ?? [],
    incomplete: view.incomplete,
    state: Object.fromEntries(view.state.map(({ name, value }) => [name, JSON.parse(value) as unknown])),
  };
}

/** Feeds `chunks` one at a time as a stream, then ends it; returns the final view. */
export function streamChunks(bridge: OpenUIBridge, message: string, chunks: string[], base?: string): OpenUIView {
  let text = '';
  for (const chunk of chunks) {
    text += chunk;
    bridge.view(message, text, false, base);
  }
  return bridge.view(message, text, true, base);
}

/** Fixture tools resolve immediately. Let their promise chains finish before the next user action. */
export async function settledView(bridge: OpenUIBridge, message: string, text: string): Promise<OpenUIView> {
  const view = bridge.view(message, text, true);
  if (!view.loading) return view;
  await new Promise<void>((done) => setImmediate(done));
  const settled = bridge.view(message, text, true);
  if (settled.loading) throw new Error('mock queries still loading after all tool promises resolved');
  return settled;
}

/** The node whose component id is the statement `id`, as the host addresses it. */
export const nodeOf = (view: OpenUIView, id: string) => view.nodes.find((n) => n.id === id || n.id.endsWith(`/${id}`));
